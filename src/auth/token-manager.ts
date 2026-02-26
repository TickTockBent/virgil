import { saveTokens, loadTokens } from "./storage.js";
import { refreshAccessToken, getConfig } from "./oauth.js";
import type { TokenData } from "../types.js";
import { AuthRequiredError } from "../utils/errors.js";

const REFRESH_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes before expiry

// Deduplication: if a refresh is already in flight, reuse the same promise
let pendingRefresh: Promise<TokenData> | null = null;

export async function getValidAccessToken(): Promise<string> {
  const tokens = loadTokens();
  if (!tokens) {
    throw new AuthRequiredError();
  }

  const now = Date.now();
  const timeUntilExpiry = tokens.expires_at - now;

  if (timeUntilExpiry > REFRESH_THRESHOLD_MS) {
    return tokens.access_token;
  }

  // Token is expired or expiring soon — refresh
  if (!tokens.refresh_token) {
    throw new AuthRequiredError("Token expired and no refresh token available. Please re-authenticate.");
  }

  const refreshed = await refreshTokensSafe(tokens);
  return refreshed.access_token;
}

async function refreshTokensSafe(currentTokens: TokenData): Promise<TokenData> {
  if (pendingRefresh) {
    return pendingRefresh;
  }

  pendingRefresh = performRefresh(currentTokens).finally(() => {
    pendingRefresh = null;
  });

  return pendingRefresh;
}

async function performRefresh(currentTokens: TokenData): Promise<TokenData> {
  const config = getConfig();
  const result = await refreshAccessToken(currentTokens.refresh_token, config);

  const tokenData: TokenData = {
    access_token: result.access_token,
    // Reddit reuses the same refresh token (no rotation)
    refresh_token: currentTokens.refresh_token,
    expires_at: Date.now() + result.expires_in * 1000,
    token_type: "Bearer",
    scope: result.scope || currentTokens.scope,
    username: currentTokens.username,
  };

  // Persist atomically BEFORE using the new token
  saveTokens(tokenData);

  console.error("[virgil] Token refreshed successfully");
  return tokenData;
}
