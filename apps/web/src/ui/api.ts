import type { DetectorInfo } from '@draftwake/adapters';
import type { RecordStats, RewriteResult, SeedOrigin } from '@draftwake/core';
import type { Measurement, Review } from '../service.ts';

export interface DocRow {
  id: string;
  title: string;
  last_ts: string;
  surface?: string;
  seed_origin?: SeedOrigin | null;
  chars?: number;
  broken?: string;
}
export interface AppState {
  docs: DocRow[];
  corpus: { name: string; words: number }[];
  credits: number;
  detectors: DetectorInfo[];
  models: { id: string; family: string }[];
  token: string;
}
export type Doc = Omit<RecordStats, 'runs' | 'growth' | 'pastes' | 'gaps' | 'sessions'> & {
  text: string;
  head: string;
  gaps: number;
  sessions: number;
};
export type Suggestion = RewriteResult & { span: { id: string; start: number; end: number } };
export type { Measurement, Review };

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function call<T>(path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, {
      ...(body === undefined
        ? {}
        : { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }),
      keepalive,
    });
  } catch {
    throw new ApiError(0, 'The app is not answering. Is it still running?');
  }
  const json = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, json.error ?? `error ${res.status}`);
  return json;
}
