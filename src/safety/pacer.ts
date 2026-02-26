import * as fs from "fs";
import * as path from "path";
import type { PacerState } from "../types.js";

const PACER_DIR = path.join(
  process.env.HOME || process.env.USERPROFILE || "~",
  ".virgil",
);
const PACER_PATH = path.join(PACER_DIR, "pacer.json");

const DEFAULT_MIN_POST_DELAY = 900; // 15 minutes in seconds
const TITLE_RETENTION_HOURS = 24;

let cachedState: PacerState | null = null;

function getMinPostDelay(): number {
  return parseInt(process.env.VIRGIL_MIN_POST_DELAY || String(DEFAULT_MIN_POST_DELAY), 10);
}

function getDefaultState(): PacerState {
  return {
    lastPostTimestamps: {},
    ratelimitCooldownUntil: null,
    domainPostCounts: {},
    totalPostCount: 0,
    recentTitles: [],
  };
}

export function loadPacerState(): PacerState {
  if (cachedState) return cachedState;

  try {
    if (fs.existsSync(PACER_PATH)) {
      const data = fs.readFileSync(PACER_PATH, "utf8");
      cachedState = JSON.parse(data) as PacerState;
      return cachedState;
    }
  } catch {
    console.error("[virgil] Failed to load pacer state, using defaults");
  }

  cachedState = getDefaultState();
  return cachedState;
}

function savePacerState(state: PacerState): void {
  try {
    if (!fs.existsSync(PACER_DIR)) {
      fs.mkdirSync(PACER_DIR, { recursive: true, mode: 0o700 });
    }
    const tempPath = `${PACER_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tempPath, JSON.stringify(state, null, 2));
    fs.renameSync(tempPath, PACER_PATH);
    cachedState = state;
  } catch (err) {
    console.error("[virgil] Failed to save pacer state:", err);
  }
}

export function checkPacing(subreddit: string): {
  allowed: boolean;
  waitSeconds?: number;
  reason?: string;
} {
  const state = loadPacerState();
  const now = Date.now();
  const minDelay = getMinPostDelay() * 1000;

  // Check ratelimit cooldown first
  if (state.ratelimitCooldownUntil && now < state.ratelimitCooldownUntil) {
    const waitSeconds = Math.ceil((state.ratelimitCooldownUntil - now) / 1000);
    return {
      allowed: false,
      waitSeconds,
      reason: `Reddit RATELIMIT cooldown active. Wait ${waitSeconds}s.`,
    };
  }

  // Check per-subreddit timing
  const lastPost = state.lastPostTimestamps[subreddit];
  if (lastPost) {
    const elapsed = now - lastPost;
    if (elapsed < minDelay) {
      const waitSeconds = Math.ceil((minDelay - elapsed) / 1000);
      return {
        allowed: false,
        waitSeconds,
        reason: `Last post to r/${subreddit} was ${Math.floor(elapsed / 1000)}s ago. Minimum delay is ${getMinPostDelay()}s.`,
      };
    }
  }

  // Check global last post (any subreddit)
  const allTimestamps = Object.values(state.lastPostTimestamps);
  if (allTimestamps.length > 0) {
    const mostRecent = Math.max(...allTimestamps);
    const elapsed = now - mostRecent;
    if (elapsed < minDelay) {
      const waitSeconds = Math.ceil((minDelay - elapsed) / 1000);
      return {
        allowed: false,
        waitSeconds,
        reason: `Last post (any subreddit) was ${Math.floor(elapsed / 1000)}s ago. Minimum delay is ${getMinPostDelay()}s.`,
      };
    }
  }

  return { allowed: true };
}

export function recordPost(subreddit: string, title: string, domain?: string): void {
  const state = loadPacerState();
  const now = Date.now();

  state.lastPostTimestamps[subreddit] = now;
  state.totalPostCount++;

  if (domain) {
    state.domainPostCounts[domain] = (state.domainPostCounts[domain] || 0) + 1;
  }

  // Add title for similarity tracking
  state.recentTitles.push({ title, timestamp: now, subreddit });

  // Prune old titles (>24h)
  const cutoff = now - TITLE_RETENTION_HOURS * 60 * 60 * 1000;
  state.recentTitles = state.recentTitles.filter((t) => t.timestamp > cutoff);

  savePacerState(state);
}

export function recordRatelimit(waitSeconds: number): void {
  const state = loadPacerState();
  state.ratelimitCooldownUntil = Date.now() + waitSeconds * 1000;
  savePacerState(state);
}

export function getPostingStatus(): {
  lastPostTimestamps: Record<string, string>;
  cooldownRemaining: number | null;
  totalPostCount: number;
  domainPostCounts: Record<string, number>;
  recentTitles: Array<{ title: string; subreddit: string; age: string }>;
} {
  const state = loadPacerState();
  const now = Date.now();

  const lastPostTimestamps: Record<string, string> = {};
  for (const [sub, ts] of Object.entries(state.lastPostTimestamps)) {
    const agoSeconds = Math.floor((now - ts) / 1000);
    lastPostTimestamps[sub] = `${agoSeconds}s ago (${new Date(ts).toISOString()})`;
  }

  let cooldownRemaining: number | null = null;
  if (state.ratelimitCooldownUntil && now < state.ratelimitCooldownUntil) {
    cooldownRemaining = Math.ceil((state.ratelimitCooldownUntil - now) / 1000);
  }

  const recentTitles = state.recentTitles.map((t) => ({
    title: t.title,
    subreddit: t.subreddit,
    age: `${Math.floor((now - t.timestamp) / 60000)} minutes ago`,
  }));

  return {
    lastPostTimestamps,
    cooldownRemaining,
    totalPostCount: state.totalPostCount,
    domainPostCounts: state.domainPostCounts,
    recentTitles,
  };
}

/**
 * Check for content similarity against recent titles.
 * Returns a warning message if a similar title was found, or null if clear.
 */
export function checkTitleSimilarity(title: string): string | null {
  const state = loadPacerState();
  const now = Date.now();
  const cutoff = now - TITLE_RETENTION_HOURS * 60 * 60 * 1000;

  const normalizedTitle = normalizeText(title);

  for (const recent of state.recentTitles) {
    if (recent.timestamp < cutoff) continue;

    const normalizedRecent = normalizeText(recent.title);
    const similarity = calculateSimilarity(normalizedTitle, normalizedRecent);

    if (similarity > 0.8) {
      const agoMinutes = Math.floor((now - recent.timestamp) / 60000);
      return `Title is ${Math.round(similarity * 100)}% similar to a post made ${agoMinutes} minutes ago in r/${recent.subreddit}: "${recent.title}"`;
    }
  }

  return null;
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Normalized Levenshtein distance similarity (0 = different, 1 = identical)
 */
function calculateSimilarity(textA: string, textB: string): number {
  if (textA === textB) return 1;
  if (textA.length === 0 || textB.length === 0) return 0;

  const maxLen = Math.max(textA.length, textB.length);
  const distance = levenshteinDistance(textA, textB);
  return 1 - distance / maxLen;
}

function levenshteinDistance(textA: string, textB: string): number {
  const lenA = textA.length;
  const lenB = textB.length;

  // Use single row optimization
  let previousRow = Array.from({ length: lenB + 1 }, (_, i) => i);

  for (let i = 1; i <= lenA; i++) {
    const currentRow = [i];
    for (let j = 1; j <= lenB; j++) {
      const cost = textA[i - 1] === textB[j - 1] ? 0 : 1;
      currentRow[j] = Math.min(
        currentRow[j - 1] + 1,       // insertion
        previousRow[j] + 1,          // deletion
        previousRow[j - 1] + cost,   // substitution
      );
    }
    previousRow = currentRow;
  }

  return previousRow[lenB];
}
