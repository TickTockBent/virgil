import * as http from "http";
import * as crypto from "crypto";
import open from "open";
import { saveTokens, loadTokens } from "./storage.js";
import { getValidAccessToken } from "./token-manager.js";
import type { TokenData, RedditUser, VirgilConfig } from "../types.js";

const REDDIT_AUTH_URL = "https://www.reddit.com/api/v1/authorize";
const REDDIT_TOKEN_URL = "https://www.reddit.com/api/v1/access_token";
const REDDIT_REVOKE_URL = "https://www.reddit.com/api/v1/revoke_token";
const REDDIT_ME_URL = "https://oauth.reddit.com/api/v1/me";

const SCOPES = "identity read submit edit vote flair mysubreddits save subscribe";
const CALLBACK_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

export function getConfig(): VirgilConfig {
  const clientId = process.env.VIRGIL_CLIENT_ID;
  const clientSecret = process.env.VIRGIL_CLIENT_SECRET;

  if (!clientId) {
    throw new Error("VIRGIL_CLIENT_ID environment variable is required");
  }
  if (!clientSecret) {
    throw new Error("VIRGIL_CLIENT_SECRET environment variable is required");
  }

  return {
    clientId,
    clientSecret,
    redirectUri: process.env.VIRGIL_REDIRECT_URI || "http://localhost:7777/oauth/callback",
    minPostDelay: parseInt(process.env.VIRGIL_MIN_POST_DELAY || "900", 10),
    promoRatioWarn: parseFloat(process.env.VIRGIL_PROMO_RATIO_WARN || "0.1"),
  };
}

function getBasicAuthHeader(clientId: string, clientSecret: string): string {
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  return `Basic ${credentials}`;
}

async function exchangeCodeForTokens(
  code: string,
  config: VirgilConfig,
): Promise<{ access_token: string; refresh_token: string; expires_in: number; scope: string }> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
  });

  const response = await fetch(REDDIT_TOKEN_URL, {
    method: "POST",
    headers: {
      "Authorization": getBasicAuthHeader(config.clientId, config.clientSecret),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token exchange failed (${response.status}): ${text}`);
  }

  const data = await response.json() as Record<string, unknown>;

  if (data.error) {
    throw new Error(`Token exchange error: ${data.error}`);
  }

  return {
    access_token: data.access_token as string,
    refresh_token: data.refresh_token as string,
    expires_in: data.expires_in as number,
    scope: data.scope as string,
  };
}

export async function refreshAccessToken(
  refreshToken: string,
  config: VirgilConfig,
): Promise<{ access_token: string; expires_in: number; scope: string }> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const response = await fetch(REDDIT_TOKEN_URL, {
    method: "POST",
    headers: {
      "Authorization": getBasicAuthHeader(config.clientId, config.clientSecret),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Token refresh failed (${response.status}): ${text}`);
  }

  const data = await response.json() as Record<string, unknown>;

  if (data.error) {
    throw new Error(`Token refresh error: ${data.error}`);
  }

  return {
    access_token: data.access_token as string,
    expires_in: data.expires_in as number,
    scope: data.scope as string,
  };
}

async function fetchUsername(accessToken: string): Promise<string> {
  const response = await fetch(REDDIT_ME_URL, {
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "User-Agent": "desktop:com.ticktockbent.virgil:v1.0.0 (by /u/unknown)",
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch user info (${response.status})`);
  }

  const data = await response.json() as RedditUser;
  return data.name;
}

function startOAuthFlow(config: VirgilConfig): Promise<string> {
  return new Promise((resolve, reject) => {
    const state = crypto.randomBytes(16).toString("hex");
    const redirectUrl = new URL(config.redirectUri);
    const port = parseInt(redirectUrl.port, 10);

    const server = http.createServer((req, res) => {
      const requestUrl = new URL(req.url || "/", `http://localhost:${port}`);

      if (requestUrl.pathname !== redirectUrl.pathname) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const receivedState = requestUrl.searchParams.get("state");
      const code = requestUrl.searchParams.get("code");
      const error = requestUrl.searchParams.get("error");

      if (error) {
        res.writeHead(400);
        res.end(`Authorization denied: ${error}`);
        cleanup();
        reject(new Error(`OAuth denied: ${error}`));
        return;
      }

      if (receivedState !== state) {
        res.writeHead(400);
        res.end("State mismatch — possible CSRF attack");
        cleanup();
        reject(new Error("OAuth state mismatch"));
        return;
      }

      if (!code) {
        res.writeHead(400);
        res.end("No authorization code received");
        cleanup();
        reject(new Error("No authorization code"));
        return;
      }

      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`
        <html>
          <body style="font-family: system-ui; text-align: center; padding: 60px;">
            <h1>Virgil — Authorized</h1>
            <p>You can close this tab and return to your terminal.</p>
          </body>
        </html>
      `);

      cleanup();
      resolve(code);
    });

    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error("OAuth callback timed out after 2 minutes"));
    }, CALLBACK_TIMEOUT_MS);

    function cleanup(): void {
      clearTimeout(timeout);
      server.close();
    }

    server.listen(port, () => {
      const authUrl = new URL(REDDIT_AUTH_URL);
      authUrl.searchParams.set("client_id", config.clientId);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("redirect_uri", config.redirectUri);
      authUrl.searchParams.set("duration", "permanent");
      authUrl.searchParams.set("scope", SCOPES);

      console.error(`[virgil] Opening browser for Reddit authorization...`);
      console.error(`[virgil] If the browser doesn't open, visit: ${authUrl.toString()}`);

      open(authUrl.toString()).catch(() => {
        console.error("[virgil] Could not open browser automatically.");
      });
    });

    server.on("error", (err) => {
      cleanup();
      reject(new Error(`OAuth server failed: ${err.message}`));
    });
  });
}

export async function authenticate(): Promise<void> {
  const config = getConfig();
  const existingTokens = loadTokens();

  if (existingTokens) {
    try {
      // Validate by attempting to get a valid access token (refreshes if needed)
      await getValidAccessToken();
      console.error(`[virgil] Authenticated as /u/${existingTokens.username}`);
      return;
    } catch {
      console.error("[virgil] Stored tokens invalid, starting fresh OAuth flow");
    }
  }

  // Start fresh OAuth flow
  const code = await startOAuthFlow(config);
  const tokenResponse = await exchangeCodeForTokens(code, config);
  const username = await fetchUsername(tokenResponse.access_token);

  const tokenData: TokenData = {
    access_token: tokenResponse.access_token,
    refresh_token: tokenResponse.refresh_token,
    expires_at: Date.now() + tokenResponse.expires_in * 1000,
    token_type: "Bearer",
    scope: tokenResponse.scope,
    username,
  };

  saveTokens(tokenData);
  console.error(`[virgil] Authenticated as /u/${username}`);
}

export async function getAuthStatus(): Promise<{
  authenticated: boolean;
  username?: string;
  karma?: { link: number; comment: number; total: number };
  accountAge?: string;
  tokenExpiry?: string;
  scopes?: string[];
  error?: string;
}> {
  const tokens = loadTokens();
  if (!tokens) {
    return { authenticated: false, error: "No stored tokens. Authentication required." };
  }

  try {
    const accessToken = await getValidAccessToken();
    const config = getConfig();

    const response = await fetch(REDDIT_ME_URL, {
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "User-Agent": `desktop:com.ticktockbent.virgil:v1.0.0 (by /u/${tokens.username})`,
      },
    });

    if (!response.ok) {
      return { authenticated: false, error: `API returned ${response.status}` };
    }

    const user = await response.json() as RedditUser;
    const accountCreated = new Date(user.created_utc * 1000);
    const ageMs = Date.now() - accountCreated.getTime();
    const ageDays = Math.floor(ageMs / (1000 * 60 * 60 * 24));

    return {
      authenticated: true,
      username: user.name,
      karma: {
        link: user.link_karma,
        comment: user.comment_karma,
        total: user.total_karma,
      },
      accountAge: `${ageDays} days (created ${accountCreated.toISOString().split("T")[0]})`,
      tokenExpiry: new Date(tokens.expires_at).toISOString(),
      scopes: tokens.scope.split(" "),
    };
  } catch (err) {
    return {
      authenticated: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function logout(): Promise<{ success: boolean; message: string }> {
  const tokens = loadTokens();
  if (!tokens) {
    return { success: true, message: "No tokens to revoke." };
  }

  const config = getConfig();

  // Revoke the refresh token (also invalidates access tokens)
  try {
    const body = new URLSearchParams({
      token: tokens.refresh_token,
      token_type_hint: "refresh_token",
    });

    await fetch(REDDIT_REVOKE_URL, {
      method: "POST",
      headers: {
        "Authorization": getBasicAuthHeader(config.clientId, config.clientSecret),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
    });
  } catch {
    // Token may already be invalid — proceed with cleanup
  }

  const { clearTokens } = await import("./storage.js");
  clearTokens();

  return { success: true, message: "Tokens revoked and cleared." };
}
