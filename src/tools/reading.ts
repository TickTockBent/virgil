import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  getPosts,
  getPost,
  getComments,
  getMoreChildren,
  getUserPosts,
  search,
} from "../client/reddit.js";
import { toVirgilError } from "../utils/errors.js";
import { toFullname } from "../utils/fullnames.js";
import type { RedditComment, RedditMore } from "../types.js";

function formatPost(post: {
  id: string;
  name: string;
  title: string;
  author: string;
  selftext: string;
  url: string;
  permalink: string;
  subreddit: string;
  created_utc: number;
  score: number;
  upvote_ratio: number;
  num_comments: number;
  is_self: boolean;
  over_18: boolean;
  spoiler: boolean;
  link_flair_text: string | null;
  domain: string;
  is_gallery?: boolean;
}) {
  return {
    id: post.id,
    fullname: post.name,
    title: post.title,
    author: post.author,
    selftext: post.selftext,
    url: post.url,
    permalink: `https://www.reddit.com${post.permalink}`,
    subreddit: post.subreddit,
    createdUtc: post.created_utc,
    score: post.score,
    upvoteRatio: post.upvote_ratio,
    numComments: post.num_comments,
    isSelf: post.is_self,
    isNsfw: post.over_18,
    isSpoiler: post.spoiler,
    flair: post.link_flair_text,
    domain: post.domain,
    isGallery: post.is_gallery || false,
  };
}

function formatComment(comment: RedditComment, depth: number = 0) {
  return {
    id: comment.id,
    fullname: comment.name,
    author: comment.author,
    body: comment.body,
    parentId: comment.parent_id,
    score: comment.score,
    createdUtc: comment.created_utc,
    depth,
    isSubmitter: comment.is_submitter,
    edited: comment.edited,
    distinguished: comment.distinguished,
  };
}

function flattenCommentTree(
  items: Array<RedditComment | RedditMore>,
  depth: number = 0,
): Array<ReturnType<typeof formatComment> | { type: "more"; count: number; parentId: string; childrenIds: string[] }> {
  const result: Array<ReturnType<typeof formatComment> | { type: "more"; count: number; parentId: string; childrenIds: string[] }> = [];

  for (const item of items) {
    if ("children" in item && "count" in item && !("body" in item)) {
      // This is a "more" object
      const moreItem = item as RedditMore;
      if (moreItem.children.length > 0) {
        result.push({
          type: "more",
          count: moreItem.count,
          parentId: moreItem.parent_id,
          childrenIds: moreItem.children,
        });
      }
    } else {
      const comment = item as RedditComment;
      result.push(formatComment(comment, depth));

      // Recurse into replies if present
      if (comment.replies && typeof comment.replies === "object" && comment.replies.data?.children) {
        const childResults = flattenCommentTree(
          comment.replies.data.children.map((c) => c.data),
          depth + 1,
        );
        result.push(...childResults);
      }
    }
  }

  return result;
}

export function registerReadingTools(server: McpServer): void {
  server.tool(
    "virgil_get_posts",
    "Get posts from a subreddit (hot, new, top, rising, controversial) with time filters",
    {
      subreddit: z.string().describe("Subreddit name (without r/ prefix)"),
      sort: z.enum(["hot", "new", "top", "rising", "controversial"]).optional().describe("Sort order (default: hot)"),
      time: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter (for top/controversial)"),
      limit: z.number().optional().describe("Number of posts (max 100, default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ subreddit, sort, time, limit, after }) => {
      try {
        const result = await getPosts(subreddit, sort || "hot", { limit, after, time });

        const posts = result.posts.map(formatPost);

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ posts, after: result.after }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_get_post",
    "Get a single post with full details",
    {
      subreddit: z.string().describe("Subreddit name"),
      postId: z.string().describe("Post ID (without t3_ prefix)"),
    },
    async ({ subreddit, postId }) => {
      try {
        const result = await getPost(subreddit, postId);

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ post: formatPost(result.post) }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_get_comments",
    "Get comment tree for a post, with configurable depth and 'more comments' expansion",
    {
      subreddit: z.string().describe("Subreddit name"),
      postId: z.string().describe("Post ID (without t3_ prefix)"),
      sort: z.enum(["confidence", "top", "new", "controversial", "old", "qa"]).optional().describe("Comment sort order"),
      limit: z.number().optional().describe("Number of top-level comments (max 100)"),
      depth: z.number().optional().describe("Maximum comment depth to fetch"),
      expandMore: z.boolean().optional().describe("Expand 'more comments' objects (costs extra API calls)"),
    },
    async ({ subreddit, postId, sort, limit, depth, expandMore }) => {
      try {
        const result = await getComments(subreddit, postId, { sort, limit, depth });
        let commentItems = flattenCommentTree(result.comments);

        // Optionally expand "more" objects
        if (expandMore) {
          const moreObjects = commentItems.filter(
            (item): item is { type: "more"; count: number; parentId: string; childrenIds: string[] } =>
              "type" in item && item.type === "more",
          );

          if (moreObjects.length > 0) {
            const postFullname = toFullname("post", postId);

            for (const moreObj of moreObjects) {
              if (moreObj.childrenIds.length === 0) continue;

              const expanded = await getMoreChildren(
                postFullname,
                moreObj.childrenIds,
                sort,
              );

              // Reconstruct into tree by parent_id
              const expandedFormatted = expanded
                .filter((item): item is RedditComment => "body" in item)
                .map((comment) => formatComment(comment, comment.depth || 0));

              // Replace the "more" placeholder with expanded comments
              const moreIndex = commentItems.indexOf(moreObj);
              if (moreIndex !== -1) {
                commentItems.splice(moreIndex, 1, ...expandedFormatted);
              }
            }
          }
        }

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              post: formatPost(result.post),
              comments: commentItems,
              commentCount: commentItems.filter((c) => !("type" in c)).length,
            }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_get_user_posts",
    "Get a user's recent posts (for self-promotion ratio calculation or research)",
    {
      username: z.string().describe("Reddit username (without u/ prefix)"),
      sort: z.enum(["hot", "new", "top", "controversial"]).optional().describe("Sort order (default: new)"),
      time: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter"),
      limit: z.number().optional().describe("Number of posts (max 100, default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ username, sort, time, limit, after }) => {
      try {
        const result = await getUserPosts(username, { sort, time, limit, after });
        const posts = result.posts.map(formatPost);

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ posts, after: result.after }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );

  server.tool(
    "virgil_search",
    "Search posts across Reddit or within a subreddit",
    {
      query: z.string().describe("Search query"),
      subreddit: z.string().optional().describe("Restrict search to a specific subreddit"),
      sort: z.enum(["relevance", "hot", "top", "new", "comments"]).optional().describe("Sort order"),
      time: z.enum(["hour", "day", "week", "month", "year", "all"]).optional().describe("Time filter"),
      limit: z.number().optional().describe("Number of results (max 100, default 25)"),
      after: z.string().optional().describe("Pagination cursor"),
    },
    async ({ query, subreddit, sort, time, limit, after }) => {
      try {
        const result = await search(query, { subreddit, sort, time, limit, after });
        const posts = result.posts.map(formatPost);

        return {
          content: [{
            type: "text",
            text: JSON.stringify({ posts, after: result.after }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: JSON.stringify(toVirgilError(err)) }], isError: true };
      }
    },
  );
}
