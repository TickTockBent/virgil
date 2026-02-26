import { getValidAccessToken } from "../auth/token-manager.js";
import { getUserAgent } from "./user-agent.js";
import { checkRateLimit, updateFromHeaders, decrementRemaining } from "./rate-limiter.js";
import { VirgilApiError, PostRateLimitError } from "../utils/errors.js";
import { parseListingResponse, buildPaginationParams } from "../utils/listings.js";
import type {
  RedditUser,
  RedditSubreddit,
  RedditRule,
  RedditPostRequirements,
  RedditFlairTemplate,
  RedditPost,
  RedditComment,
  RedditMore,
  RedditListing,
  MediaAssetLease,
} from "../types.js";

const OAUTH_BASE = "https://oauth.reddit.com";
const PUBLIC_BASE = "https://www.reddit.com";

// --- Core HTTP ---

function extractHeaders(response: Response): Record<string, string | undefined> {
  const headers: Record<string, string | undefined> = {};
  for (const key of ["x-ratelimit-used", "x-ratelimit-remaining", "x-ratelimit-reset"]) {
    headers[key] = response.headers.get(key) ?? undefined;
  }
  return headers;
}

function mapRedditError(status: number, data: unknown, path: string): VirgilApiError {
  const body = data as Record<string, unknown>;

  // Reddit RATELIMIT error (content-level, not API-level)
  if (body?.json) {
    const jsonData = body.json as Record<string, unknown>;
    const errors = jsonData.errors as string[][] | undefined;
    if (errors) {
      for (const errorArr of errors) {
        if (errorArr[0] === "RATELIMIT") {
          // Parse wait time from message like "you are doing that too much. try again in 7 minutes."
          const message = errorArr[1] || "";
          const minuteMatch = message.match(/(\d+)\s*minute/);
          const secondMatch = message.match(/(\d+)\s*second/);
          let waitSeconds = 600; // default 10 min
          if (minuteMatch) waitSeconds = parseInt(minuteMatch[1], 10) * 60;
          else if (secondMatch) waitSeconds = parseInt(secondMatch[1], 10);
          return new PostRateLimitError(waitSeconds);
        }
      }
      const errorMessages = errors.map((e) => e.join(": ")).join("; ");
      return new VirgilApiError("api_error", `Reddit API error: ${errorMessages}`, { details: errors });
    }
  }

  if (status === 401 || status === 403) {
    return new VirgilApiError(
      status === 401 ? "auth_failed" : "subreddit_restricted",
      `${path}: ${status === 401 ? "Authentication failed" : "Access forbidden"}`,
    );
  }
  if (status === 404) {
    return new VirgilApiError("not_found", `${path}: Not found`);
  }

  const message = body?.message || body?.error || `HTTP ${status}`;
  return new VirgilApiError("api_error", `${path}: ${message}`, { details: body });
}

export async function redditFetch<T = unknown>(
  method: string,
  path: string,
  options?: {
    body?: Record<string, string>;
    query?: Record<string, string>;
    raw?: boolean;
  },
): Promise<T> {
  checkRateLimit();

  const accessToken = await getValidAccessToken();
  const url = new URL(path, OAUTH_BASE);

  if (options?.query) {
    for (const [key, value] of Object.entries(options.query)) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = {
    "Authorization": `Bearer ${accessToken}`,
    "User-Agent": getUserAgent(),
  };

  let fetchBody: string | undefined;

  if (options?.body) {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    const formData = new URLSearchParams(options.body);
    // Reddit POST endpoints require api_type=json to get JSON responses
    if (!formData.has("api_type")) {
      formData.set("api_type", "json");
    }
    fetchBody = formData.toString();
  }

  const response = await fetch(url.toString(), {
    method,
    headers,
    body: fetchBody,
  });

  // Update rate limiter from response headers
  updateFromHeaders(extractHeaders(response));
  decrementRemaining();

  if (!response.ok) {
    let errorData: unknown;
    try {
      errorData = await response.json();
    } catch {
      errorData = await response.text();
    }
    throw mapRedditError(response.status, errorData, path);
  }

  if (options?.raw) {
    return response as unknown as T;
  }

  const data = await response.json();

  // Check for errors in json wrapper (Reddit sometimes returns 200 with errors)
  const jsonWrapper = data as Record<string, unknown>;
  if (jsonWrapper?.json) {
    const innerJson = jsonWrapper.json as Record<string, unknown>;
    const errors = innerJson.errors as string[][] | undefined;
    if (errors && errors.length > 0) {
      throw mapRedditError(200, data, path);
    }
  }

  return data as T;
}

export async function redditFetchUnauthenticated<T = unknown>(
  urlString: string,
): Promise<T> {
  const response = await fetch(urlString, {
    headers: {
      "User-Agent": getUserAgent(),
    },
  });

  if (!response.ok) {
    if (response.status === 404) {
      throw new VirgilApiError("not_found", `${urlString}: Not found`);
    }
    throw new VirgilApiError("api_error", `${urlString}: HTTP ${response.status}`);
  }

  return (await response.json()) as T;
}

// --- Identity ---

export async function getMe(): Promise<RedditUser> {
  return redditFetch<RedditUser>("GET", "/api/v1/me");
}

// --- Subreddit Info ---

export async function getSubredditAbout(subreddit: string): Promise<RedditSubreddit> {
  const response = await redditFetch<{ kind: string; data: RedditSubreddit }>(
    "GET",
    `/r/${subreddit}/about`,
  );
  return response.data;
}

export async function getSubredditRules(subreddit: string): Promise<RedditRule[]> {
  const response = await redditFetch<{ rules: RedditRule[] }>(
    "GET",
    `/r/${subreddit}/about/rules`,
  );
  return response.rules || [];
}

export async function getPostRequirements(subreddit: string): Promise<RedditPostRequirements> {
  return redditFetch<RedditPostRequirements>(
    "GET",
    `/api/v1/${subreddit}/post_requirements`,
  );
}

export async function getFlairs(subreddit: string): Promise<RedditFlairTemplate[]> {
  return redditFetch<RedditFlairTemplate[]>(
    "GET",
    `/r/${subreddit}/api/link_flair_v2`,
  );
}

// --- Subscriptions ---

export async function getMySubreddits(opts?: {
  limit?: number;
  after?: string;
}): Promise<{ subreddits: RedditSubreddit[]; after: string | null }> {
  const query = buildPaginationParams({ limit: opts?.limit || 25, after: opts?.after });
  const response = await redditFetch<unknown>(
    "GET",
    "/subreddits/mine/subscriber",
    { query },
  );
  const parsed = parseListingResponse<RedditSubreddit>(response);
  return { subreddits: parsed.items, after: parsed.after };
}

export async function searchSubreddits(
  queryText: string,
  opts?: { limit?: number; after?: string },
): Promise<{ subreddits: RedditSubreddit[]; after: string | null }> {
  const query: Record<string, string> = {
    q: queryText,
    ...buildPaginationParams({ limit: opts?.limit || 10, after: opts?.after }),
  };
  const response = await redditFetch<unknown>(
    "GET",
    "/subreddits/search",
    { query },
  );
  const parsed = parseListingResponse<RedditSubreddit>(response);
  return { subreddits: parsed.items, after: parsed.after };
}

// --- Posts ---

export async function getPosts(
  subreddit: string,
  sort: "hot" | "new" | "top" | "rising" | "controversial" = "hot",
  opts?: { limit?: number; after?: string; time?: "hour" | "day" | "week" | "month" | "year" | "all" },
): Promise<{ posts: RedditPost[]; after: string | null }> {
  const query: Record<string, string> = {
    ...buildPaginationParams({ limit: opts?.limit || 25, after: opts?.after }),
  };
  if (opts?.time) {
    query.t = opts.time;
  }
  const response = await redditFetch<unknown>(
    "GET",
    `/r/${subreddit}/${sort}`,
    { query },
  );
  const parsed = parseListingResponse<RedditPost>(response);
  return { posts: parsed.items, after: parsed.after };
}

export async function getPost(
  subreddit: string,
  postId: string,
): Promise<{ post: RedditPost; comments: RedditComment[] }> {
  // Reddit returns an array of two listings: [post listing, comments listing]
  const response = await redditFetch<unknown[]>(
    "GET",
    `/r/${subreddit}/comments/${postId}`,
    { query: { limit: "0" } }, // limit=0 for just the post, no comments
  );

  const postListing = parseListingResponse<RedditPost>(response[0]);
  const post = postListing.items[0];

  return { post, comments: [] };
}

export async function getComments(
  subreddit: string,
  postId: string,
  opts?: { sort?: "confidence" | "top" | "new" | "controversial" | "old" | "qa"; limit?: number; depth?: number },
): Promise<{ post: RedditPost; comments: Array<RedditComment | RedditMore>; after: string | null }> {
  const query: Record<string, string> = {
    ...buildPaginationParams({ limit: opts?.limit || 50 }),
  };
  if (opts?.sort) query.sort = opts.sort;
  if (opts?.depth !== undefined) query.depth = String(opts.depth);

  const response = await redditFetch<unknown[]>(
    "GET",
    `/r/${subreddit}/comments/${postId}`,
    { query },
  );

  const postListing = parseListingResponse<RedditPost>(response[0]);
  const post = postListing.items[0];

  const commentsListing = response[1] as RedditListing<RedditComment | RedditMore>;
  const commentItems: Array<RedditComment | RedditMore> = [];

  if (commentsListing?.data?.children) {
    for (const child of commentsListing.data.children) {
      commentItems.push(child.data);
    }
  }

  return {
    post,
    comments: commentItems,
    after: commentsListing?.data?.after || null,
  };
}

export async function getMoreChildren(
  postFullname: string,
  childrenIds: string[],
  sort?: string,
): Promise<Array<RedditComment | RedditMore>> {
  // Batch in groups of 100
  const allResults: Array<RedditComment | RedditMore> = [];

  for (let i = 0; i < childrenIds.length; i += 100) {
    const batch = childrenIds.slice(i, i + 100);
    const body: Record<string, string> = {
      link_id: postFullname,
      children: batch.join(","),
      limit_children: "false",
    };
    if (sort) body.sort = sort;

    const response = await redditFetch<{ json: { data: { things: Array<{ kind: string; data: RedditComment | RedditMore }> } } }>(
      "POST",
      "/api/morechildren",
      { body },
    );

    const things = response?.json?.data?.things || [];
    for (const thing of things) {
      allResults.push(thing.data);
    }
  }

  return allResults;
}

export async function getUserPosts(
  username: string,
  opts?: { sort?: "hot" | "new" | "top" | "controversial"; limit?: number; after?: string; time?: string },
): Promise<{ posts: RedditPost[]; after: string | null }> {
  const query: Record<string, string> = {
    ...buildPaginationParams({ limit: opts?.limit || 25, after: opts?.after }),
  };
  if (opts?.time) query.t = opts.time;
  const sort = opts?.sort || "new";

  const response = await redditFetch<unknown>(
    "GET",
    `/user/${username}/submitted`,
    { query: { ...query, sort } },
  );
  const parsed = parseListingResponse<RedditPost>(response);
  return { posts: parsed.items, after: parsed.after };
}

export async function search(
  queryText: string,
  opts?: {
    subreddit?: string;
    sort?: "relevance" | "hot" | "top" | "new" | "comments";
    time?: "hour" | "day" | "week" | "month" | "year" | "all";
    limit?: number;
    after?: string;
    type?: "link" | "sr" | "user";
  },
): Promise<{ posts: RedditPost[]; after: string | null }> {
  const query: Record<string, string> = {
    q: queryText,
    ...buildPaginationParams({ limit: opts?.limit || 25, after: opts?.after }),
  };
  if (opts?.sort) query.sort = opts.sort;
  if (opts?.time) query.t = opts.time;
  if (opts?.type) query.type = opts.type;
  if (opts?.subreddit) query.restrict_sr = "true";

  const basePath = opts?.subreddit ? `/r/${opts.subreddit}/search` : "/search";

  const response = await redditFetch<unknown>("GET", basePath, { query });
  const parsed = parseListingResponse<RedditPost>(response);
  return { posts: parsed.items, after: parsed.after };
}

// --- Write Operations ---

export async function submitPost(params: {
  sr: string;
  kind: "self" | "link" | "image" | "video" | "crosspost";
  title: string;
  text?: string;
  url?: string;
  flairId?: string;
  flairText?: string;
  nsfw?: boolean;
  spoiler?: boolean;
  sendReplies?: boolean;
  resubmit?: boolean;
  crosspostFullname?: string;
}): Promise<{ id: string; name: string; url: string }> {
  const body: Record<string, string> = {
    sr: params.sr,
    kind: params.kind,
    title: params.title,
    resubmit: String(params.resubmit ?? true),
    sendreplies: String(params.sendReplies ?? true),
  };

  if (params.text !== undefined) body.text = params.text;
  if (params.url !== undefined) body.url = params.url;
  if (params.flairId) body.flair_id = params.flairId;
  if (params.flairText) body.flair_text = params.flairText;
  if (params.nsfw) body.nsfw = "true";
  if (params.spoiler) body.spoiler = "true";
  if (params.crosspostFullname) body.crosspost_fullname = params.crosspostFullname;

  const response = await redditFetch<{ json: { data: { id: string; name: string; url: string } } }>(
    "POST",
    "/api/submit",
    { body },
  );

  return response.json.data;
}

export async function submitComment(
  parentFullname: string,
  text: string,
): Promise<{ id: string; name: string }> {
  const response = await redditFetch<{ json: { data: { things: Array<{ data: { id: string; name: string } }> } } }>(
    "POST",
    "/api/comment",
    { body: { thing_id: parentFullname, text } },
  );

  const thing = response.json.data.things[0];
  return { id: thing.data.id, name: thing.data.name };
}

export async function editText(
  fullname: string,
  text: string,
): Promise<void> {
  await redditFetch("POST", "/api/editusertext", {
    body: { thing_id: fullname, text },
  });
}

export async function deleteThing(fullname: string): Promise<void> {
  await redditFetch("POST", "/api/del", {
    body: { id: fullname },
  });
}

export async function vote(
  fullname: string,
  direction: 1 | 0 | -1,
): Promise<void> {
  await redditFetch("POST", "/api/vote", {
    body: { id: fullname, dir: String(direction) },
  });
}

// --- Media Upload ---

export async function uploadMediaAsset(
  filename: string,
  mimeType: string,
): Promise<MediaAssetLease> {
  return redditFetch<MediaAssetLease>("POST", "/api/media/asset.json", {
    body: {
      filepath: filename,
      mimetype: mimeType,
    },
  });
}

export async function submitGallery(params: {
  sr: string;
  title: string;
  items: Array<{ media_id: string; caption?: string; outbound_url?: string }>;
  flairId?: string;
  flairText?: string;
  nsfw?: boolean;
  spoiler?: boolean;
  sendReplies?: boolean;
}): Promise<{ id: string; url: string }> {
  // Gallery submissions use JSON body, not form-encoded
  const accessToken = await getValidAccessToken();

  const payload: Record<string, unknown> = {
    sr: params.sr,
    title: params.title,
    items: params.items,
    sendreplies: params.sendReplies ?? true,
    nsfw: params.nsfw ?? false,
    spoiler: params.spoiler ?? false,
    validate_on_submit: true,
  };

  if (params.flairId) payload.flair_id = params.flairId;
  if (params.flairText) payload.flair_text = params.flairText;

  checkRateLimit();

  const response = await fetch(`${OAUTH_BASE}/api/submit_gallery_post.json`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${accessToken}`,
      "User-Agent": getUserAgent(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  updateFromHeaders(extractHeaders(response));
  decrementRemaining();

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw mapRedditError(response.status, errorData, "/api/submit_gallery_post.json");
  }

  const data = await response.json() as { json: { data: { id: string; url: string } } };
  return data.json.data;
}
