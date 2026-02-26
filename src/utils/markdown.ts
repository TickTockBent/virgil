/**
 * Escape special Reddit markdown characters in text.
 */
export function escapeMarkdown(text: string): string {
  return text.replace(/([\\*_~^`\[\]()#>|])/g, "\\$1");
}

/**
 * Format text as a Reddit spoiler: >!text!<
 */
export function spoiler(text: string): string {
  return `>!${text}!<`;
}

/**
 * Create a Reddit user link: u/username
 */
export function userLink(username: string): string {
  const cleanUsername = username.replace(/^\/?u\//, "");
  return `/u/${cleanUsername}`;
}

/**
 * Create a Reddit subreddit link: r/subreddit
 */
export function subredditLink(subreddit: string): string {
  const cleanSubreddit = subreddit.replace(/^\/?r\//, "");
  return `/r/${cleanSubreddit}`;
}

/**
 * Create a markdown link.
 */
export function link(text: string, url: string): string {
  return `[${text}](${url})`;
}

/**
 * Format a block quote.
 */
export function blockquote(text: string): string {
  return text
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}
