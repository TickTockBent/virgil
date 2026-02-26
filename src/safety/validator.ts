import {
  getSubredditAbout,
  getSubredditRules,
  getPostRequirements,
  getFlairs,
} from "../client/reddit.js";
import { checkPacing, checkTitleSimilarity } from "./pacer.js";
import { checkSelfPromotion } from "./promo-tracker.js";
import type { ValidationResult, ValidationCheck, ValidationStatus, SubmitPostParams } from "../types.js";

const AI_KEYWORDS = [
  "ai", "artificial intelligence", "chatgpt", "gpt", "llm",
  "machine learning", "generated", "bot", "automated",
  "claude", "copilot", "ai-generated", "ai-assisted",
];

export async function preValidate(params: SubmitPostParams): Promise<ValidationResult> {
  const checks: ValidationCheck[] = [];
  let overallStatus: ValidationStatus = "pass";

  function addCheck(check: ValidationCheck): void {
    checks.push(check);
    if (check.status === "fail") overallStatus = "fail";
    else if (check.status === "warn" && overallStatus !== "fail") overallStatus = "warn";
  }

  // 1. Subreddit status check
  try {
    const about = await getSubredditAbout(params.subreddit);

    if (about.subreddit_type === "private") {
      addCheck({
        name: "subreddit_access",
        status: "fail",
        message: `r/${params.subreddit} is private. You cannot post here.`,
      });
    } else if (about.subreddit_type === "restricted") {
      addCheck({
        name: "subreddit_access",
        status: "warn",
        message: `r/${params.subreddit} is restricted. Only approved users can post.`,
      });
    } else if (about.quarantine) {
      addCheck({
        name: "subreddit_access",
        status: "warn",
        message: `r/${params.subreddit} is quarantined.`,
      });
    } else {
      addCheck({
        name: "subreddit_access",
        status: "pass",
        message: `r/${params.subreddit} is ${about.subreddit_type} and accessible.`,
      });
    }

    // Check submission type compatibility
    if (about.submission_type === "self" && params.kind === "link") {
      addCheck({
        name: "submission_type",
        status: "fail",
        message: `r/${params.subreddit} only allows self/text posts, but you're submitting a link post.`,
      });
    } else if (about.submission_type === "link" && params.kind === "self") {
      addCheck({
        name: "submission_type",
        status: "fail",
        message: `r/${params.subreddit} only allows link posts, but you're submitting a self/text post.`,
      });
    } else {
      addCheck({
        name: "submission_type",
        status: "pass",
        message: `Post type "${params.kind}" is compatible with subreddit settings.`,
      });
    }

    // Check media compatibility
    if (params.kind === "image" && !about.allow_images) {
      addCheck({
        name: "media_allowed",
        status: "fail",
        message: `r/${params.subreddit} does not allow image posts.`,
      });
    } else if (params.kind === "video" && !about.allow_videos) {
      addCheck({
        name: "media_allowed",
        status: "fail",
        message: `r/${params.subreddit} does not allow video posts.`,
      });
    } else if (params.kind === "gallery" && !about.allow_galleries) {
      addCheck({
        name: "media_allowed",
        status: "fail",
        message: `r/${params.subreddit} does not allow gallery posts.`,
      });
    }
  } catch (err) {
    addCheck({
      name: "subreddit_access",
      status: "fail",
      message: `Could not fetch subreddit info: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // 2. Post requirements check
  try {
    const requirements = await getPostRequirements(params.subreddit);

    // Title checks
    if (requirements.title_text_min_length && params.title.length < requirements.title_text_min_length) {
      addCheck({
        name: "title_length",
        status: "fail",
        message: `Title is ${params.title.length} characters but minimum is ${requirements.title_text_min_length}.`,
      });
    } else if (requirements.title_text_max_length && params.title.length > requirements.title_text_max_length) {
      addCheck({
        name: "title_length",
        status: "fail",
        message: `Title is ${params.title.length} characters but maximum is ${requirements.title_text_max_length}.`,
      });
    } else {
      addCheck({
        name: "title_length",
        status: "pass",
        message: "Title length is within limits.",
      });
    }

    // Title blacklisted strings
    if (requirements.title_blacklisted_strings.length > 0) {
      const titleLower = params.title.toLowerCase();
      const blocked = requirements.title_blacklisted_strings.filter(
        (s) => titleLower.includes(s.toLowerCase()),
      );
      if (blocked.length > 0) {
        addCheck({
          name: "title_blacklist",
          status: "fail",
          message: `Title contains blacklisted string(s): ${blocked.join(", ")}`,
        });
      }
    }

    // Title required strings
    if (requirements.title_required_strings.length > 0) {
      const titleLower = params.title.toLowerCase();
      const missing = requirements.title_required_strings.filter(
        (s) => !titleLower.includes(s.toLowerCase()),
      );
      if (missing.length > 0) {
        addCheck({
          name: "title_required",
          status: "fail",
          message: `Title must contain: ${missing.join(", ")}`,
        });
      }
    }

    // Body checks (for self posts)
    if (params.kind === "self" && params.text) {
      if (requirements.body_text_min_length && params.text.length < requirements.body_text_min_length) {
        addCheck({
          name: "body_length",
          status: "fail",
          message: `Body is ${params.text.length} characters but minimum is ${requirements.body_text_min_length}.`,
        });
      } else if (requirements.body_text_max_length && params.text.length > requirements.body_text_max_length) {
        addCheck({
          name: "body_length",
          status: "fail",
          message: `Body is ${params.text.length} characters but maximum is ${requirements.body_text_max_length}.`,
        });
      }

      // Body blacklisted strings
      if (requirements.body_blacklisted_strings.length > 0) {
        const bodyLower = params.text.toLowerCase();
        const blocked = requirements.body_blacklisted_strings.filter(
          (s) => bodyLower.includes(s.toLowerCase()),
        );
        if (blocked.length > 0) {
          addCheck({
            name: "body_blacklist",
            status: "fail",
            message: `Body contains blacklisted string(s): ${blocked.join(", ")}`,
          });
        }
      }

      if (requirements.body_restriction_policy === "required" && !params.text.trim()) {
        addCheck({
          name: "body_required",
          status: "fail",
          message: "This subreddit requires a post body.",
        });
      }
    }

    // Domain checks (for link posts)
    if (params.kind === "link" && params.url) {
      try {
        const urlDomain = new URL(params.url).hostname;

        if (requirements.domain_blacklist.length > 0) {
          const blocked = requirements.domain_blacklist.some(
            (d) => urlDomain.includes(d.toLowerCase()),
          );
          if (blocked) {
            addCheck({
              name: "domain_blacklist",
              status: "fail",
              message: `Domain "${urlDomain}" is blacklisted in this subreddit.`,
            });
          }
        }

        if (requirements.domain_whitelist.length > 0) {
          const allowed = requirements.domain_whitelist.some(
            (d) => urlDomain.includes(d.toLowerCase()),
          );
          if (!allowed) {
            addCheck({
              name: "domain_whitelist",
              status: "fail",
              message: `Domain "${urlDomain}" is not in the subreddit's whitelist.`,
              details: { allowedDomains: requirements.domain_whitelist },
            });
          }
        }
      } catch {
        addCheck({
          name: "domain_check",
          status: "fail",
          message: `Invalid URL: ${params.url}`,
        });
      }
    }
  } catch {
    addCheck({
      name: "post_requirements",
      status: "warn",
      message: "Could not fetch post requirements. Proceeding without requirement validation.",
    });
  }

  // 3. Flair check
  try {
    const [flairs, requirements] = await Promise.all([
      getFlairs(params.subreddit),
      getPostRequirements(params.subreddit).catch(() => null),
    ]);

    const flairRequired = requirements?.is_flair_required || false;

    if (flairRequired && !params.flairTemplateId) {
      addCheck({
        name: "flair_required",
        status: "fail",
        message: `r/${params.subreddit} requires a post flair. Available flairs: ${flairs.map((f) => `"${f.flair_text}" (${f.flair_template_id})`).join(", ")}`,
        details: { availableFlairs: flairs.map((f) => ({ id: f.flair_template_id, text: f.flair_text })) },
      });
    } else if (params.flairTemplateId) {
      const validFlair = flairs.some((f) => f.flair_template_id === params.flairTemplateId);
      if (!validFlair) {
        addCheck({
          name: "flair_valid",
          status: "fail",
          message: `Flair template "${params.flairTemplateId}" is not valid for r/${params.subreddit}.`,
          details: { availableFlairs: flairs.map((f) => ({ id: f.flair_template_id, text: f.flair_text })) },
        });
      } else {
        addCheck({
          name: "flair_valid",
          status: "pass",
          message: "Flair is valid.",
        });
      }
    } else {
      addCheck({
        name: "flair_required",
        status: "pass",
        message: "Flair is not required for this subreddit.",
      });
    }
  } catch {
    addCheck({
      name: "flair_check",
      status: "warn",
      message: "Could not verify flair requirements.",
    });
  }

  // 4. Pacing check
  const pacingResult = checkPacing(params.subreddit);
  if (!pacingResult.allowed) {
    addCheck({
      name: "pacing",
      status: "fail",
      message: pacingResult.reason || "Pacing check failed.",
      details: { waitSeconds: pacingResult.waitSeconds },
    });
  } else {
    addCheck({
      name: "pacing",
      status: "pass",
      message: "Posting pace is acceptable.",
    });
  }

  // 5. Content similarity check
  const similarityWarning = checkTitleSimilarity(params.title);
  if (similarityWarning) {
    addCheck({
      name: "content_similarity",
      status: "warn",
      message: similarityWarning,
    });
  } else {
    addCheck({
      name: "content_similarity",
      status: "pass",
      message: "No similar recent titles detected.",
    });
  }

  // 6. Self-promotion ratio
  let domain: string | undefined;
  if (params.kind === "link" && params.url) {
    try {
      domain = new URL(params.url).hostname;
    } catch { /* ignore invalid URL here, already caught above */ }
  }
  const promoResult = checkSelfPromotion(domain);
  if (promoResult.status === "warn") {
    addCheck({
      name: "self_promotion",
      status: "warn",
      message: promoResult.message || "Self-promotion ratio exceeded threshold.",
      details: { ratio: promoResult.ratio },
    });
  } else {
    addCheck({
      name: "self_promotion",
      status: "pass",
      message: "Self-promotion ratio is within limits.",
    });
  }

  // 7. Community rules AI keyword scan
  try {
    const rules = await getSubredditRules(params.subreddit);
    const aiRelatedRules: Array<{ name: string; description: string }> = [];

    for (const rule of rules) {
      const ruleText = `${rule.short_name} ${rule.description}`.toLowerCase();
      const matchedKeywords = AI_KEYWORDS.filter((kw) => ruleText.includes(kw));
      if (matchedKeywords.length > 0) {
        aiRelatedRules.push({
          name: rule.short_name,
          description: rule.description,
        });
      }
    }

    if (aiRelatedRules.length > 0) {
      addCheck({
        name: "community_ai_rules",
        status: "warn",
        message: `r/${params.subreddit} has rules that may relate to AI content. Review these rules carefully.`,
        details: { rules: aiRelatedRules },
      });
    } else {
      addCheck({
        name: "community_ai_rules",
        status: "pass",
        message: "No AI-specific rules detected (always review community rules manually).",
      });
    }
  } catch {
    addCheck({
      name: "community_rules",
      status: "warn",
      message: "Could not fetch community rules for AI keyword check.",
    });
  }

  return { status: overallStatus, checks };
}
