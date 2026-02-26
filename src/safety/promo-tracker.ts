import { loadPacerState } from "./pacer.js";

const DEFAULT_PROMO_RATIO_WARN = 0.1;

function getPromoRatioThreshold(): number {
  return parseFloat(process.env.VIRGIL_PROMO_RATIO_WARN || String(DEFAULT_PROMO_RATIO_WARN));
}

export function checkSelfPromotion(domain?: string): {
  status: "pass" | "warn";
  ratio?: number;
  message?: string;
} {
  if (!domain) {
    return { status: "pass" };
  }

  const state = loadPacerState();
  const threshold = getPromoRatioThreshold();

  if (state.totalPostCount === 0) {
    return { status: "pass" };
  }

  const domainCount = state.domainPostCounts[domain] || 0;
  // Include the current pending post in the ratio
  const ratio = (domainCount + 1) / (state.totalPostCount + 1);

  if (ratio > threshold) {
    return {
      status: "warn",
      ratio,
      message: `Self-promotion warning: ${Math.round(ratio * 100)}% of your posts link to "${domain}" (threshold: ${Math.round(threshold * 100)}%). Reddit's informal guideline is that no more than ~10% of submissions should be self-promotional.`,
    };
  }

  return { status: "pass", ratio };
}

export function getPromoStatus(): Record<string, { count: number; ratio: number }> {
  const state = loadPacerState();
  const result: Record<string, { count: number; ratio: number }> = {};

  if (state.totalPostCount === 0) return result;

  for (const [domain, count] of Object.entries(state.domainPostCounts)) {
    result[domain] = {
      count,
      ratio: count / state.totalPostCount,
    };
  }

  return result;
}
