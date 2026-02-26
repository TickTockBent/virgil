// --- Configuration ---

export interface VirgilConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  minPostDelay: number;
  promoRatioWarn: number;
}

// --- Token Storage ---

export interface TokenData {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  token_type: string;
  scope: string;
  username: string;
}

// --- Error Types ---

export type VirgilErrorCode =
  | "not_found"
  | "rate_limited"
  | "post_rate_limited"
  | "auth_failed"
  | "auth_required"
  | "invalid_request"
  | "validation_failed"
  | "pacing_blocked"
  | "silently_removed"
  | "subreddit_restricted"
  | "flair_required"
  | "api_error";

export interface VirgilError {
  error: VirgilErrorCode;
  message: string;
  details?: unknown;
  retryAfter?: number;
}

// --- Rate Limiting ---

export interface RateLimitState {
  used: number;
  remaining: number;
  resetAt: number;
}

// --- Reddit API Response Types ---

export interface RedditUser {
  name: string;
  id: string;
  link_karma: number;
  comment_karma: number;
  total_karma: number;
  created_utc: number;
  has_verified_email: boolean;
  is_gold: boolean;
  is_mod: boolean;
  icon_img: string;
}

export interface RedditSubreddit {
  display_name: string;
  display_name_prefixed: string;
  title: string;
  public_description: string;
  description: string;
  subscribers: number;
  active_user_count: number;
  created_utc: number;
  subreddit_type: "public" | "restricted" | "private" | "gold_restricted" | "archived";
  submission_type: "any" | "link" | "self";
  allow_images: boolean;
  allow_videos: boolean;
  allow_galleries: boolean;
  is_crosspostable_subreddit: boolean;
  spoilers_enabled: boolean;
  over18: boolean;
  url: string;
  community_icon: string;
  banner_background_image: string;
  lang: string;
  quarantine: boolean;
}

export interface RedditFlairTemplate {
  flair_template_id: string;
  flair_text: string;
  flair_text_editable: boolean;
  flair_type: string;
  flair_css_class: string;
  background_color: string;
  text_color: "dark" | "light";
  allowable_content: string;
}

export interface RedditRule {
  kind: string;
  short_name: string;
  description: string;
  violation_reason: string;
  created_utc: number;
  priority: number;
}

export interface RedditPostRequirements {
  body_blacklisted_strings: string[];
  body_required_strings: string[];
  body_restriction_policy: string;
  body_text_max_length: number | null;
  body_text_min_length: number | null;
  domain_blacklist: string[];
  domain_whitelist: string[];
  gallery_max_items: number | null;
  gallery_min_items: number | null;
  guidelines_text: string | null;
  is_flair_required: boolean;
  link_repost_age: number | null;
  title_blacklisted_strings: string[];
  title_required_strings: string[];
  title_text_max_length: number | null;
  title_text_min_length: number | null;
}

export interface RedditPost {
  id: string;
  name: string;
  title: string;
  author: string;
  author_fullname?: string;
  selftext: string;
  selftext_html: string | null;
  url: string;
  permalink: string;
  subreddit: string;
  subreddit_name_prefixed: string;
  subreddit_id: string;
  created_utc: number;
  score: number;
  ups: number;
  downs: number;
  upvote_ratio: number;
  num_comments: number;
  num_crossposts: number;
  is_self: boolean;
  is_video: boolean;
  is_original_content: boolean;
  over_18: boolean;
  spoiler: boolean;
  locked: boolean;
  stickied: boolean;
  archived: boolean;
  distinguished: string | null;
  link_flair_text: string | null;
  link_flair_template_id: string | null;
  thumbnail: string;
  domain: string;
  post_hint?: string;
  is_gallery?: boolean;
  gallery_data?: { items: Array<{ media_id: string; caption?: string; outbound_url?: string }> };
  media_metadata?: Record<string, { status: string; e: string; m: string; s: { u: string; x: number; y: number } }>;
  removed_by_category?: string | null;
  banned_by?: string | null;
}

export interface RedditComment {
  id: string;
  name: string;
  body: string;
  body_html: string;
  author: string;
  author_fullname?: string;
  parent_id: string;
  link_id: string;
  subreddit: string;
  created_utc: number;
  score: number;
  ups: number;
  downs: number;
  depth: number;
  is_submitter: boolean;
  stickied: boolean;
  distinguished: string | null;
  edited: number | boolean;
  locked: boolean;
  replies?: RedditListing<RedditComment> | "";
}

export interface RedditMore {
  id: string;
  name: string;
  count: number;
  depth: number;
  parent_id: string;
  children: string[];
}

// --- Listing / Pagination ---

export interface RedditListingData<T> {
  after: string | null;
  before: string | null;
  children: Array<{ kind: string; data: T }>;
  dist: number;
  modhash: string;
}

export interface RedditListing<T> {
  kind: "Listing";
  data: RedditListingData<T>;
}

// --- Thing Type Prefixes ---

export type ThingType = "comment" | "account" | "post" | "message" | "subreddit";

// --- Pacing State ---

export interface PacerState {
  lastPostTimestamps: Record<string, number>;
  ratelimitCooldownUntil: number | null;
  domainPostCounts: Record<string, number>;
  totalPostCount: number;
  recentTitles: Array<{ title: string; timestamp: number; subreddit: string }>;
}

// --- Validation ---

export type ValidationStatus = "pass" | "warn" | "fail";

export interface ValidationCheck {
  name: string;
  status: ValidationStatus;
  message: string;
  details?: unknown;
}

export interface ValidationResult {
  status: ValidationStatus;
  checks: ValidationCheck[];
}

// --- Media Upload ---

export interface MediaAssetLease {
  asset: {
    asset_id: string;
    processing_state: string;
    payload: {
      filepath: string;
    };
    websocket_url: string;
  };
  args: {
    action: string;
    fields: Array<{ name: string; value: string }>;
  };
}

export interface SubmitPostParams {
  subreddit: string;
  title: string;
  kind: "self" | "link" | "image" | "video" | "gallery" | "crosspost";
  text?: string;
  url?: string;
  flairTemplateId?: string;
  flairText?: string;
  nsfw?: boolean;
  spoiler?: boolean;
  sendReplies?: boolean;
  resubmit?: boolean;
  crosspostFullname?: string;
  filePaths?: string[];
  captions?: string[];
  skipValidation?: boolean;
  checkVisibility?: boolean;
}
