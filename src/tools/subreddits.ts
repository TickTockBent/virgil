import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  getSubredditAbout,
  getSubredditRules,
  getFlairs,
  getMySubreddits,
  searchSubreddits,
  getPostRequirements,
} from "../client/reddit.js";
import { toVirgilError } from "../utils/errors.js";

export function registerSubredditTools(server: McpServer): void {
  server.tool(
    "virgil_subreddit_info",
    "Get subreddit metadata: subscribers, type, submission rules, posting restrictions",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
    },
    async ({ subreddit }) => {
      try {
        const [about, requirements] = await Promise.all([
          getSubredditAbout(subreddit),
          getPostRequirements(subreddit).catch(() => null),
        ]);

        const result = {
          name: about.display_name,
          title: about.title,
          description: about.public_description,
          subscribers: about.subscribers,
          activeUsers: about.active_user_count,
          type: about.subreddit_type,
          submissionType: about.submission_type,
          allowImages: about.allow_images,
          allowVideos: about.allow_videos,
          allowGalleries: about.allow_galleries,
          isCrosspostable: about.is_crosspostable_subreddit,
          spoilersEnabled: about.spoilers_enabled,
          over18: about.over18,
          quarantine: about.quarantine,
          language: about.lang,
          postRequirements: requirements,
        };

        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_subreddit_rules",
    "Get community rules, post requirements, flair requirements, domain restrictions",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
    },
    async ({ subreddit }) => {
      try {
        const rules = await getSubredditRules(subreddit);

        const result = rules.map((rule) => ({
          name: rule.short_name,
          description: rule.description,
          kind: rule.kind,
          violationReason: rule.violation_reason,
        }));

        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_subreddit_flairs",
    "List available post flairs with template IDs and editability",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
    },
    async ({ subreddit }) => {
      try {
        const flairs = await getFlairs(subreddit);

        const result = flairs.map((flair) => ({
          templateId: flair.flair_template_id,
          text: flair.flair_text,
          editable: flair.flair_text_editable,
          type: flair.flair_type,
          backgroundColor: flair.background_color,
          textColor: flair.text_color,
        }));

        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_my_subreddits",
    "List the authenticated user's subscribed subreddits",
    {
      limit: z.number().optional().describe("Number of subreddits to return (max 100, default 25)"),
      after: z.string().optional().describe("Pagination cursor from previous call"),
    },
    async ({ limit, after }) => {
      try {
        const result = await getMySubreddits({ limit, after });

        const subreddits = result.subreddits.map((sub) => ({
          name: sub.display_name,
          title: sub.title,
          subscribers: sub.subscribers,
          type: sub.subreddit_type,
          over18: sub.over18,
        }));

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ subreddits, after: result.after }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_search_subreddits",
    "Search for subreddits by query",
    {
      query: z.string().describe("Search query"),
      limit: z.number().optional().describe("Number of results (max 100, default 10)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, limit, after }) => {
      try {
        const result = await searchSubreddits(query, { limit, after });

        const subreddits = result.subreddits.map((sub) => ({
          name: sub.display_name,
          title: sub.title,
          description: sub.public_description,
          subscribers: sub.subscribers,
          type: sub.subreddit_type,
          over18: sub.over18,
        }));

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ subreddits, after: result.after }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );
}
