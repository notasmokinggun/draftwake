import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RewriteModel } from '@draftwake/core';
import { countWords } from '@draftwake/core';
import { postJson, dig } from '@draftwake/adapters';
import { shuffled } from './corpora.ts';
import { GENRES, type CorpusText, type Genre } from './schema.ts';

const TASK: Record<Genre, string> = {
  essay: 'a student essay',
  academic: 'the abstract of a research paper',
  web: 'a blog post for an organisation’s website',
  email: 'a work email',
  fiction: 'the opening of a short story',
};

/**
 * Ask local models for AI texts, for false-negative rates only. The topic comes from the opening
 * words of a human text. Output is labelled `ai` with the model's tag, and the loader refuses to
 * count such a record as human.
 */
export async function makeFixtures(
  human: readonly CorpusText[],
  models: readonly RewriteModel[],
  dir: string,
  perGenre: number,
  base = 'http://127.0.0.1:11434',
): Promise<CorpusText[]> {
  if (models.length === 0) throw new Error('no local model is running, so no fixtures can be made');
  mkdirSync(dir, { recursive: true });
  const out: CorpusText[] = [];
  for (const genre of GENRES) {
    const seeds = shuffled(human.filter((t) => t.label === 'human' && t.genre === genre), 'fixtures').slice(0, perGenre);
    for (const [i, seed] of seeds.entries()) {
      const model = models[i % models.length] as RewriteModel;
      const topic = seed.text.replace(/\s+/g, ' ').split(' ').slice(0, 25).join(' ');
      const json = await postJson(
        `${base}/api/chat`,
        {
          model: model.id.replace(/^ollama:/, ''),
          stream: false,
          options: { temperature: 0.8, seed: i },
          messages: [{ role: 'user', content: `Write ${TASK[genre]} of about 250 words. It is on the same subject as a text that begins: "${topic}". Do not copy that text. Answer with the text only.` }],
        },
        { timeoutMs: 300_000, retries: 0 },
      );
      const text = String(dig(json, 'message', 'content') ?? '').replace(/<think>[\s\S]*?<\/think>/g, '').trim();
      if (countWords(text) < 80) continue;
      out.push({
        id: `local/${model.id}/${genre}/${i + 1}`,
        label: 'ai',
        genre,
        l1: 'UNKNOWN',
        l1_basis: null,
        licence: 'generated',
        source: 'made at build time by a local model',
        source_url: '',
        written_before: null,
        generator: model.id,
        text,
      });
    }
  }
  writeFileSync(join(dir, 'ai-fixtures.jsonl'), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return out;
}
