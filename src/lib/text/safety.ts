// Text-safety rules shared by every feature's input validation. They mirror the database check constraints.
// Escapes only: no literal invisible or bidi characters belong in source.

/** Every control character: C0, DEL and C1. */
export const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;
/** The same, except tab, LF and CR (multi-line text). */
export const CONTROL_CHARS_EXCEPT_LINE_BREAKS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
/** Bidi override and isolate characters can disguise text. Zero-width joiners stay allowed (emoji). */
export const BIDI_CONTROLS = /[\u202a-\u202e\u2066-\u2069]/;

/** The database counts code points, not UTF-16 units. */
export const codePointLength = (s: string): number => [...s].length;

/**
 * True when the text has a control character or a bidi control. By default tab, LF and CR count as unsafe
 * (single-line text); `allowLineBreaks` permits them (card text). Pass the raw text: trim() would silently drop
 * edge characters like \v and \f before they were checked.
 */
export function hasUnsafeText(s: string, { allowLineBreaks = false }: { allowLineBreaks?: boolean } = {}): boolean {
  return (allowLineBreaks ? CONTROL_CHARS_EXCEPT_LINE_BREAKS : CONTROL_CHARS).test(s) || BIDI_CONTROLS.test(s);
}

/** Browsers submit textarea line breaks as CRLF; the database counts each character, so store plain LF. */
export const toLf = (s: string): string => s.replace(/\r\n?/g, "\n");
