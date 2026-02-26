import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  submitPost,
  submitComment,
  editText,
  deleteThing,
  vote,
  uploadMediaAsset,
  submitGallery,
} from "../client/reddit.js";
import { toVirgilError, PostRateLimitError } from "../utils/errors.js";
import { toFullname } from "../utils/fullnames.js";
import { preValidate } from "../safety/validator.js";
import { recordPost, recordRatelimit } from "../safety/pacer.js";
import { checkPostVisibility } from "../safety/visibility.js";
import * as fs from "fs";
import * as path from "path";

const MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

async function uploadFile(filePath: string): Promise<string> {
  const filename = path.basename(filePath);
  const mimeType = getMimeType(filePath);

  // Step 1: Request upload lease
  const lease = await uploadMediaAsset(filename, mimeType);

  // Step 2: Upload to S3
  const formData = new FormData();
  for (const field of lease.args.fields) {
    formData.append(field.name, field.value);
  }

  const fileBuffer = fs.readFileSync(filePath);
  const fileBlob = new Blob([fileBuffer], { type: mimeType });
  formData.append("file", fileBlob, filename);

  const uploadResponse = await fetch(lease.args.action, {
    method: "POST",
    body: formData,
  });

  if (!uploadResponse.ok && uploadResponse.status !== 201) {
    throw new Error(`S3 upload failed: ${uploadResponse.status}`);
  }

  return lease.asset.asset_id;
}

export function registerWritingTools(server: McpServer): void {
  server.tool(
    "virgil_submit_post",
    "Submit a post (self, link, image, video, gallery, crosspost) with pre-validation. Runs safety checks by default.",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
      title: z.string().describe("Post title"),
      kind: z.enum(["self", "link", "image", "video", "gallery", "crosspost"]).describe("Post type"),
      text: z.string().optional().describe("Post body text (for self posts)"),
      url: z.string().optional().describe("URL (for link posts)"),
      flairTemplateId: z.string().optional().describe("Flair template ID"),
      flairText: z.string().optional().describe("Custom flair text (if editable)"),
      nsfw: z.boolean().optional().describe("Mark as NSFW"),
      spoiler: z.boolean().optional().describe("Mark as spoiler"),
      sendReplies: z.boolean().optional().describe("Send reply notifications (default: true)"),
      crosspostFullname: z.string().optional().describe("Fullname of post to crosspost (t3_xxx)"),
      filePaths: z.array(z.string()).optional().describe("Local file paths for image/video/gallery uploads"),
      captions: z.array(z.string()).optional().describe("Captions for gallery items"),
      skipValidation: z.boolean().optional().describe("Skip pre-validation (not recommended)"),
      checkVisibility: z.boolean().optional().describe("Check post visibility after submission"),
    },
    async (params) => {
      try {
        // Run pre-validation unless explicitly skipped
        if (!params.skipValidation) {
          const validation = await preValidate({
            subreddit: params.subreddit,
            title: params.title,
            kind: params.kind,
            text: params.text,
            url: params.url,
            flairTemplateId: params.flairTemplateId,
          });

          if (validation.status === "fail") {
            return {
              content: [{
                type: "text",
                text: JSON.stringify({
                  error: "validation_failed",
                  message: "Pre-validation failed. Fix the issues below before submitting.",
                  validation,
                }, null, 2),
              }],
              isError: true,
            };
          }

          // For warnings, include them in the response but proceed
          if (validation.status === "warn") {
            console.error("[virgil] Pre-validation passed with warnings");
          }
        }

        let postResult: { id: string; name?: string; url: string };

        if (params.kind === "gallery" && params.filePaths) {
          // Gallery upload: upload all files, then submit gallery post
          const mediaIds: string[] = [];
          for (const filePath of params.filePaths) {
            const mediaId = await uploadFile(filePath);
            mediaIds.push(mediaId);
          }

          const items = mediaIds.map((mediaId, index) => ({
            media_id: mediaId,
            caption: params.captions?.[index],
          }));

          postResult = await submitGallery({
            sr: params.subreddit,
            title: params.title,
            items,
            flairId: params.flairTemplateId,
            flairText: params.flairText,
            nsfw: params.nsfw,
            spoiler: params.spoiler,
            sendReplies: params.sendReplies,
          });
        } else if ((params.kind === "image" || params.kind === "video") && params.filePaths?.[0]) {
          // Single media upload
          const mediaId = await uploadFile(params.filePaths[0]);
          const mediaUrl = `https://reddit-uploaded-media.s3-accelerate.amazonaws.com/${mediaId}`;

          postResult = await submitPost({
            sr: params.subreddit,
            kind: params.kind,
            title: params.title,
            url: mediaUrl,
            flairId: params.flairTemplateId,
            flairText: params.flairText,
            nsfw: params.nsfw,
            spoiler: params.spoiler,
            sendReplies: params.sendReplies,
          });
        } else {
          // Standard post (self, link, crosspost)
          postResult = await submitPost({
            sr: params.subreddit,
            kind: params.kind === "gallery" ? "self" : params.kind,
            title: params.title,
            text: params.text,
            url: params.url,
            flairId: params.flairTemplateId,
            flairText: params.flairText,
            nsfw: params.nsfw,
            spoiler: params.spoiler,
            sendReplies: params.sendReplies,
            crosspostFullname: params.crosspostFullname,
          });
        }

        // Record in pacer
        let domain: string | undefined;
        if (params.kind === "link" && params.url) {
          try { domain = new URL(params.url).hostname; } catch { /* ignore */ }
        }
        recordPost(params.subreddit, params.title, domain);

        const response: Record<string, unknown> = {
          success: true,
          id: postResult.id,
          fullname: postResult.name,
          url: postResult.url,
        };

        // Optional visibility check
        if (params.checkVisibility) {
          // Brief delay to let Reddit process
          await new Promise((resolve) => setTimeout(resolve, 3000));
          const visibility = await checkPostVisibility(params.subreddit, postResult.id);
          response.visibility = visibility;
        }

        return { content: [{ type: "text", text: JSON.stringify(response, null, 2) }] };
      } catch (err) {
        // Record ratelimit if applicable
        if (err instanceof PostRateLimitError && err.retryAfter) {
          recordRatelimit(err.retryAfter);
        }
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_submit_comment",
    "Reply to a post or comment",
    {
      parentFullname: z.string().describe("Fullname of the parent post (t3_xxx) or comment (t1_xxx)"),
      text: z.string().describe("Comment text (Reddit markdown supported)"),
    },
    async ({ parentFullname, text }) => {
      try {
        const result = await submitComment(parentFullname, text);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              success: true,
              id: result.id,
              fullname: result.name,
            }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_edit",
    "Edit a self-post body or comment",
    {
      fullname: z.string().describe("Fullname of the post (t3_xxx) or comment (t1_xxx)"),
      text: z.string().describe("New text content"),
    },
    async ({ fullname, text }) => {
      try {
        await editText(fullname, text);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ success: true, fullname, message: "Content updated." }),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_delete",
    "Delete a post or comment",
    {
      fullname: z.string().describe("Fullname of the post (t3_xxx) or comment (t1_xxx)"),
    },
    async ({ fullname }) => {
      try {
        await deleteThing(fullname);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ success: true, fullname, message: "Deleted." }),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_vote",
    "Upvote, downvote, or unvote on a post or comment",
    {
      fullname: z.string().describe("Fullname of the post (t3_xxx) or comment (t1_xxx)"),
      direction: z.enum(["up", "down", "none"]).describe("Vote direction: up, down, or none (unvote)"),
    },
    async ({ fullname, direction }) => {
      try {
        const directionMap = { up: 1, down: -1, none: 0 } as const;
        await vote(fullname, directionMap[direction]);
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ success: true, fullname, direction }),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );
}
