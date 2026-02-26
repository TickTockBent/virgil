import type { RedditListing, RedditListingData } from "../types.js";

export function parseListingResponse<T>(response: unknown): {
  items: T[];
  after: string | null;
  before: string | null;
} {
  const listing = response as RedditListing<T>;
  if (!listing || listing.kind !== "Listing" || !listing.data) {
    return { items: [], after: null, before: null };
  }

  const items = listing.data.children.map((child) => child.data);
  return {
    items,
    after: listing.data.after,
    before: listing.data.before,
  };
}

export function buildPaginationParams(opts: {
  limit?: number;
  after?: string;
  before?: string;
  count?: number;
}): Record<string, string> {
  const params: Record<string, string> = {};

  if (opts.limit !== undefined) {
    params.limit = String(Math.min(opts.limit, 100));
  }
  if (opts.after) {
    params.after = opts.after;
  }
  if (opts.before) {
    params.before = opts.before;
  }
  if (opts.count !== undefined) {
    params.count = String(opts.count);
  }

  return params;
}
