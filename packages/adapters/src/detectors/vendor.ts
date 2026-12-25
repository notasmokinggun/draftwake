import { dig, postJson, type PostOptions } from '../http.ts';
import type { DetectorAdapter } from '../types.ts';

interface Vendor {
  id: string;
  name: string;
  origin: string;
  path: string;
  env: string;
  docs: string;
  request(text: string, key: string): { body: unknown; headers?: Record<string, string> };
  /** Returns the 0 to 1 score, or undefined when the answer has another shape. */
  read(json: unknown): { score: unknown; version?: unknown };
}

const ratio = (x: unknown) => (typeof x === 'number' ? x / 100 : undefined);

export const VENDORS: readonly Vendor[] = [
  {
    id: 'gptzero',
    name: 'GPTZero',
    origin: 'https://api.gptzero.me',
    path: '/v2/predict/text',
    env: 'GPTZERO_API_KEY',
    docs: 'https://support.gptzero.me/articles/8947054519',
    request: (document, key) => ({ body: { document }, headers: { 'x-api-key': key } }),
    // DECISION: `mixed` is its own class here, and only the `ai` class counts towards the score.
    read: (j) => ({
      score: dig(j, 'documents', 0, 'class_probabilities', 'ai'),
      version: dig(j, 'version'),
    }),
  },
  {
    id: 'originality',
    name: 'Originality.ai',
    origin: 'https://api.originality.ai',
    path: '/api/v3/scan',
    env: 'ORIGINALITY_API_KEY',
    docs: 'https://docs.originality.ai/scan.md',
    request: (content, key) => ({
      headers: { 'X-OAI-API-KEY': key },
      body: {
        title: 'draftwake',
        content,
        check_ai: true,
        check_plagiarism: false,
        check_facts: false,
        check_readability: false,
        check_grammar: false,
        storeScan: false,
        aiModelVersion: 'model-5.0',
      },
    }),
    read: (j) => ({
      score: ratio(dig(j, 'results', 'ai', 'ai_assisted_percent')),
      version: dig(j, 'results', 'ai', 'model'),
    }),
  },
  {
    id: 'sapling',
    name: 'Sapling',
    origin: 'https://api.sapling.ai',
    path: '/api/v1/aidetect',
    env: 'SAPLING_API_KEY',
    docs: 'https://sapling.ai/docs/api/detector/',
    request: (text, key) => ({
      headers: { authorization: `Bearer ${key}` },
      body: { text, sent_scores: false },
    }),
    read: (j) => ({ score: dig(j, 'score'), version: dig(j, 'version') }),
  },
];

export interface VendorOptions extends PostOptions {
  key: string;
  /** Test servers and proxies only. Scores then carry UNVERIFIED. */
  origin?: string;
}

export function vendorDetector(id: string, options: VendorOptions): DetectorAdapter {
  const vendor = VENDORS.find((v) => v.id === id);
  if (!vendor) throw new Error(`no vendor adapter for "${id}"`);
  const origin = options.origin ?? vendor.origin;
  // The status follows the host that answered, so a proxy cannot pass for the vendor.
  const status = origin === vendor.origin ? 'LIVE' : 'UNVERIFIED';
  return {
    id: vendor.id,
    name: vendor.name,
    threshold: 0.5,
    fingerprint: `${origin}${vendor.path}`,
    metered: true,
    async score(text) {
      const { body, headers } = vendor.request(text, options.key);
      const json = await postJson(origin + vendor.path, body, { ...options, headers: headers ?? {} });
      const { score, version } = vendor.read(json);
      if (typeof score !== 'number' || !(score >= 0 && score <= 1)) {
        throw new Error(`${vendor.name} answered in a shape this adapter does not know. See ${vendor.docs}`);
      }
      return {
        detector: vendor.id,
        score,
        status,
        measured_at: new Date().toISOString(),
        version: typeof version === 'string' ? version : null,
      };
    },
  };
}
