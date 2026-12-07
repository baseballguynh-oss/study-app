export type AiFeature = "help" | "notes_generation" | "study_guide";

export const FEATURE_ACCESS: Record<AiFeature, "metered" | "premium"> = {
  help: "metered",
  notes_generation: "premium",
  study_guide: "premium",
};

export const FREE_DAILY_HELP_USES = 3;
export const FAIR_USE_DAILY_MESSAGES = 200;
export const FREE_SESSION_MESSAGES = 15;
