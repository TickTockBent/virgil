import type { RateLimitState } from "../types.js";
import { RateLimitError } from "../utils/errors.js";

// Reddit's rate limit is global (100 QPM per OAuth client), not per-endpoint
let rateLimitState: RateLimitState | null = null;

export function updateFromHeaders(
  headers: Record<string, string | undefined>,
): void {
  const used = headers["x-ratelimit-used"];
  const remaining = headers["x-ratelimit-remaining"];
  const reset = headers["x-ratelimit-reset"];

  if (used === undefined || remaining === undefined || reset === undefined) {
    return;
  }

  rateLimitState = {
    used: parseInt(used, 10),
    remaining: Math.floor(parseFloat(remaining)),
    resetAt: Date.now() + parseFloat(reset) * 1000,
  };
}

export function checkRateLimit(): void {
  if (!rateLimitState) {
    return;
  }

  const now = Date.now();

  // If the window has reset, clear and allow
  if (now >= rateLimitState.resetAt) {
    rateLimitState = null;
    return;
  }

  if (rateLimitState.remaining <= 0) {
    const resetInSeconds = (rateLimitState.resetAt - now) / 1000;
    throw new RateLimitError(rateLimitState.remaining, resetInSeconds);
  }
}

export function decrementRemaining(): void {
  if (rateLimitState && rateLimitState.remaining > 0) {
    rateLimitState.remaining--;
  }
}

export function getRateLimitStatus(): {
  used: number;
  remaining: number;
  resetAt: string;
} | null {
  if (!rateLimitState) {
    return null;
  }

  const now = Date.now();
  if (now >= rateLimitState.resetAt) {
    rateLimitState = null;
    return null;
  }

  return {
    used: rateLimitState.used,
    remaining: rateLimitState.remaining,
    resetAt: new Date(rateLimitState.resetAt).toISOString(),
  };
}

export function clearRateLimits(): void {
  rateLimitState = null;
}
