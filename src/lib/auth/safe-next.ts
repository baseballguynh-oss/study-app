/** Same-origin relative paths only; anything else falls back to /dashboard. */
export function safeNext(next: string | null | undefined): string {
  const fallback = "/dashboard";
  if (!next || !next.startsWith("/")) return fallback;
  if (next.startsWith("//") || next.includes("\\")) return fallback;
  // Control characters (tab/newline) are stripped by URL parsers: "/\t/evil.com" becomes "//evil.com".
  if (/[\u0000-\u001f\u007f]/.test(next)) return fallback;
  return next;
}
