import { loadTokens } from "../auth/storage.js";

const VERSION = "1.0.0";

export function getUserAgent(): string {
  const tokens = loadTokens();
  const username = tokens?.username || "unknown";
  return `desktop:com.ticktockbent.virgil:v${VERSION} (by /u/${username})`;
}
