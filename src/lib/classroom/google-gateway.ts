import {
  GoogleError,
  type ClassroomGateway,
  type GCourse,
  type GItem,
  type GSubmission,
  type ListCourseWorkOptions,
  type Material,
} from "./types";
import { cleanMaterial, MATERIALS_MAX } from "./text";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const API_BASE = "https://classroom.googleapis.com/v1";

const COURSE_CAP = 20;
const COURSEWORK_CAP = 100;
const ANNOUNCEMENT_CAP = 50;
const SUBMISSION_CAP = 500;
const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
const TITLE_MAX = 300;
const TIMEOUT_MS = 15_000;
const MAX_PAGES = 20;

export type GoogleGatewayOptions = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
  now?: () => Date;
};

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown): string | undefined {
  return typeof v === "string" ? v : undefined;
}

function statusError(status: number): GoogleError {
  if (status === 401) return new GoogleError("UNAUTHORIZED");
  if (status === 403) return new GoogleError("FORBIDDEN");
  if (status === 429) return new GoogleError("RATE_LIMITED");
  if (status >= 500) return new GoogleError("UNAVAILABLE");
  return new GoogleError("BAD_RESPONSE");
}

function firstLine(text: string): string {
  const line = text.split(/\r\n|\r|\n/).find((l) => l.trim() !== "") ?? "";
  return [...line.trim()].slice(0, TITLE_MAX).join("");
}

/** Google's attachment kinds and the field each keeps its link in. */
const MATERIAL_KINDS: { read: (m: Json) => Json | undefined; link: "alternateLink" | "url" | "formUrl" }[] = [
  { read: (m) => (isObject(m.driveFile) && isObject(m.driveFile.driveFile) ? m.driveFile.driveFile : undefined), link: "alternateLink" },
  { read: (m) => (isObject(m.link) ? m.link : undefined), link: "url" },
  { read: (m) => (isObject(m.youtubeVideo) ? m.youtubeVideo : undefined), link: "alternateLink" },
  { read: (m) => (isObject(m.form) ? m.form : undefined), link: "formUrl" },
];

function mapMaterials(raw: unknown): Material[] {
  if (!Array.isArray(raw)) return [];
  const out: Material[] = [];
  for (const m of raw) {
    if (!isObject(m)) continue;
    for (const k of MATERIAL_KINDS) {
      const o = k.read(m);
      if (!o) continue;
      out.push(cleanMaterial(str(o.title), str(o[k.link]) ?? str(o.alternateLink)));
      break;
    }
    if (out.length >= MATERIALS_MAX) break;
  }
  return out;
}

function mapDue(w: Json): GItem["due"] {
  const d = w.dueDate;
  if (!isObject(d)) return undefined;
  const { year, month, day } = d;
  if (typeof year !== "number" || typeof month !== "number" || typeof day !== "number") return undefined;
  const out: NonNullable<GItem["due"]> = { date: { year, month, day } };
  const t = w.dueTime;
  if (isObject(t)) {
    const time: { hours?: number; minutes?: number } = {};
    if (typeof t.hours === "number") time.hours = t.hours;
    if (typeof t.minutes === "number") time.minutes = t.minutes;
    out.time = time;
  } else if (w.dueTime !== undefined) {
    out.time = {};
  }
  return out;
}

const DAY_MS = 86_400_000;

/**
 * Whether an item's due date (a UTC calendar date) is on or after the day before `from`'s UTC date. No due is never.
 * The day of slack keeps an untimed due in a westward zone (its 23:59 local is the next UTC day); keeping a little
 * too much is harmless because sync's assignment filter decides exactly.
 */
function dueOnOrAfter(due: GItem["due"], from: Date): boolean {
  if (!due) return false;
  const { year, month, day } = due.date;
  const dueDay = Date.UTC(year, month - 1, day);
  return !Number.isNaN(dueDay) && dueDay >= Math.floor(from.getTime() / DAY_MS) * DAY_MS - DAY_MS;
}

export function googleClassroomGateway(opts: GoogleGatewayOptions): ClassroomGateway {
  const doFetch = opts.fetch ?? globalThis.fetch;
  const now = opts.now ?? (() => new Date());

  async function send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new GoogleError("UNAVAILABLE");
    }
  }

  async function readJson(res: Response): Promise<Json> {
    let body: unknown;
    try {
      body = await res.json();
    } catch (e) {
      // Only a malformed body is a bad response; abort or network failures while reading are transient.
      throw new GoogleError(e instanceof SyntaxError ? "BAD_RESPONSE" : "UNAVAILABLE");
    }
    if (!isObject(body)) throw new GoogleError("BAD_RESPONSE");
    return body;
  }

  async function tokenRequest(params: Record<string, string>): Promise<Json> {
    const res = await send(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: opts.clientId, client_secret: opts.clientSecret, ...params }).toString(),
    });
    if (res.status === 400) {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        // fall through to BAD_RESPONSE
      }
      throw new GoogleError(isObject(body) && body.error === "invalid_grant" ? "INVALID_GRANT" : "BAD_RESPONSE");
    }
    if (!res.ok) throw statusError(res.status);
    return readJson(res);
  }

  async function apiPage(accessToken: string, path: string, query: Record<string, string>, pageToken: string | undefined) {
    const qs = new URLSearchParams(query);
    if (pageToken) qs.set("pageToken", pageToken);
    const res = await send(`${API_BASE}${path}?${qs.toString()}`, {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) throw statusError(res.status);
    const body = await readJson(res);
    return { body, next: str(body.nextPageToken) };
  }

  /**
   * Pages through a list endpoint. `map` returns null to stop (ordered feeds that went stale)
   * or undefined to skip the entry. Stops at the cap, at MAX_PAGES, or when there is no further page.
   */
  async function collect<T>(
    accessToken: string,
    path: string,
    query: Record<string, string>,
    field: string,
    cap: number,
    map: (raw: Json) => T | null | undefined,
  ): Promise<T[]> {
    const out: T[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const { body, next } = await apiPage(accessToken, path, query, pageToken);
      const raw = body[field];
      if (raw !== undefined && !Array.isArray(raw)) throw new GoogleError("BAD_RESPONSE");
      for (const r of raw ?? []) {
        if (!isObject(r)) throw new GoogleError("BAD_RESPONSE");
        const mapped = map(r);
        if (mapped === null) return out;
        if (mapped === undefined) continue;
        out.push(mapped);
        if (out.length >= cap) return out;
      }
      if (!next) return out;
      pageToken = next;
    }
    return out;
  }

  /**
   * Null stops the (updateTime-ordered) listing at the first item older than 60 days. With `keepOlderDueFrom`, an
   * older coursework item due on or after that date is kept and any other older item is skipped (undefined).
   */
  function mapItem(kind: GItem["kind"], courseId: string, r: Json, keepOlderDueFrom?: Date): GItem | null | undefined {
    const id = str(r.id);
    const updatedAt = str(r.updateTime) ?? str(r.creationTime);
    if (!id || !updatedAt) throw new GoogleError("BAD_RESPONSE");
    const updatedMs = Date.parse(updatedAt);
    if (Number.isNaN(updatedMs)) throw new GoogleError("BAD_RESPONSE");
    if (updatedMs < now().getTime() - MAX_AGE_MS) {
      if (!keepOlderDueFrom) return null;
      if (kind !== "coursework" || !dueOnOrAfter(mapDue(r), keepOlderDueFrom)) return undefined;
    }
    const link = str(r.alternateLink);
    const item: GItem = {
      kind,
      id,
      courseId,
      title: "",
      body: "",
      materials: mapMaterials(r.materials),
      postedAt: str(r.creationTime) ?? updatedAt,
      updatedAt,
    };
    if (kind === "coursework") {
      item.title = str(r.title) ?? "";
      item.body = str(r.description) ?? "";
      const due = mapDue(r);
      if (due) item.due = due;
    } else {
      const text = str(r.text) ?? "";
      item.title = firstLine(text);
      item.body = text;
    }
    if (link) item.link = link;
    return item;
  }

  const courseBase = (courseId: string) => `/courses/${encodeURIComponent(courseId)}`;

  return {
    async exchangeCode(code, codeVerifier) {
      const body = await tokenRequest({
        grant_type: "authorization_code",
        code,
        code_verifier: codeVerifier,
        redirect_uri: opts.redirectUri,
      });
      const scope = str(body.scope);
      return {
        refreshToken: str(body.refresh_token) ?? null,
        scopes: scope ? scope.split(/\s+/).filter(Boolean) : [],
      };
    },

    async refreshAccessToken(refreshToken) {
      const body = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
      const token = str(body.access_token);
      if (!token) throw new GoogleError("BAD_RESPONSE");
      return token;
    },

    async revoke(refreshToken) {
      try {
        await send(REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: refreshToken }).toString(),
        });
      } catch {
        // best-effort
      }
    },

    listActiveCourses(accessToken) {
      return collect<GCourse>(
        accessToken,
        "/courses",
        { courseStates: "ACTIVE", studentId: "me", pageSize: String(COURSE_CAP) },
        "courses",
        COURSE_CAP,
        (r) => {
          const id = str(r.id);
          if (!id) throw new GoogleError("BAD_RESPONSE");
          return { id, name: str(r.name) ?? "" };
        },
      );
    },

    listCourseWork(accessToken, courseId, listOpts?: ListCourseWorkOptions) {
      const keepOlderDueFrom = listOpts?.keepOlderDueFrom;
      return collect(
        accessToken,
        `${courseBase(courseId)}/courseWork`,
        { orderBy: "updateTime desc", pageSize: "40" },
        "courseWork",
        COURSEWORK_CAP,
        (r) => mapItem("coursework", courseId, r, keepOlderDueFrom),
      );
    },

    listAnnouncements(accessToken, courseId) {
      return collect(
        accessToken,
        `${courseBase(courseId)}/announcements`,
        { orderBy: "updateTime desc", pageSize: "25" },
        "announcements",
        ANNOUNCEMENT_CAP,
        (r) => mapItem("announcement", courseId, r),
      );
    },

    listMySubmissions(accessToken, courseId) {
      return collect<GSubmission>(
        accessToken,
        `${courseBase(courseId)}/courseWork/-/studentSubmissions`,
        { userId: "me", pageSize: "100" },
        "studentSubmissions",
        SUBMISSION_CAP,
        (r) => {
          const courseWorkId = str(r.courseWorkId);
          if (!courseWorkId) throw new GoogleError("BAD_RESPONSE");
          const updatedAt = str(r.updateTime) ?? str(r.creationTime);
          if (!updatedAt) return undefined; // untouched submission with no timestamps: nothing to track
          return { courseWorkId, state: str(r.state) ?? "", updatedAt };
        },
      );
    },
  };
}
