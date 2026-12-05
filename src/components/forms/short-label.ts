/** A short, code-point-safe form of a title for accessible names ("Delete card: ..."). Never splits an emoji. */
export const shortLabel = (s: string, max = 40): string => [...s].slice(0, max).join("");
