import { createHash } from "node:crypto";
import { BIDI_CONTROLS } from "@/lib/text/safety";

const UNSAFE = new RegExp(`${BIDI_CONTROLS.source}|[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]`, "g");

/** Replaces bidi and control characters (except \n and \t) with a space, clamps by code points, trims. */
export function cleanText(s: string, max: number): string {
  return [...s.replace(UNSAFE, " ")].slice(0, max).join("").trim();
}

/** Like cleanText for single-line fields: newlines and tabs also become spaces, whitespace runs collapse to one. */
export function cleanLine(s: string, max: number): string {
  return [...s.replace(UNSAFE, " ").replace(/\s+/g, " ").trim()].slice(0, max).join("").trim();
}

export function contentHash(parts: (string | null)[]): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

const CLASSROOM_PREFIX = "https://classroom.google.com/";

export function safeClassroomLink(url: string | undefined): string | null {
  return url !== undefined && url.startsWith(CLASSROOM_PREFIX) ? url : null;
}

export const MATERIAL_TITLE_MAX = 200;
export const MATERIALS_MAX = 20;

/** One attachment: a single-line title (fallback "Attachment", 200 chars) and a link kept only if it is https. */
export function cleanMaterial(title: string | undefined, link: string | undefined | null): { title: string; link: string | null } {
  return {
    title: cleanLine(title ?? "", MATERIAL_TITLE_MAX) || "Attachment",
    link: typeof link === "string" && /^https:\/\/\S+$/.test(link) ? link : null,
  };
}
