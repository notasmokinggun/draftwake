export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

export interface PostOptions {
  headers?: Record<string, string>;
  timeoutMs?: number;
  /** Retries for 429 and 5xx answers. */
  retries?: number;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function postJson(url: string, body: unknown, options: PostOptions = {}): Promise<unknown> {
  const { headers = {}, timeoutMs = 60_000, retries = 3 } = options;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return (await res.json()) as unknown;
    const detail = (await res.text()).slice(0, 200);
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      const after = Number(res.headers.get('retry-after'));
      await wait(after > 0 ? Math.min(after, 60) * 1000 : 500 * 2 ** attempt);
      continue;
    }
    throw new HttpError(res.status, `${new URL(url).host} answered ${res.status}: ${detail}`);
  }
}

/** Follow a path through untyped JSON. Undefined when any step is missing. */
export function dig(value: unknown, ...path: (string | number)[]): unknown {
  let at = value;
  for (const key of path) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Record<string | number, unknown>)[key];
  }
  return at;
}
