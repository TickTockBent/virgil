import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { checkPostVisibility } from "../safety/visibility.js";
import { getPostingStatus } from "../safety/pacer.js";
import { getPromoStatus } from "../safety/promo-tracker.js";
import { preValidate } from "../safety/validator.js";
import { toVirgilError } from "../utils/errors.js";
import type { SubmitPostParams } from "../types.js";

export function registerSafetyTools(server: McpServer): void {
  server.tool(
    "virgil_check_visibility",
    "Check if a post is visible (detects silent removals). Makes an unauthenticated request to verify.",
    {
      subreddit: z.string().describe("Subreddit name"),
      postId: z.string().describe("Post ID (without t3_ prefix)"),
    },
    async ({ subreddit, postId }) => {
      try {
        const result = await checkPostVisibility(subreddit, postId);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_posting_status",
    "Show current pacing state: last post times, cooldown remaining, self-promotion ratio",
    {},
    async () => {
      const postingStatus = getPostingStatus();
      const promoStatus = getPromoStatus();

      return {
        content: [{
          type: "text",
          text: JSON.stringify({
            pacing: postingStatus,
            selfPromotion: promoStatus,
          }, null, 2),
        }],
      };
    },
  );

  server.tool(
    "virgil_pre_validate",
    "Dry-run a submission against subreddit rules without posting. Returns PASS/WARN/FAIL with details.",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
      title: z.string().describe("Post title"),
      kind: z.enum(["self", "link", "image", "video", "gallery", "crosspost"]).describe("Post type"),
      text: z.string().optional().describe("Post body text (for self posts)"),
      url: z.string().optional().describe("URL (for link posts)"),
      flairTemplateId: z.string().optional().describe("Flair template ID"),
    },
    async (params) => {
      try {
        const validationParams: SubmitPostParams = {
          subreddit: params.subreddit,
          title: params.title,
          kind: params.kind,
          text: params.text,
          url: params.url,
          flairTemplateId: params.flairTemplateId,
        };

        const result = await preValidate(validationParams);

        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );
}
