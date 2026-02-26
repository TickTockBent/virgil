import type { ThingType } from "../types.js";

const TYPE_PREFIXES: Record<ThingType, string> = {
  comment: "t1_",
  account: "t2_",
  post: "t3_",
  message: "t4_",
  subreddit: "t5_",
};

const PREFIX_TO_TYPE: Record<string, ThingType> = {
  "t1_": "comment",
  "t2_": "account",
  "t3_": "post",
  "t4_": "message",
  "t5_": "subreddit",
};

export function toFullname(type: ThingType, id: string): string {
  const prefix = TYPE_PREFIXES[type];
  if (id.startsWith(prefix)) {
    return id;
  }
  return `${prefix}${id}`;
}

export function parseFullname(fullname: string): { type: ThingType; id: string } | null {
  const prefix = fullname.substring(0, 3);
  const thingType = PREFIX_TO_TYPE[prefix];
  if (!thingType) {
    return null;
  }
  return { type: thingType, id: fullname.substring(3) };
}

export function getPrefix(fullname: string): string {
  return fullname.substring(0, 3);
}

export function isComment(fullname: string): boolean {
  return fullname.startsWith("t1_");
}

export function isAccount(fullname: string): boolean {
  return fullname.startsWith("t2_");
}

export function isPost(fullname: string): boolean {
  return fullname.startsWith("t3_");
}

export function isMessage(fullname: string): boolean {
  return fullname.startsWith("t4_");
}

export function isSubreddit(fullname: string): boolean {
  return fullname.startsWith("t5_");
}
