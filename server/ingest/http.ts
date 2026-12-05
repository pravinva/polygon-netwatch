import { isBlockedUrl } from '../../shared/policy.js';

export const USER_AGENT =
  process.env.SEC_USER_AGENT || 'polygon-netwatch/1.0 (pravin.varma@databricks.com)';

export interface HttpOptions {
  minIntervalMs: number;
  retries?: number;
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** Longest server-requested Retry-After (seconds) to honour; longer waits fail fast. Default 60. */
  maxRetryAfterSec?: number;
}

export class HttpError extends Error {
  constructor(public status: number, public url: string, body: string) {
    super(`HTTP ${status} for ${url}: ${body.slice(0, 200)}`);
  }
}

/** Per-source HTTP client with a minimum spacing between requests, retries with backoff, and the domain blocklist. */
export class HttpClient {
  private last = 0;
  private chain: Promise<void> = Promise.resolve();
  /** Absolute epoch ms after which no new requests start. */
  deadline = Infinity;
  constructor(private opts: HttpOptions) {}

  private async slot(): Promise<void> {
    const p = this.chain.then(async () => {
      const wait = this.last + this.opts.minIntervalMs - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      this.last = Date.now();
    });
    this.chain = p.catch(() => {});
    return p;
  }

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    if (isBlockedUrl(url)) throw new Error(`Blocked by source policy: ${url}`);
    const retries = this.opts.retries ?? 4;
    let attempt = 0;
    for (;;) {
      await this.slot();
      if (Date.now() > this.deadline) throw new Error(`time budget exhausted before ${url}`);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 60_000);
      try {
        const res = await fetch(url, {
          ...init,
          signal: ctrl.signal,
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...this.opts.headers, ...(init.headers as Record<string, string>) },
        });
        if (res.ok) return res;
        const retryable = res.status === 429 || res.status >= 500;
        const body = await res.text().catch(() => '');
        if (!retryable || attempt >= retries) throw new HttpError(res.status, url, body);
        const ra = Number(res.headers.get('retry-after'));
        if (Number.isFinite(ra) && ra > (this.opts.maxRetryAfterSec ?? 60)) throw new HttpError(res.status, url, `rate limited; server asked to retry after ${ra}s`);
        await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? ra * 1000 : 1500 * 2 ** attempt));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        if (attempt >= retries) throw e;
        await new Promise((r) => setTimeout(r, 1500 * 2 ** attempt));
      } finally {
        clearTimeout(timer);
      }
      attempt++;
    }
  }

  async json<T = any>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.fetch(url, init);
    return (await res.json()) as T;
  }

  async text(url: string, init?: RequestInit): Promise<string> {
    const res = await this.fetch(url, init);
    return res.text();
  }
}
