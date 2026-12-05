/** Copy shared by every feature's error map. Features spread this and keep their own specific messages. */
export const COMMON_MESSAGES = {
  INVALID_TEXT: "Remove hidden special characters and try again.",
  NOT_FOUND: "That item no longer exists.",
  UNEXPECTED: "Something went wrong. Please try again.",
} as const;
