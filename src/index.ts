#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { authenticate } from "./auth/oauth.js";
import { registerAuthTools } from "./tools/auth.js";
import { registerSubredditTools } from "./tools/subreddits.js";
import { registerReadingTools } from "./tools/reading.js";
import { registerWritingTools } from "./tools/writing.js";
import { registerSafetyTools } from "./tools/safety.js";

async function main(): Promise<void> {
  console.error("[virgil] Starting Virgil — Reddit MCP Connector");

  const server = new McpServer({
    name: "virgil",
    version: "1.0.0",
  });

  registerAuthTools(server);
  registerSubredditTools(server);
  registerReadingTools(server);
  registerWritingTools(server);
  registerSafetyTools(server);

  try {
    await authenticate();
  } catch (err) {
    console.error(
      `[virgil] Authentication failed: ${err instanceof Error ? err.message : err}`,
    );
    console.error(
      "[virgil] Server will start but tools requiring auth will fail. Use virgil_auth_status to check.",
    );
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("[virgil] MCP server running on stdio");
}

main().catch((err) => {
  console.error("[virgil] Fatal error:", err);
  process.exit(1);
});
