import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { availableModels, panel, selectDetectors } from '@draftwake/adapters';
import { latestReport } from '@draftwake/eval';
import {
  BrokenRecord,
  SOURCES,
  Store,
  formatOf,
  ingest,
  originOf,
  renderReport,
  summarise,
  verifyFile,
  type Chain,
  type Source,
} from '@draftwake/core';
import { measure, review, rewriteOne } from './service.ts';

export * from './service.ts';

export const PORT = 4317;
const PUBLIC = join(import.meta.dirname, '..', 'dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const MAX_BODY = 40 * 1024 * 1024;

class Problem extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new Problem(413, 'too large');
    parts.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // falls through
  }
  throw new Problem(400, 'the request body is not a JSON object');
}

const str = (v: unknown, name: string): string => {
  if (typeof v !== 'string') throw new Problem(400, `"${name}" must be text`);
  return v;
};

function describe(chain: Chain) {
  const s = summarise(chain.entries);
  const { runs: _runs, growth: _growth, pastes: _pastes, ...rest } = s;
  return { ...rest, text: chain.text, head: chain.head.hash, gaps: s.gaps.length, sessions: s.sessions.length };
}

export interface ServerOptions {
  store?: Store;
  port?: number;
  env?: Record<string, string | undefined>;
}

/** Local web app. Listens on the loopback address only. */
export function startServer(options: ServerOptions = {}): Promise<{ server: Server; url: string; store: Store }> {
  const store = options.store ?? new Store();
  const env = options.env ?? process.env;
  let origins: string[] = [];

  async function api(req: IncomingMessage, path: string[], res: ServerResponse): Promise<unknown> {
    const route = `${req.method} ${path.map((p, i) => (path[0] === 'docs' && i === 1 ? ':id' : p)).join('/')}`;
    const id = path[1] ?? '';

    if (route === 'POST sync') {
      const auth = req.headers.authorization ?? '';
      if (auth !== `Bearer ${store.token}`) throw new Problem(401, 'wrong pairing code');
      const { entries } = await readBody(req);
      if (!Array.isArray(entries)) throw new Problem(400, '"entries" must be a list');
      const out = store.sync(entries);
      if (out.status === 'conflict' || out.status === 'invalid') res.statusCode = 409;
      return out;
    }

    // Everything else is for the app's own page. A page on another site must not reach it.
    const site = req.headers['sec-fetch-site'];
    const origin = req.headers.origin;
    if ((origin && !origins.includes(origin)) || (site && site !== 'same-origin' && site !== 'none')) {
      throw new Problem(403, 'cross-site request');
    }
    if (req.method !== 'GET' && !origin) throw new Problem(403, 'missing origin');

    switch (route) {
      case 'GET state':
        return {
          docs: store
            .ids()
            .map((d) => {
              try {
                const s = summarise(store.load(d).entries);
                return { id: d, title: s.title, surface: s.surface, last_ts: s.last_ts, seed_origin: s.seed_origin, chars: s.final_chars };
              } catch (e) {
                return { id: d, title: d, broken: e instanceof Error ? e.message : String(e), last_ts: '' };
              }
            })
            .sort((a, b) => (a.last_ts < b.last_ts ? 1 : -1)),
          corpus: store.corpusFiles(),
          credits: store.ledger.credits,
          detectors: panel(env),
          models: (await availableModels(env)).map((m) => ({ id: m.id, family: m.family })),
          token: store.token,
        };
      case 'POST docs': {
        const body = await readBody(req);
        const title = str(body.title, 'title').trim().slice(0, 200) || 'Untitled';
        let text = '';
        if (body.file !== undefined) {
          text = await ingest(Buffer.from(str(body.file, 'file'), 'base64'), formatOf(str(body.name, 'name')));
        }
        const chain = store.create(title, 'web');
        if (text) {
          chain.revise({ at: 0, del: 0, ins: text, source: 'imported' });
          store.save(chain, 1);
        }
        return { id: chain.head.doc_id };
      }
      case 'GET docs/:id':
        return describe(store.load(id));
      case 'POST docs/:id/edits': {
        const { edits, after } = await readBody(req);
        const chain = store.load(id);
        const from = chain.entries.length;
        // Two tabs on one document would interleave offsets, so a stale tab has to reload.
        if (after !== chain.head.hash) throw new Problem(409, 'this document changed in another window');
        if (!Array.isArray(edits)) throw new Problem(400, '"edits" must be a list');
        for (const e of edits as Record<string, unknown>[]) {
          const source = str(e.source, 'source') as Source;
          if (!SOURCES.includes(source)) throw new Problem(400, `unknown source "${source}"`);
          if (!Number.isInteger(e.at) || !Number.isInteger(e.del)) throw new Problem(400, 'bad offsets');
          const ins = str(e.ins, 'ins');
          const known = source === 'pasted' || e.restored === true ? originOf(chain.entries, ins) : null;
          try {
            let at = e.at as number;
            let del = e.del as number;
            for (const p of known ?? [{ text: ins, source }]) {
              chain.revise({ at, del, ins: p.text, source: p.source });
              at += p.text.length;
              del = 0;
            }
          } catch (err) {
            throw new Problem(400, err instanceof Error ? err.message : 'bad edit');
          }
        }
        store.save(chain, from);
        return describe(chain);
      }
      case 'GET docs/:id/verify': {
        const { text: _t, ...v } = verifyFile(store.raw(id));
        return v;
      }
      case 'GET docs/:id/report': {
        const redact = new URL(req.url ?? '/', 'http://x').searchParams.get('redact') === '1';
        const chain = store.load(id);
        const name = summarise(chain.entries).title.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || 'document';
        res.setHeader('content-type', 'text/html; charset=utf-8');
        res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${name} - writing record.html`)}`);
        return renderReport(chain.entries, { redact });
      }
      case 'POST review':
        return review(str((await readBody(req)).text, 'text'), store.corpusText());
      case 'POST rewrite': {
        const b = await readBody(req);
        return await rewriteOne(store, str(b.text, 'text'), str(b.span_id, 'span_id'), await availableModels(env));
      }
      case 'POST measure': {
        const b = await readBody(req);
        const ids = Array.isArray(b.detectors) ? b.detectors.map(String) : [];
        return await measure(store, str(b.text, 'text'), selectDetectors(ids, env), 'web app');
      }
      case 'POST corpus': {
        const b = await readBody(req);
        const name = str(b.name, 'name');
        store.addCorpus(name, await ingest(Buffer.from(str(b.file, 'file'), 'base64'), formatOf(name)));
        return store.corpusFiles();
      }
      case 'POST corpus/remove':
        store.removeCorpus(str((await readBody(req)).name, 'name'));
        return store.corpusFiles();
      case 'POST credits':
        store.ledger.grant(await readBody(req));
        return { credits: store.ledger.credits };
      case 'GET benchmark':
        return latestReport();
      default:
        throw new Problem(404, 'not found');
    }
  }

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');
      res.setHeader('cache-control', 'no-store');
      try {
        // A hostile page can point its own domain at 127.0.0.1. It cannot fake this header.
        if (!origins.includes(`http://${req.headers.host ?? ''}`)) throw new Problem(421, 'unknown host');
        if (url.pathname.startsWith('/api/')) {
          const out = await api(req, url.pathname.slice(5).split('/').map(decodeURIComponent), res);
          if (typeof out === 'string') return void res.end(out);
          res.setHeader('content-type', 'application/json');
          return void res.end(JSON.stringify(out));
        }
        const file = join(PUBLIC, normalize(url.pathname === '/' ? '/index.html' : url.pathname));
        if (!file.startsWith(PUBLIC) || !existsSync(file)) throw new Problem(404, 'not found');
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.setHeader(
          'content-security-policy',
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        );
        res.end(readFileSync(file));
      } catch (e) {
        const status =
          e instanceof Problem ? e.status
          : e instanceof BrokenRecord ? 409
          : e instanceof Error && e.name === 'InsufficientCredits' ? 402
          : e instanceof Error && 'code' in e && e.code === 'ENOENT' ? 404
          : 400;
        res.statusCode = status;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: status === 404 ? 'not found' : e instanceof Error ? e.message : String(e) }));
      }
    })();
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? PORT, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : PORT;
      origins = [`http://127.0.0.1:${port}`, `http://localhost:${port}`];
      resolve({ server, url: origins[0] as string, store });
    });
  });
}
