import { redditFetchUnauthenticated } from "../client/reddit.js";
import type { RedditListing, RedditPost } from "../types.js";

export async function checkPostVisibility(
  subreddit: string,
  postId: string,
): Promise<{
  visible: boolean;
  status: "visible" | "removed" | "not_found" | "unknown";
  message: string;
}> {
  const publicUrl = `https://www.reddit.com/r/${subreddit}/comments/${postId}.json`;

  try {
    const response = await redditFetchUnauthenticated<unknown[]>(publicUrl);

    if (!response || !Array.isArray(response) || response.length === 0) {
      return {
        visible: false,
        status: "not_found",
        message: "Post not found via public API. It may have been removed.",
      };
    }

    const postListing = response[0] as RedditListing<RedditPost>;
    const postData = postListing?.data?.children?.[0]?.data;

    if (!postData) {
      return {
        visible: false,
        status: "not_found",
        message: "Post data not found in response.",
      };
    }

    // Check for removal indicators
    if (postData.removed_by_category) {
      const reasons: Record<string, string> = {
        moderator: "Removed by a moderator.",
        automod_filtered: "Caught by AutoModerator. Consider messaging the moderators via modmail.",
        reddit: "Removed by Reddit's site-wide spam filter.",
        deleted: "Deleted by the author.",
        content_takedown: "Removed due to content policy violation.",
        anti_evil_ops: "Removed by Reddit's Anti-Evil Operations team.",
        community_ops: "Removed by Reddit's Community Operations team.",
        author: "Deleted by the author.",
      };

      const reason = reasons[postData.removed_by_category] || `Removed (reason: ${postData.removed_by_category})`;

      return {
        visible: false,
        status: "removed",
        message: `Post appears to be removed. ${reason}`,
      };
    }

    if (postData.banned_by !== null && postData.banned_by !== undefined) {
      return {
        visible: false,
        status: "removed",
        message: "Post has been removed by moderators.",
      };
    }

    // If selftext is "[removed]" or "[deleted]"
    if (postData.selftext === "[removed]") {
      return {
        visible: false,
        status: "removed",
        message: "Post content has been removed. Your post may have been caught by AutoModerator. Consider messaging the moderators via modmail.",
      };
    }

    if (postData.selftext === "[deleted]") {
      return {
        visible: false,
        status: "removed",
        message: "Post has been deleted.",
      };
    }

    return {
      visible: true,
      status: "visible",
      message: "Post is publicly visible.",
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes("Not found")) {
      return {
        visible: false,
        status: "not_found",
        message: "Post returned 404. It may have been removed or the subreddit may be private.",
      };
    }

    return {
      visible: false,
      status: "unknown",
      message: `Could not determine visibility: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
