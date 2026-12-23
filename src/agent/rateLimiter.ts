import { AppError } from '../domain/errors.js';

export interface RateLimiterOptions {
  /** Maximum tokens allowed per 60-second window (0 disables pacing) */
  tpmLimit?: number;
  /** Minimum delay in ms between consecutive LLM API requests */
  minIntervalMs?: number;
  /** Max wait time the pacer will sleep for a single window slot */
  maxWaitMs?: number;
  /** Injectable clock/sleep for deterministic unit tests */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface ParsedRetryInfo {
  retryAfterMs: number | null;
  resetTokensMs: number | null;
  resetRequestsMs: number | null;
  bodyHintMs: number | null;
  isDailyQuota: boolean;
}

/** Parses duration strings like "15.3s", "1m2.5s", "500ms", or numeric seconds. */
export function parseDurationMs(raw?: string | null): number | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  // Plain numeric seconds (e.g. Retry-After: 16)
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return Math.ceil(Number(s) * 1000);
  }

  let totalMs = 0;
  let matched = false;
  const re = /(\d+(?:\.\d+)?)\s*(ms|h|m|s)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    matched = true;
    const val = Number(m[1]);
    const unit = m[2];
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
  }
  if (matched) return Math.ceil(totalMs);

  // HTTP date fallback for Retry-After
  const dateMs = Date.parse(raw);
  if (!Number.isNaN(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

function readHeader(headers: unknown, key: string): string | null {
  if (!headers) return null;
  const lower = key.toLowerCase();
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(key) ?? (headers as Headers).get(lower);
  }
  if (typeof headers === 'object') {
    const rec = headers as Record<string, unknown>;
    for (const [k, v] of Object.entries(rec)) {
      if (k.toLowerCase() === lower && typeof v === 'string') return v;
    }
  }
  return null;
}

export function extractRetryInfo(err: unknown): ParsedRetryInfo {
  const e = err as { headers?: unknown; message?: string; status?: number } | null;
  const headers = e?.headers;
  const message = typeof e?.message === 'string' ? e.message : String(err ?? '');

  const retryAfterMs = parseDurationMs(readHeader(headers, 'retry-after'));
  const resetTokensMs = parseDurationMs(readHeader(headers, 'x-ratelimit-reset-tokens'));
  const resetRequestsMs = parseDurationMs(readHeader(headers, 'x-ratelimit-reset-requests'));

  const bodyMatch = message.match(
    /try again in\s+(\d+(?:\.\d+)?\s*(?:ms|h|m|s)(?:\s*\d+(?:\.\d+)?\s*(?:ms|h|m|s))*)/i,
  );
  const bodyHintMs = bodyMatch ? parseDurationMs(bodyMatch[1]) : null;

  const isDailyQuota = /requests per day|tokens per day|\bRPD\b|\bTPD\b|daily/i.test(message);

  return { retryAfterMs, resetTokensMs, resetRequestsMs, bodyHintMs, isDailyQuota };
}

export function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { status?: number; code?: string | number; message?: string };
  if (e.status === 429 || e.code === 429 || e.code === 'rate_limit_exceeded') return true;
  const msg = typeof e.message === 'string' ? e.message : '';
  return /\b429\b|rate[_\s-]?limit|tokens per minute|\bTPM\b|quota exceeded/i.test(msg);
}

/** Rough conservative estimate (~3.5 chars/token + small framing overhead). */
export function estimateTokensFromChars(charCount: number): number {
  return Math.ceil(charCount / 3.5) + 32;
}

interface UsageEntry {
  at: number;
  tokens: number;
}

/**
 * Shared FIFO LLM request queue + 60-second sliding TPM window pacer.
 * Prevents concurrent callers from triggering 429 retry storms.
 */
export class LlmRateLimiter {
  private readonly tpmLimit: number;
  private readonly minIntervalMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly windowMs = 60_000;

  private usage: UsageEntry[] = [];
  private lastRequestAt = 0;
  private cooldownUntil = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(options?: RateLimiterOptions) {
    const envTpm = Number(process.env.LLM_TPM_LIMIT);
    this.tpmLimit =
      options?.tpmLimit ?? (Number.isFinite(envTpm) && envTpm >= 0 ? envTpm : 8000);
    const envInterval = Number(process.env.LLM_MIN_REQUEST_INTERVAL_MS);
    this.minIntervalMs =
      options?.minIntervalMs ??
      (Number.isFinite(envInterval) && envInterval >= 0 ? envInterval : 400);
    this.maxWaitMs = options?.maxWaitMs ?? 65_000;
    this.now = options?.now ?? (() => Date.now());
    this.sleepFn =
      options?.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private prune(currentMs: number): void {
    const cutoff = currentMs - this.windowMs;
    this.usage = this.usage.filter((u) => u.at > cutoff);
  }

  public getUsedTokens(): number {
    this.prune(this.now());
    return this.usage.reduce((acc, u) => acc + u.tokens, 0);
  }

  public applyServerCooldown(waitMs: number): void {
    const target = this.now() + Math.max(0, Math.min(this.maxWaitMs, waitMs));
    if (target > this.cooldownUntil) {
      this.cooldownUntil = target;
    }
  }

  public recordActualTokens(estimatedReserved: number, actualTotal: number): void {
    // Adjust the most recent reservation entry when real provider usage arrives.
    const diff = actualTotal - estimatedReserved;
    if (diff > 0) {
      this.usage.push({ at: this.now(), tokens: diff });
    } else if (actualTotal > 0 && diff < 0) {
      let toRemove = -diff;
      for (let i = this.usage.length - 1; i >= 0 && toRemove > 0; i--) {
        const take = Math.min(this.usage[i].tokens, toRemove);
        this.usage[i].tokens -= take;
        toRemove -= take;
      }
      this.usage = this.usage.filter((u) => u.tokens > 0);
    }
  }

  /** Serializes LLM HTTP calls through a single FIFO queue and paces TPM. */
  public async schedule<T>(
    estimatedTokens: number,
    task: () => Promise<T>,
    onWait?: (waitMs: number, reason: 'queue_pace' | 'tpm_window') => void,
  ): Promise<T> {
    let release!: () => void;
    const prev = this.queue;
    this.queue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      // Wait out any server-dictated cooldown from a recent 429 first
      let nowMs = this.now();
      if (this.cooldownUntil > nowMs) {
        const waitMs = this.cooldownUntil - nowMs;
        onWait?.(waitMs, 'tpm_window');
        await this.sleepFn(waitMs);
      }

      // Enforce minimum spacing between requests
      nowMs = this.now();
      const sinceLast = nowMs - this.lastRequestAt;
      if (this.lastRequestAt > 0 && sinceLast < this.minIntervalMs) {
        const waitMs = this.minIntervalMs - sinceLast;
        onWait?.(waitMs, 'queue_pace');
        await this.sleepFn(waitMs);
      }

      // Sliding 60-second TPM window reservation
      if (this.tpmLimit > 0 && estimatedTokens > 0) {
        // Reserve conservatively while leaving room if single request itself > tpmLimit
        const targetBudget = Math.max(0, this.tpmLimit - Math.min(estimatedTokens, this.tpmLimit));
        let guard = 0;
        while (guard++ < 5) {
          nowMs = this.now();
          this.prune(nowMs);
          const used = this.usage.reduce((acc, u) => acc + u.tokens, 0);
          if (used <= targetBudget || this.usage.length === 0) break;

          // Wait until oldest entries expire enough to fit this request
          let needToFree = used - targetBudget;
          let waitUntil = nowMs;
          const sorted = [...this.usage].sort((a, b) => a.at - b.at);
          for (const entry of sorted) {
            needToFree -= entry.tokens;
            waitUntil = entry.at + this.windowMs;
            if (needToFree <= 0) break;
          }
          const waitMs = Math.min(this.maxWaitMs, Math.max(250, waitUntil - nowMs + 150));
          onWait?.(waitMs, 'tpm_window');
          await this.sleepFn(waitMs);
        }
        this.usage.push({ at: this.now(), tokens: estimatedTokens });
      }

      this.lastRequestAt = this.now();
      return await task();
    } finally {
      release();
    }
  }

  public reset(): void {
    this.usage = [];
    this.lastRequestAt = 0;
    this.cooldownUntil = 0;
  }
}

export interface RetryOptions {
  maxRetries?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  limiter: LlmRateLimiter;
  estimatedTokens: number;
  sleep?: (ms: number) => Promise<void>;
  onRetryWait?: (info: {
    attempt: number;
    maxAttempts: number;
    waitMs: number;
    reason: 'rate_limit' | 'tpm_window' | 'queue_pace';
    message: string;
  }) => void;
}

/**
 * Executes a single LLM HTTP generation call (NEVER tool mutations!) with:
 * - Shared FIFO request queue & TPM pacing
 * - Retry-After / reset-header parsing
 * - Bounded exponential backoff + jitter on 429
 * - Friendly AppError on retry exhaustion or daily quota hit
 */
export async function executeWithRateLimitRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions,
): Promise<T> {
  const maxRetries =
    options.maxRetries ??
    (Number.isFinite(Number(process.env.LLM_MAX_RETRIES))
      ? Math.max(0, Number(process.env.LLM_MAX_RETRIES))
      : 3);
  const baseBackoffMs = options.baseBackoffMs ?? 2000;
  const maxBackoffMs = options.maxBackoffMs ?? 60_000;
  const sleepFn =
    options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await options.limiter.schedule(
        options.estimatedTokens,
        fn,
        (waitMs, reason) => {
          if (waitMs >= 1000) {
            const secs = Math.max(1, Math.ceil(waitMs / 1000));
            options.onRetryWait?.({
              attempt: attempt + 1,
              maxAttempts: maxRetries + 1,
              waitMs,
              reason,
              message: `Genie is pacing requests to stay within free-tier limits — resuming in ~${secs}s...`,
            });
          }
        },
      );
    } catch (err) {
      if (!isRateLimitError(err)) throw err;

      const info = extractRetryInfo(err);
      if (info.isDailyQuota) {
        const retrySec = info.resetRequestsMs
          ? Math.ceil(info.resetRequestsMs / 1000)
          : info.retryAfterMs
            ? Math.ceil(info.retryAfterMs / 1000)
            : undefined;
        throw new AppError(
          'QUOTA_EXHAUSTED',
          'The free-tier daily AI request quota has been reached. You can still browse menus, manage your cart, and place simulated orders via Explore/Cart or /mcp while the quota resets.',
          429,
          retrySec ? { retry_after_seconds: retrySec } : undefined,
        );
      }

      if (attempt >= maxRetries) {
        const retrySec = Math.max(
          5,
          Math.ceil(
            (info.retryAfterMs ?? info.resetTokensMs ?? info.bodyHintMs ?? 15_000) / 1000,
          ),
        );
        throw new AppError(
          'RATE_LIMITED',
          `Genie is temporarily busy due to AI rate limits. Please try again in about ${retrySec} seconds.`,
          429,
          { retry_after_seconds: retrySec },
        );
      }

      // Compute retry delay: respect provider hints first, else bounded exponential backoff + jitter
      const providerHintMs =
        info.retryAfterMs ?? info.resetTokensMs ?? info.bodyHintMs ?? info.resetRequestsMs;
      const expMs = Math.min(maxBackoffMs, baseBackoffMs * Math.pow(2, attempt));
      const jitterMs = Math.floor(Math.random() * 500);
      const waitMs = Math.min(maxBackoffMs, Math.max(1000, providerHintMs ?? expMs) + jitterMs);

      options.limiter.applyServerCooldown(waitMs);
      const secs = Math.max(1, Math.ceil(waitMs / 1000));
      options.onRetryWait?.({
        attempt: attempt + 1,
        maxAttempts: maxRetries,
        waitMs,
        reason: 'rate_limit',
        message: `AI rate limit reached — retrying automatically in ~${secs}s (attempt ${attempt + 1}/${maxRetries})...`,
      });
      await sleepFn(waitMs);
    }
  }

  throw new AppError(
    'RATE_LIMITED',
    'Genie is temporarily busy due to AI rate limits. Please try again shortly.',
    429,
  );
}

/** Shared singleton limiter used across all Groq/LLM requests in this server process. */
export const sharedLlmRateLimiter = new LlmRateLimiter();
