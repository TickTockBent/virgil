import type { VirgilError, VirgilErrorCode } from "../types.js";

export class VirgilApiError extends Error {
  public code: VirgilErrorCode;
  public retryAfter?: number;
  public details?: unknown;

  constructor(
    code: VirgilErrorCode,
    message: string,
    opts?: { retryAfter?: number; details?: unknown },
  ) {
    super(message);
    this.name = "VirgilApiError";
    this.code = code;
    this.retryAfter = opts?.retryAfter;
    this.details = opts?.details;
  }

  toVirgilError(): VirgilError {
    return {
      error: this.code,
      message: this.message,
      ...(this.retryAfter !== undefined && { retryAfter: this.retryAfter }),
      ...(this.details !== undefined && { details: this.details }),
    };
  }
}

export class RateLimitError extends VirgilApiError {
  constructor(remaining: number, resetInSeconds: number) {
    const retryAfter = Math.ceil(resetInSeconds);
    super("rate_limited", `API rate limit reached (${remaining} remaining). Resets in ${retryAfter}s.`, {
      retryAfter,
      details: { remaining, resetInSeconds: retryAfter },
    });
    this.name = "RateLimitError";
  }
}

export class AuthRequiredError extends VirgilApiError {
  constructor(message = "Authentication required. Use virgil_auth_status to check.") {
    super("auth_required", message);
    this.name = "AuthRequiredError";
  }
}

export class ValidationError extends VirgilApiError {
  constructor(message: string, details?: unknown) {
    super("validation_failed", message, { details });
    this.name = "ValidationError";
  }
}

export class PacingError extends VirgilApiError {
  constructor(message: string, retryAfter?: number, details?: unknown) {
    super("pacing_blocked", message, { retryAfter, details });
    this.name = "PacingError";
  }
}

export class PostRateLimitError extends VirgilApiError {
  constructor(waitSeconds: number) {
    super(
      "post_rate_limited",
      `Reddit requires a ${Math.ceil(waitSeconds / 60)}-minute cooldown before your next post.`,
      { retryAfter: Math.ceil(waitSeconds), details: { reason: "RATELIMIT" } },
    );
    this.name = "PostRateLimitError";
  }
}

export function toVirgilError(err: unknown): VirgilError {
  if (err instanceof VirgilApiError) {
    return err.toVirgilError();
  }

  if (err instanceof Error) {
    return { error: "api_error", message: err.message };
  }

  return { error: "api_error", message: String(err) };
}
