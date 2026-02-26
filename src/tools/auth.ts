import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getAuthStatus, logout } from "../auth/oauth.js";
import { getRateLimitStatus } from "../client/rate-limiter.js";

export function registerAuthTools(server: McpServer): void {
  server.tool(
    "virgil_auth_status",
    "Check authentication state, username, karma, account age, token expiry, and scopes",
    {},
    async () => {
      const result = await getAuthStatus();
      const rateLimits = getRateLimitStatus();
      const output = { ...result, rateLimits };
      return { content: [{ type: "text", text: JSON.stringify(output, null, 2) }] };
    },
  );

  server.tool(
    "virgil_auth_logout",
    "Revoke tokens and clear stored credentials",
    {},
    async () => {
      const result = await logout();
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    },
  );
}
