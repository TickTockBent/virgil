# Virgil

**Reddit MCP Connector**

*"Through me the way to the suffering city. Through me the way among the lost people."*
*— But with proper rate limiting and flair validation.*

---

Virgil is an [MCP](https://modelcontextprotocol.io) server that exposes Reddit operations as tools. It handles OAuth 2.0 with refresh tokens, subreddit rule discovery, post pre-validation, anti-spam pacing, and comment tree navigation so consuming applications don't have to.

Virgil is a power tool for a human author — not an autonomous agent. Content is drafted, reviewed, and approved by the user before submission. Nothing posts without explicit human action.

## Design Philosophy

Reddit is not one platform. It's thousands of communities, each with its own culture, rules, tone, and unwritten expectations. Virgil's job is to know the terrain — which subreddits require flair, which silently remove posts from low-karma accounts, which ban AI-assisted content — and surface that context before the user commits to posting.

The name comes from Dante's guide through the circles of the Inferno: each level has its own rules, and Virgil knows how to navigate them without getting destroyed.

### Principles

- **Human in the loop.** Virgil prepares, validates, and submits. The human decides.
- **Subreddit-aware.** Every write operation is preceded by rule discovery. Virgil never posts blind.
- **Paced, not spammy.** Built-in guardrails enforce posting delays, content variation checks, and self-promotion ratio tracking.
- **Transparent failures.** Silent removals, shadowbans, and karma gates are surfaced, not hidden.

## Quick Start

### 1. Reddit App Setup

1. Go to [https://www.reddit.com/prefs/apps](https://www.reddit.com/prefs/apps)
2. Click **"create another app..."**
3. Select **"web app"** type
4. Set redirect URI to `http://localhost:7777/oauth/callback`
5. Note your **Client ID** (under the app name) and **Client Secret**

### 2. MCP Configuration

Add Virgil to your MCP client configuration:

```json
{
  "mcpServers": {
    "virgil": {
      "command": "npx",
      "args": ["@ticktockbent/virgil"],
      "env": {
        "VIRGIL_CLIENT_ID": "your_client_id",
        "VIRGIL_CLIENT_SECRET": "your_client_secret"
      }
    }
  }
}
```

### 3. First Run

On first connection, Virgil opens your browser for Reddit OAuth consent. Once authorized, the refresh token is encrypted and stored locally at `~/.virgil/tokens.json`. Subsequent runs authenticate automatically. Access tokens (1-hour lifetime) are kept in memory only and refreshed transparently.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `VIRGIL_CLIENT_ID` | Yes | Reddit OAuth 2.0 Client ID |
| `VIRGIL_CLIENT_SECRET` | Yes | Reddit OAuth 2.0 Client Secret |
| `VIRGIL_REDIRECT_URI` | No | OAuth callback URI (default: `http://localhost:7777/oauth/callback`) |
| `VIRGIL_MIN_POST_DELAY` | No | Minimum seconds between posts to different subreddits (default: `900`) |
| `VIRGIL_PROMO_RATIO_WARN` | No | Self-promotion ratio threshold for warnings (default: `0.1`) |

## Tools

### Authentication

| Tool | Description |
|------|-------------|
| `virgil_auth_status` | Check authentication state, username, karma, account age, and token expiry |
| `virgil_auth_logout` | Revoke tokens and clear stored credentials |

### Subreddit Discovery

| Tool | Description |
|------|-------------|
| `virgil_subreddit_info` | Get subreddit metadata: subscribers, type, submission rules, posting restrictions |
| `virgil_subreddit_rules` | Get community rules, post requirements, flair requirements, domain restrictions |
| `virgil_subreddit_flairs` | List available post flairs with template IDs and editability |
| `virgil_my_subreddits` | List the authenticated user's subscribed subreddits |
| `virgil_search_subreddits` | Search for subreddits by query |

### Reading

| Tool | Description |
|------|-------------|
| `virgil_get_posts` | Get posts from a subreddit (hot, new, top, rising, controversial) with time filters |
| `virgil_get_post` | Get a single post with full details |
| `virgil_get_comments` | Get comment tree for a post, with configurable depth and "more comments" expansion |
| `virgil_get_user_posts` | Get a user's recent posts (for self-promotion ratio calculation) |
| `virgil_search` | Search posts across Reddit or within a subreddit |

### Writing

| Tool | Description |
|------|-------------|
| `virgil_submit_post` | Submit a post (self, link, image, video, gallery, crosspost) with pre-validation |
| `virgil_submit_comment` | Reply to a post or comment |
| `virgil_edit` | Edit a self-post body or comment |
| `virgil_delete` | Delete a post or comment |
| `virgil_vote` | Upvote, downvote, or unvote on a post or comment |

### Safety & Monitoring

| Tool | Description |
|------|-------------|
| `virgil_check_visibility` | Check if a post/comment is visible (detects silent removals) |
| `virgil_posting_status` | Show current pacing state: last post times, cooldown remaining, promo ratio |
| `virgil_pre_validate` | Dry-run a submission against subreddit rules without posting |

## Architecture

```
src/
├── index.ts                 # MCP server entry point (stdio transport)
├── types.ts                 # TypeScript interfaces and Reddit API types
├── auth/
│   ├── oauth.ts             # OAuth 2.0 authorization code flow, token refresh
│   └── storage.ts           # Encrypted token persistence (~/.virgil/)
├── client/
│   ├── reddit.ts            # Reddit API wrapper (all endpoint calls)
│   ├── rate-limiter.ts      # Adaptive rate limiter using X-Ratelimit-* headers
│   └── user-agent.ts        # User-Agent string builder
├── safety/
│   ├── pacer.ts             # Post timing enforcement, cooldown tracking
│   ├── validator.ts         # Pre-submission rule checking
│   ├── promo-tracker.ts     # Self-promotion ratio monitoring
│   └── visibility.ts        # Post-submission visibility checker
├── tools/
│   ├── auth.ts              # Auth status and logout tools
│   ├── subreddits.ts        # Subreddit discovery and rule tools
│   ├── reading.ts           # Post/comment/search read tools
│   ├── writing.ts           # Submit, edit, delete, vote tools
│   └── safety.ts            # Visibility check, pacing status, pre-validate tools
└── utils/
    ├── markdown.ts          # Reddit markdown helpers
    ├── fullnames.ts         # Thing type prefix utilities (t1_, t2_, t3_, etc.)
    └── listings.ts          # Cursor-based pagination helpers
```

### Key Design Decisions

- **No caching.** Each tool call hits the Reddit API directly. Reddit's content changes rapidly; stale data causes bad decisions.
- **Single account.** One Reddit account per server instance. Run multiple instances for multiple accounts.
- **Pre-validation by default.** Every write tool calls the validator before submission. This can be bypassed with `skip_validation: true` but defaults to safe.
- **Adaptive rate limiting.** The rate limiter reads `X-Ratelimit-Remaining` and `X-Ratelimit-Reset` from every response and adjusts request pacing dynamically, rather than using a fixed timer.
- **Pacing is separate from rate limiting.** API rate limits (100 QPM) govern how fast you can make requests. Posting pace (minimum delay between submissions) governs how fast you should post to avoid spam detection. These are independent systems.
- **Encrypted storage.** Tokens at rest are AES-256-CBC encrypted using a machine-specific derived key, matching the pattern established in Moist.

## Pre-Validation Pipeline

Before any write operation, `virgil_submit_post` runs through a validation pipeline:

```
User submits draft
        │
        ▼
┌─────────────────┐
│  Subreddit Info  │ ── Is subreddit restricted/private? Does user have access?
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│ Post Requirements│ ── Body length limits? Domain whitelist/blacklist?
└────────┬────────┘    Title constraints? Submission type (self/link/any)?
         │
         ▼
┌─────────────────┐
│  Flair Check     │ ── Is flair required? If so, is a valid flair_template_id provided?
└────────┬────────┘
         │
         ▼
┌─────────────────┐
│  Pacing Check    │ ── Has enough time elapsed since the last post?
└────────┬────────┘    Is the user within Reddit's content-level rate limit?
         │
         ▼
┌─────────────────┐
│  Content Check   │ ── Is this substantially similar to a recent post?
└────────┬────────┘    Would this exceed the self-promotion ratio?
         │
         ▼
┌─────────────────┐
│ Community Rules  │ ── Flag any rules that mention AI content restrictions.
└────────┬────────┘    Surface rules the user should be aware of.
         │
         ▼
    Validation result: PASS / WARN (with reasons) / FAIL (with reasons)
```

The `virgil_pre_validate` tool runs this pipeline without actually posting, returning the full validation report. Write tools run it automatically and return warnings alongside success or block on failures.

## Pacing Engine

The pacer enforces behavioral rate limits independent of the API rate limiter:

**Post-to-post delay:** Minimum 15 minutes (configurable via `VIRGIL_MIN_POST_DELAY`) between submissions to different subreddits. This is deliberately conservative — Reddit's spam filters trigger on rapid multi-subreddit posting even when API rate limits aren't exceeded.

**RATELIMIT error handling:** When Reddit returns a `RATELIMIT` error (the "you're doing that too much" message), the response includes a `ratelimit` field with the exact number of seconds to wait. The pacer stores this and blocks subsequent post attempts until the cooldown expires. It surfaces the remaining wait time to the user rather than silently retrying.

**Self-promotion ratio:** The pacer tracks the ratio of posts linking to a single domain versus total posts. Reddit's informal guideline is the "10% rule" — no more than ~10% of your submissions should be self-promotional. When the ratio exceeds the configured threshold, the pacer issues a warning (not a block, since the user may have legitimate reasons).

**Content similarity detection:** Before submitting, the pacer compares the draft title and body against the user's recent submissions. If a title is >80% similar (by normalized edit distance) to a post made within the last 24 hours, it warns about potential duplicate detection.

**State persistence:** Pacing state (last post timestamps, domain frequency counts) is stored in `~/.virgil/pacer.json` and survives server restarts. This prevents the pacer from "forgetting" recent activity after a reconnection.

## Post-Submission Visibility Check

Reddit's most frustrating behavior for legitimate users is the silent removal — a post appears in the author's profile but is invisible to everyone else. This happens when:

- AutoModerator removes it (karma/age gates, keyword filters, domain blocks)
- Reddit's site-wide spam filter catches it
- The subreddit requires moderator approval for all posts

`virgil_check_visibility` makes an unauthenticated request to the post's URL. If the post returns a 404 or doesn't appear in the subreddit listing, it's been silently removed. The tool reports this with possible causes and suggested actions (e.g., "Your post may have been caught by AutoModerator. Consider messaging the moderators via modmail.").

This check is also available as an option on `virgil_submit_post` — pass `check_visibility: true` to automatically verify after submission (with a brief delay to allow Reddit's systems to process).

## OAuth Flow

### App Registration

Virgil registers as a **"web app"** type at Reddit. While it runs locally, the "web app" type is required to receive a `client_secret` and support the Authorization Code flow with refresh tokens. The "installed app" type doesn't receive a secret and historically had limitations on refresh token grants.

### Authorization Code Grant

```
1. Virgil starts a temporary HTTP server on localhost:7777
2. Opens browser to:
   https://www.reddit.com/api/v1/authorize
     ?client_id=CLIENT_ID
     &response_type=code
     &state=RANDOM_STATE
     &redirect_uri=http://localhost:7777/oauth/callback
     &duration=permanent
     &scope=identity read submit edit vote flair mysubreddits save subscribe
3. User approves on Reddit
4. Reddit redirects to localhost with ?code=CODE&state=STATE
5. Virgil exchanges code for tokens:
   POST https://www.reddit.com/api/v1/access_token
     grant_type=authorization_code
     &code=CODE
     &redirect_uri=http://localhost:7777/oauth/callback
   (with HTTP Basic Auth: base64(client_id:client_secret))
6. Receives: { access_token, token_type, expires_in: 3600, refresh_token, scope }
7. Stores refresh_token encrypted to disk
8. Keeps access_token in memory only
9. Shuts down temporary HTTP server
```

### Token Refresh

Access tokens expire after exactly 1 hour. Virgil refreshes proactively when the token has <5 minutes remaining:

```
POST https://www.reddit.com/api/v1/access_token
  grant_type=refresh_token
  &refresh_token=STORED_REFRESH_TOKEN
(with HTTP Basic Auth)
```

Refresh tokens have a rolling 1-year expiration — they expire 1 year after last use, so regular usage keeps them alive indefinitely.

### Required OAuth Scopes

| Scope | Purpose |
|-------|---------|
| `identity` | Read the authenticated user's username, karma, account age |
| `read` | Browse posts, comments, subreddit info |
| `submit` | Create posts and comments |
| `edit` | Edit and delete own posts and comments |
| `vote` | Upvote, downvote, unvote |
| `flair` | Read and set post flairs |
| `mysubreddits` | List subscribed subreddits |
| `save` | Save/unsave posts and comments |
| `subscribe` | Subscribe/unsubscribe from subreddits |

## Reddit API Specifics

### Base URL

All authenticated requests go to `https://oauth.reddit.com`. Token requests go to `https://www.reddit.com/api/v1/access_token`.

### User-Agent

Reddit mandates a descriptive User-Agent. Non-descriptive or default User-Agents result in aggressive rate limiting or bans.

Format: `<platform>:<app_id>:<version> (by /u/<username>)`

Example: `desktop:com.ticktockbent.virgil:v0.1.0 (by /u/TickTockBent)`

### API Rate Limits

| Tier | Limit | Notes |
|------|-------|-------|
| OAuth authenticated | 100 requests / minute | Averaged over 10-minute window (burst up to 1,000/10min) |
| Unauthenticated | ~10 requests / minute | Effectively unusable for tooling |

Response headers for adaptive throttling:
- `X-Ratelimit-Used` — requests consumed in current window
- `X-Ratelimit-Remaining` — requests remaining in current window
- `X-Ratelimit-Reset` — seconds until the window resets

### Content-Level Rate Limits

Independent of API rate limits, Reddit restricts how often an account can post:

- New/low-karma accounts: ~1 post per 10-15 minutes
- Established accounts: limits relax significantly
- Returns `RATELIMIT` error with exact wait time in seconds
- Factors: account age, overall karma, subreddit karma, verified email, removal history
- Cooldowns typically disappear around 50-100+ total karma

### Pagination

Reddit uses cursor-based "Listings" with:
- `after` — fullname of the last item (e.g., `t3_abc123`)
- `before` — fullname of the first item
- `limit` — items per page (max 100)
- `count` — hint for the total items already seen

Hard ceiling: ~1,000 items per listing traversal.

### Thing Type Prefixes

| Prefix | Type |
|--------|------|
| `t1_` | Comment |
| `t2_` | Account |
| `t3_` | Link/Post |
| `t4_` | Message |
| `t5_` | Subreddit |

## Error Handling

All tools return consistent error shapes:

```json
{
  "error": "rate_limited",
  "message": "Reddit requires a 7-minute cooldown before your next post.",
  "details": {
    "retry_after_seconds": 420,
    "reason": "RATELIMIT"
  }
}
```

| Error Code | Meaning |
|------------|---------|
| `not_found` | Post, comment, or subreddit doesn't exist |
| `rate_limited` | API rate limit exceeded (includes `retryAfter`) |
| `post_rate_limited` | Content-level cooldown active (includes exact wait time) |
| `auth_failed` | Token expired, revoked, or invalid |
| `invalid_request` | Bad parameters or missing required fields |
| `validation_failed` | Pre-validation caught a rule violation (includes details) |
| `pacing_blocked` | Pacer blocking submission (too soon after last post) |
| `silently_removed` | Post submitted but detected as not visible |
| `subreddit_restricted` | User cannot post in this subreddit |
| `flair_required` | Subreddit requires flair but none was provided |
| `api_error` | Reddit API error (raw details included) |

## Media Upload

Image and video posts require a three-step upload process:

1. **Request upload lease:** `POST /api/media/asset.json` with the file's MIME type and filename. Reddit returns an S3 upload URL and fields.
2. **Upload to S3:** Multipart form POST to the provided S3 URL with the required fields and the file data.
3. **Submit post:** Use the returned S3 URL as the `url` parameter in `POST /api/submit`.

Gallery posts support up to 20 images. Each image goes through steps 1-2, then all are submitted together with `kind: gallery` and an `items` array of `{ media_id, caption, outbound_url }`.

Virgil abstracts this into a single `virgil_submit_post` call with `kind: "image"`, `kind: "video"`, or `kind: "gallery"` — the multi-step upload happens internally.

## Policy Compliance

### Why Virgil is not a bot

Reddit's Responsible Builder Policy requires bots to disclose their bot status. Virgil is not a bot — it is a tool operated by a human user who:

- Drafts or refines content (optionally with AI assistance)
- Reviews the content and subreddit context
- Explicitly approves each submission
- Posts under their own authenticated Reddit account

This is the same category as scheduling tools (Postpone, Later for Reddit, Social Rise) that post on behalf of users without requiring bot disclosure. The human remains the author; Virgil is the delivery mechanism.

### Content authenticity

Reddit's Content Policy requires "authentic content" posted in communities where the user has "a personal interest." AI-assisted drafting that reflects genuine human interest, reviewed and approved by the human, plausibly meets this standard. Virgil's pre-validation surfaces community rules about AI content so the user can make informed decisions.

### What Virgil will NOT do

- Post without human approval
- Automatically generate and submit content on a schedule
- Vote manipulate or coordinate activity across accounts
- Evade bans or circumvent subreddit restrictions
- Scrape content for dataset creation
- Operate as a commercial service without Reddit API approval

## Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Watch mode
npm run dev

# Run tests
npm test

# Run integration tests (requires Reddit API credentials)
npm run test:integration
```

## License

MIT

## References

- [Reddit API Documentation](https://www.reddit.com/dev/api/)
- [Reddit Data API Wiki](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki)
- [Reddit Responsible Builder Policy](https://support.reddithelp.com/hc/en-us/articles/42728983564564-Responsible-Builder-Policy)
- [Reddit Content Policy](https://www.redditinc.com/policies/content-policy)
- [MCP Specification](https://modelcontextprotocol.io)
- [The Divine Comedy](https://en.wikipedia.org/wiki/Divine_Comedy) — The source of the name
