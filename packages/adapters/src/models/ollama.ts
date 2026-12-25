import type { RewriteModel, RewriteRequest } from '@draftwake/core';
import { dig, postJson } from '../http.ts';

/** Open-weight families the engine accepts, matched against the start of the model tag. */
const FAMILIES: [RegExp, string][] = [
  [/^(?:qwen|qwq)/i, 'qwen'],
  [/^(?:mistral|mixtral|ministral|magistral)/i, 'mistral'],
  [/^(?:llama|codellama)/i, 'llama'],
  [/^gemma/i, 'gemma'],
  [/^phi/i, 'phi'],
  [/^olmo/i, 'olmo'],
];

export function familyOf(tag: string): string {
  const name = tag.split('/').pop() ?? tag;
  const hit = FAMILIES.find(([re]) => re.test(name));
  if (!hit) throw new Error(`"${tag}" is not in a known open-weight family`);
  return hit[1];
}

export function buildPrompt(r: RewriteRequest): { system: string; user: string } {
  const system = [
    'You edit one passage so it sounds like the writer of the samples.',
    'Keep every fact: numbers, names, citations, quotations, negations and hedges such as "may" stay as they are.',
    'Add no new information and no new claims. Prefer plain, specific words.',
    `This writer's sentences are usually about ${r.sentence_length} words long.`,
    'Answer with the edited passage only, on one line, with no quotation marks and no comments.',
  ].join('\n');
  const samples = r.samples.map((s, i) => `Sample ${i + 1}: ${s}`).join('\n');
  const user = [
    samples && `Writing by the same person:\n${samples}`,
    r.before.trim() && `Text before the passage: ${r.before.trim()}`,
    r.after.trim() && `Text after the passage: ${r.after.trim()}`,
    `Passage to edit: ${r.span.trim()}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, user };
}

export const DEFAULT_MODELS = 'qwen2.5:7b,mistral:7b';

/** A model served by Ollama on this machine. */
export function ollamaModel(tag: string, base = 'http://127.0.0.1:11434'): RewriteModel {
  return {
    id: `ollama:${tag}`,
    family: familyOf(tag),
    async generate(request) {
      const { system, user } = buildPrompt(request);
      const out: string[] = [];
      for (let i = 0; i < request.n; i++) {
        const json = await postJson(
          `${base}/api/chat`,
          {
            model: tag,
            stream: false,
            options: { temperature: request.temperature, seed: 1000 + i },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: user },
            ],
          },
          { timeoutMs: 180_000, retries: 0 },
        );
        const content = dig(json, 'message', 'content');
        if (typeof content === 'string') out.push(content);
      }
      return out;
    },
  };
}

export function localModels(env: Record<string, string | undefined> = process.env): RewriteModel[] {
  const base = env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
  const url = /^https?:\/\//.test(base) ? base : `http://${base}`;
  return (env.DRAFTWAKE_MODELS ?? DEFAULT_MODELS)
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => ollamaModel(t, url.replace(/\/$/, '')));
}

/** Which of the configured models the local server has. Empty when no server is running. */
export async function availableModels(env: Record<string, string | undefined> = process.env): Promise<RewriteModel[]> {
  const base = env.OLLAMA_HOST ?? 'http://127.0.0.1:11434';
  const url = /^https?:\/\//.test(base) ? base : `http://${base}`;
  try {
    const res = await fetch(`${url.replace(/\/$/, '')}/api/tags`, { signal: AbortSignal.timeout(1500) });
    const list = dig(await res.json(), 'models');
    const have = new Set(Array.isArray(list) ? list.map((m) => String(dig(m, 'name'))) : []);
    return localModels(env).filter((m) => {
      const tag = m.id.replace(/^ollama:/, '');
      return have.has(tag) || have.has(`${tag}:latest`);
    });
  } catch {
    return [];
  }
}
