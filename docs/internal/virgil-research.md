# Building Virgil: a Reddit MCP connector technical blueprint

Reddit's API remains fully functional for human-in-the-loop tools like Virgil, with a free tier supporting **100 queries per minute**, OAuth 2.0 refresh tokens that last indefinitely with regular use, and no platform-wide ban on AI-assisted content drafting. The biggest risks aren't technical — they're behavioral: Reddit's anti-spam systems aggressively flag rapid cross-posting, identical content, and bot-like patterns, making careful pacing and content variation essential. Several community-built Reddit MCP servers already exist, but none combine full read/write support, proper OAuth flows, safe-posting guardrails, and subreddit rule discovery into a production-ready package. That gap is exactly where Virgil fits.

---

## Reddit API: what you can do and what it costs

All authenticated API requests route through `https://oauth.reddit.com`. The official documentation lives at `https://www.reddit.com/dev/api/`, and the current Data API Wiki at `https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki`.

**Core write endpoints** (all POST, all require OAuth):

| Endpoint | Purpose | OAuth Scope |
|----------|---------|-------------|
| `/api/submit` | Create a post (self, link, image, video, gallery, crosspost) | `submit` |
| `/api/comment` | Reply to a post or comment (pass parent fullname like `t3_xxx`) | `submit` |
| `/api/editusertext` | Edit self-post body or comment text | `edit` |
| `/api/del` | Delete a post or comment | `edit` |
| `/api/vote` | Vote (dir: 1 upvote, 0 unvote, -1 downvote) | `vote` |
| `/api/save` / `/api/unsave` | Save/unsave content | `save` |
| `/api/subscribe` | Subscribe or unsubscribe from a subreddit | `subscribe` |
| `/api/compose` | Send a private message | `privatemessages` |

**Core read endpoints** include `/r/{subreddit}/hot`, `/new`, `/top`, `/rising`, `/controversial` for listings; `/r/{subreddit}/comments/{article}` for comment trees; `/search`, `/r/{subreddit}/search`, `/subreddits/search`, `/users/search` for searching; and `/api/v1/me` for the authenticated user's identity. Search supports parameters for `q` (query), `sort` (relevance, hot, top, new, comments), `t` (time filter), `restrict_sr`, and `type`.

**Rate limits** have a documented discrepancy. The archived Reddit wiki reports **60 requests per minute** per OAuth client ID, which matches the `X-Ratelimit-*` response headers. The 2023 Data API Terms state the free tier threshold is **100 QPM averaged over a 10-minute window** (allowing bursts up to 1,000 requests in 10 minutes). Without OAuth, the limit drops to roughly **10 requests per minute** or outright blocking. Every response includes `X-Ratelimit-Used`, `X-Ratelimit-Remaining`, and `X-Ratelimit-Reset` headers for adaptive throttling.

**Pricing** settled after the contentious 2023 changes that killed Apollo, RIF, and other third-party clients. The current structure: **free** for non-commercial apps under 100 QPM with OAuth; **$0.24 per 1,000 API calls** for commercial or high-volume use; enterprise pricing by negotiation. Mod bots and accessibility apps retain free access. Commercial use requires explicit Reddit approval — any tool operating "on behalf of a business or as part of a monetized product or service" must get permission first.

**Pagination** uses cursor-based "Listings" with `after` (fullname of last item), `before`, `limit` (max **100** per request), and `count` parameters. The hard ceiling is roughly **1,000 items** per listing traversal regardless of total available content. Thing-type prefixes: `t1_` (comment), `t2_` (account), `t3_` (link/post), `t4_` (message), `t5_` (subreddit).

**Required headers**: Reddit mandates a descriptive User-Agent in the format `<platform>:<app_id>:<version> (by /u/<username>)` — for example, `desktop:com.virgil.mcp:v0.1.0 (by /u/yourname)`. Default or spoofed User-Agents result in aggressive rate limiting or bans. OAuth requests require `Authorization: bearer <TOKEN>`, and token requests use HTTP Basic Auth with `base64(client_id:client_secret)`.

---

## What Reddit's policies actually say about AI-assisted posting

The policy landscape is layered across the Content Policy, Responsible Builder Policy, Spam Policy, and Developer Terms. The critical finding for Virgil: **Reddit has no platform-wide prohibition on AI-drafted content that a human reviews and posts.** The policies target automated spam, not human-in-the-loop assistance.

**Content Policy Rule 2** requires users to "post authentic content into communities where you have a personal interest" and prohibits "content manipulation (including spamming, vote manipulation, ban evasion)." The "authentic content" standard is the key bar — AI-drafted content that reflects genuine human interest and gets human approval before posting plausibly meets this standard, though it's subjectively enforced.

**The Responsible Builder Policy** (`https://support.reddithelp.com/hc/en-us/articles/42728983564564`) governs bots and API tools explicitly. Three foundational rules: approval is required before accessing Reddit data through the API; transparency is mandatory ("you must not misrepresent or mask how or why you are accessing Reddit data"); and rate limits must be respected. For bots specifically, the policy states bots "must clearly disclose to users that they are engaging with a bot" and "must not engage in spamming activity through automated posts, comments, or direct messages, including posting identical or substantially similar content across subreddits."

**The bot/tool distinction matters enormously for Virgil.** A fully automated bot account that posts without human intervention must identify itself as a bot. A tool where a human user drafts content (with AI assistance), reviews it, approves it, and posts it under their own account operates as the human user's tool — analogous to a scheduling app or text editor. Reddit's ecosystem already supports scheduling tools (Postpone, Social Rise) that post on behalf of users without requiring bot disclosure. Virgil's human-in-the-loop architecture places it in this category, not the bot category.

**The Spam Policy** (`https://support.reddithelp.com/hc/en-us/articles/360043504051-Spam`) explicitly mentions "using tools (e.g., bots, generative AI tools) that may break Reddit or facilitate the proliferation of spam" as prohibited. The operative phrase is "facilitate the proliferation of spam" — a tool that helps a human thoughtfully post relevant content is not facilitating spam. However, the mention of "generative AI tools" means Reddit is aware of and monitoring this space.

**Subreddit-level AI rules** are growing. Research from Cornell Tech (2025) found that only ~1.2% of subreddits had explicit AI rules as of November 2024, but **17% of the top 1% largest subreddits** had them. Art, celebrity, and writing communities are most likely to ban AI content. Virgil should check subreddit rules before posting and flag communities with known AI restrictions.

**Cross-posting rules**: Reddit's official guidance states content should "only be crossposted to communities where it is relevant." The spam policy flags "repeatedly posting the same or similar comments in a thread, community or across communities." In practice, cross-posting to 2-3 well-targeted subreddits with varied titles is acceptable; blasting identical content to 10+ subreddits triggers spam filters.

---

## Existing MCP servers and the gap Virgil fills

The MCP ecosystem for Reddit is fragmented — over 13 community-built servers exist, but none deliver a complete solution. Here's what matters:

**jordanburke/reddit-mcp-server** is the most feature-complete option today (TypeScript, npm `reddit-mcp-server` v1.2.1). It supports read and write operations, three-tier authentication (anonymous/OAuth/full credentials), a built-in "Safe Mode" with configurable write delays and duplicate detection, Docker support, and HTTP/stdio transports. It's the closest thing to what Virgil needs but lacks subreddit rule discovery, proper OAuth flow handling (requires pre-configured credentials), and human-approval workflows.

**Read-only servers** dominate: Hawstein/mcp-server-reddit (Python, uses redditwarp), Dialog/reddit-research-mcp (semantic search across 20,000+ subreddits), adhikasp/mcp-reddit, and several others provide browsing and searching but cannot post. A few others (Arindam200/reddit-mcp, alexandros-lekkas/reddit-mcp-server, sumitroyyy/Reddit_mcp_server) support basic write operations but lack safety features.

**PRAW** (Python Reddit API Wrapper, v7.8.1, ~78K weekly downloads) remains the gold standard library — mature, well-maintained, comprehensive coverage of the full Reddit API. Its async variant **asyncpraw** is also actively maintained. **redditwarp** offers a more modern, type-safe Python alternative. On the JavaScript side, **snoowrap was archived in March 2024** — there is no actively maintained, full-featured TypeScript Reddit API library. This is a critical gap if Virgil is built in TypeScript; it would need to call Reddit's API directly.

**Composio** (`https://composio.dev/tools/reddit/all`) offers the most complete agentic Reddit integration with 20+ actions and triggers across LangChain, OpenAI, and CrewAI frameworks, but it's a commercial hosted platform, not a self-hosted MCP server.

**The gap Virgil fills**: No existing MCP server combines (1) full read/write API support, (2) proper OAuth flow with browser-based authorization, (3) subreddit rule discovery and flair management, (4) human-in-the-loop approval workflow, (5) anti-spam pacing and content variation safeguards, and (6) secure token storage via OS keychain. That's the product.

---

## Technical challenges that will shape Virgil's architecture

**Hidden karma and account-age thresholds** are the most frustrating challenge. Subreddits use AutoModerator to silently remove posts from accounts below karma or age thresholds, but **these thresholds are not exposed through any API endpoint**. AutoMod configs live in a wiki page (`config/automoderator`) readable only by moderators. Posts that fail these checks are removed with no error returned — the poster sees the post in their profile, but it's invisible to everyone else. Virgil must warn users about this and ideally check post visibility from an unauthenticated session after posting.

**Subreddit rules that ARE discoverable** via API:

- `GET /api/v1/{subreddit}/post_requirements` — returns body restrictions, domain blacklists/whitelists, flair requirements, title constraints
- `GET /r/{subreddit}/about` — returns `submission_type` (any/link/self), `allow_images`, `allow_videos`, `allow_galleries`, `is_flair_required`, `is_crosspostable_subreddit`
- `GET /r/{subreddit}/api/link_flair_v2` — returns available flair templates with `flair_template_id`, `flair_text`, and editability
- `GET /r/{subreddit}/about/rules` — returns human-readable community rules

Virgil should call all four before any post attempt to pre-validate submissions.

**Content-level rate limiting** operates independently of API rate limits. Reddit's "you're doing that too much" restriction limits new or low-karma accounts to roughly **1 post per 10-15 minutes**. The API returns a `RATELIMIT` error with the exact delay. Factors: account age, overall karma, subreddit-specific karma, verified email status, and post removal history. These cooldowns typically disappear around **50-100+ karma**. Virgil should parse RATELIMIT responses and implement exponential backoff.

**Shadowban triggers** that Virgil must actively prevent:

- Cross-posting identical content to multiple subreddits in rapid succession
- Posting/commenting at rates exceeding normal human behavior
- More than ~10% of submissions linking to the same domain (self-promotion threshold)
- Using URL shorteners (bit.ly and similar)
- Creating posts immediately after account creation without organic activity

Virgil's safeguards should include minimum delays of **10-15 minutes between posts** to different subreddits, automatic content variation warnings when titles or bodies are too similar, and a self-promotion ratio tracker.

**Media uploading** requires a three-step process: (1) request an upload lease via `POST /api/media/asset.json` which returns an S3 upload URL, (2) upload the file directly to Amazon S3 via multipart form data, (3) submit the post with the S3 URL. Gallery posts support up to **20 images**. Reddit does not support mixing images and text body in a single post through the API.

**Reddit Markdown** uses a custom dialect. For maximum compatibility across old and new Reddit, use two-space line breaks, 4-space code indentation, standard `[text](url)` links, and avoid grouped superscript `^(text)`. Reddit-specific syntax includes `>!spoiler text!<` for spoilers, `u/username` and `r/subreddit` auto-linking, and `~~strikethrough~~`.

**Comment tree navigation** returns two Listings from `/r/{subreddit}/comments/{article}` — the post and its comments. Truncated trees include `kind: "more"` objects. Fetching additional comments requires `GET /api/morechildren` with the comment IDs, which returns a flat array (not nested) — the client must reconstruct the tree using `parent_id` fields. PRAW's `submission.comments.replace_more(limit=None)` automates this but costs one API call per "more" object.

---

## OAuth architecture for a desktop MCP tool

**The recommended flow for Virgil** is the Authorization Code Grant with `duration=permanent`, registered as either a "web app" or "installed app" at `https://www.reddit.com/prefs/apps`.

**Web app vs. installed app tradeoff**: A "web app" type receives a `client_secret` and supports the full Authorization Code flow with refresh tokens. An "installed app" doesn't get a secret (can't be kept secure on user devices) and historically was limited to the implicit flow (no refresh tokens). However, installed apps can use the Authorization Code flow with an empty client_secret. For a personal/small-audience desktop tool, **"script" type with password grant** is simplest but requires storing the user's Reddit password and only works for the developer's own account. For multi-user support, **"web app" type** is recommended despite the slight mismatch — the MCP server runs locally and can keep the secret secure.

**Token lifecycle details**:

- Access tokens expire after exactly **3,600 seconds** (1 hour)
- Refresh tokens expire **1 year after last use** (rolling expiration) — effectively permanent with regular use
- Request `duration=permanent` in the authorization URL to receive a refresh token
- Refreshing: `POST /api/v1/access_token` with `grant_type=refresh_token&refresh_token=TOKEN`
- The same refresh token is reused across refreshes (no rotation)
- Revoking a refresh token via `POST /api/v1/revoke_token` also invalidates all related access tokens

**The minimum scopes Virgil needs**: `identity` (user info), `read` (browse posts/comments), `submit` (create posts and comments), `edit` (edit/delete posts and comments), `vote` (upvote/downvote), `flair` (manage post flairs), `mysubreddits` (list subscribed subreddits), `save` (save posts), and `subscribe` (join subreddits). The full scope list is available at `https://www.reddit.com/api/v1/scopes`.

**First-run authorization flow for Virgil**:

1. Start a temporary local HTTP server on `http://localhost:<port>` to catch the OAuth redirect
2. Open the user's browser to `https://www.reddit.com/api/v1/authorize?client_id=ID&response_type=code&state=RANDOM&redirect_uri=http://localhost:PORT/callback&duration=permanent&scope=identity read submit edit vote flair mysubreddits save subscribe`
3. User approves on Reddit → browser redirects to localhost with `?code=CODE&state=STATE`
4. Exchange code for tokens: POST to `/api/v1/access_token` with `grant_type=authorization_code`
5. Store the **refresh token** in the OS keychain; store the **client secret** in the OS keychain; keep the access token **in memory only**

**Secure storage**: Use OS-native keychains — macOS Keychain, Windows Credential Manager, Linux Secret Service (libsecret). For Node.js, the `keytar` library provides cross-platform access. For Python, the `keyring` library serves the same purpose. Store as service/account/password tuples: `("virgil-mcp", "refresh_token", "<token>")` and `("virgil-mcp", "client_secret", "<secret>")`. The GitHub CLI uses this same pattern — keychain when available, plaintext fallback with a warning on headless Linux.

**MCP transport considerations**: The MCP specification states that STDIO transport implementations "SHOULD retrieve credentials from the environment" rather than implementing OAuth flows directly. For Virgil's STDIO mode, the client_id can live in environment variables or MCP config, while secrets and tokens should be pulled from the OS keychain at startup. If Virgil ever supports HTTP transport, the MCP spec recommends full OAuth 2.1 with mandatory PKCE.

---

## Concrete recommendations for Virgil's design

Virgil's architecture should enforce **three layers of safety** to stay within Reddit's rules and avoid triggering anti-spam systems. First, a **pre-submission validator** that checks subreddit rules (`post_requirements`, `link_flair_v2`, `about`), verifies the user's account meets likely karma/age thresholds (with honest "we can't guarantee this will work" messaging), and flags subreddits with known AI content restrictions. Second, a **pacing engine** that enforces minimum 10-15 minute delays between posts to different subreddits, tracks the user's self-promotion ratio, detects overly similar content across submissions, and implements exponential backoff on RATELIMIT errors. Third, a **post-submission monitor** that checks post visibility from an unauthenticated context to detect silent removals.

The human-in-the-loop flow should be explicit: the AI drafts or refines content, presents it to the user with subreddit context and rules, the user edits and approves, and only then does Virgil submit via the API under the user's authenticated account. This architecture aligns with Reddit's "authentic content" standard and avoids triggering bot disclosure requirements. Virgil is a power tool for a human author — not an autonomous agent.