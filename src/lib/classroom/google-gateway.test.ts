import { describe, expect, it } from "vitest";
import { googleClassroomGateway } from "./google-gateway";
import { GoogleError } from "./types";

type Call = { url: string; init?: RequestInit };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function harness(handler: (call: Call, n: number) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  const gw = googleClassroomGateway({
    clientId: "cid",
    clientSecret: "SECRET-XYZ",
    redirectUri: "https://app.test/cb",
    fetch: fetchFn,
    now: () => new Date("2026-12-05T00:00:00Z"),
  });
  return { gw, calls };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(GoogleError);
    return (e as GoogleError).code;
  }
  throw new Error("did not throw");
}

describe("exchangeCode", () => {
  it("posts a form body and parses refresh token and scopes", async () => {
    const { gw, calls } = harness(() =>
      json({ access_token: "a", refresh_token: "r1", scope: "s1 s2" }),
    );
    const out = await gw.exchangeCode("the-code", "the-verifier");
    expect(out).toEqual({ refreshToken: "r1", scopes: ["s1", "s2"] });
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(calls[0].init?.method).toBe("POST");
    const body = new URLSearchParams(String(calls[0].init?.body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("the-code");
    expect(body.get("code_verifier")).toBe("the-verifier");
    expect(body.get("redirect_uri")).toBe("https://app.test/cb");
    expect(body.get("client_id")).toBe("cid");
    expect(body.get("client_secret")).toBe("SECRET-XYZ");
  });

  it("gives null refresh token and no scopes when absent", async () => {
    const { gw } = harness(() => json({ access_token: "a" }));
    expect(await gw.exchangeCode("c", "v")).toEqual({ refreshToken: null, scopes: [] });
  });

  it("maps invalid_grant, other 400 and never leaks the code or secret", async () => {
    const a = harness(() => json({ error: "invalid_grant", error_description: "code=the-code" }, 400));
    let err: unknown;
    await a.gw.exchangeCode("the-code", "v").catch((e) => (err = e));
    expect((err as GoogleError).code).toBe("INVALID_GRANT");
    expect((err as Error).message).not.toMatch(/the-code|SECRET-XYZ/);
    const b = harness(() => json({ error: "invalid_request" }, 400));
    expect(await codeOf(b.gw.exchangeCode("c", "v"))).toBe("BAD_RESPONSE");
  });

  it("is BAD_RESPONSE on malformed JSON", async () => {
    const { gw } = harness(() => new Response("not json", { status: 200 }));
    expect(await codeOf(gw.exchangeCode("c", "v"))).toBe("BAD_RESPONSE");
  });
});

describe("refreshAccessToken", () => {
  it("returns the access token", async () => {
    const { gw, calls } = harness(() => json({ access_token: "acc" }));
    expect(await gw.refreshAccessToken("rt")).toBe("acc");
    const body = new URLSearchParams(String(calls[0].init?.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("rt");
  });

  it.each([
    [400, { error: "invalid_grant" }, "INVALID_GRANT"],
    [401, {}, "UNAUTHORIZED"],
    [429, {}, "RATE_LIMITED"],
    [503, {}, "UNAVAILABLE"],
  ])("maps %s to %s", async (status, body, code) => {
    const { gw } = harness(() => json(body, status as number));
    expect(await codeOf(gw.refreshAccessToken("rt-secret"))).toBe(code);
  });

  it("maps a network error to UNAVAILABLE without leaking the token", async () => {
    const { gw } = harness(() => {
      throw new TypeError("failed rt-secret");
    });
    let err: unknown;
    await gw.refreshAccessToken("rt-secret").catch((e) => (err = e));
    expect((err as GoogleError).code).toBe("UNAVAILABLE");
    expect((err as Error).message).not.toContain("rt-secret");
  });

  it("is BAD_RESPONSE when the token is missing", async () => {
    const { gw } = harness(() => json({}));
    expect(await codeOf(gw.refreshAccessToken("rt"))).toBe("BAD_RESPONSE");
  });
});

describe("revoke", () => {
  it("posts the token and swallows every error", async () => {
    const ok = harness(() => json({}));
    await expect(ok.gw.revoke("rt")).resolves.toBeUndefined();
    expect(ok.calls[0].url).toBe("https://oauth2.googleapis.com/revoke");
    expect(new URLSearchParams(String(ok.calls[0].init?.body)).get("token")).toBe("rt");
    const bad = harness(() => json({}, 500));
    await expect(bad.gw.revoke("rt")).resolves.toBeUndefined();
    const boom = harness(() => {
      throw new Error("net");
    });
    await expect(boom.gw.revoke("rt")).resolves.toBeUndefined();
  });
});

describe("listActiveCourses", () => {
  it("requests active student courses with bearer auth", async () => {
    const { gw, calls } = harness(() => json({ courses: [{ id: "c1", name: "Math" }, { id: "c2", name: "Art" }] }));
    expect(await gw.listActiveCourses("tok")).toEqual([
      { id: "c1", name: "Math" },
      { id: "c2", name: "Art" },
    ]);
    const u = new URL(calls[0].url);
    expect(u.origin + u.pathname).toBe("https://classroom.googleapis.com/v1/courses");
    expect(u.searchParams.get("courseStates")).toBe("ACTIVE");
    expect(u.searchParams.get("studentId")).toBe("me");
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("returns [] when there are no courses and caps at 20", async () => {
    const empty = harness(() => json({}));
    expect(await empty.gw.listActiveCourses("t")).toEqual([]);
    const many = harness((_c, n) =>
      json({
        courses: Array.from({ length: 15 }, (_, i) => ({ id: `c${n}-${i}`, name: "n" })),
        nextPageToken: "more",
      }),
    );
    expect(await many.gw.listActiveCourses("t")).toHaveLength(20);
    expect(many.calls).toHaveLength(2);
  });
});

function work(i: number, updateTime = "2026-12-01T00:00:00Z") {
  return { id: `w${i}`, title: `T${i}`, description: `D${i}`, creationTime: "2026-11-01T00:00:00Z", updateTime };
}

describe("listCourseWork", () => {
  it("follows nextPageToken up to the cap of 100", async () => {
    const { gw, calls } = harness((c, n) =>
      json({
        courseWork: Array.from({ length: 40 }, (_, i) => work(n * 40 + i)),
        nextPageToken: `p${n + 1}`,
      }),
    );
    const items = await gw.listCourseWork("t", "course/1");
    expect(items).toHaveLength(100);
    expect(calls).toHaveLength(3);
    const u0 = new URL(calls[0].url);
    expect(u0.pathname).toBe("/v1/courses/course%2F1/courseWork");
    expect(u0.searchParams.get("orderBy")).toBe("updateTime desc");
    expect(u0.searchParams.get("pageToken")).toBeNull();
    expect(new URL(calls[1].url).searchParams.get("pageToken")).toBe("p1");
  });

  it("maps fields including link and due", async () => {
    const { gw } = harness(() =>
      json({
        courseWork: [
          {
            ...work(1),
            alternateLink: "https://classroom.google.com/c/x/a/y",
            dueDate: { year: 2026, month: 12, day: 9 },
            dueTime: { hours: 23, minutes: 59 },
          },
          work(2),
        ],
      }),
    );
    const [a, b] = await gw.listCourseWork("t", "c1");
    expect(a).toEqual({
      kind: "coursework",
      id: "w1",
      courseId: "c1",
      title: "T1",
      body: "D1",
      link: "https://classroom.google.com/c/x/a/y",
      materials: [],
      postedAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-12-01T00:00:00Z",
      due: { date: { year: 2026, month: 12, day: 9 }, time: { hours: 23, minutes: 59 } },
    });
    expect(b.link).toBeUndefined();
    expect(b.due).toBeUndefined();
  });

  it("maps drive, link, youtube and form materials", async () => {
    const { gw } = harness(() =>
      json({
        courseWork: [
          {
            ...work(1),
            materials: [
              { driveFile: { driveFile: { id: "d", title: "Lab sheet", alternateLink: "https://drive.google.com/file/d/d/view" } } },
              { link: { url: "https://example.org/read", title: "Reading" } },
              { youtubeVideo: { id: "y", title: "Cells", alternateLink: "https://www.youtube.com/watch?v=y" } },
              { form: { formUrl: "https://docs.google.com/forms/d/f/viewform", title: "Quiz" } },
            ],
          },
          work(2),
        ],
      }),
    );
    const [a, b] = await gw.listCourseWork("t", "c1");
    expect(a.materials).toEqual([
      { title: "Lab sheet", link: "https://drive.google.com/file/d/d/view" },
      { title: "Reading", link: "https://example.org/read" },
      { title: "Cells", link: "https://www.youtube.com/watch?v=y" },
      { title: "Quiz", link: "https://docs.google.com/forms/d/f/viewform" },
    ]);
    expect(b.materials).toEqual([]);
  });

  it("drops non-https links, falls back to Attachment and cuts titles to 200", async () => {
    const { gw } = harness(() =>
      json({
        courseWork: [
          {
            ...work(1),
            materials: [
              { link: { url: "http://example.org/a", title: "Plain http" } },
              { link: { url: "javascript:alert(1)", title: "Script" } },
              { link: { title: "No url" } },
              { driveFile: { driveFile: { id: "d", alternateLink: "https://drive.google.com/x" } } },
              { link: { url: "https://example.org/long", title: "x".repeat(250) } },
              { unknownKind: {} },
            ],
          },
        ],
      }),
    );
    const [a] = await gw.listCourseWork("t", "c1");
    expect(a.materials).toEqual([
      { title: "Plain http", link: null },
      { title: "Script", link: null },
      { title: "No url", link: null },
      { title: "Attachment", link: "https://drive.google.com/x" },
      { title: "x".repeat(200), link: "https://example.org/long" },
    ]);
  });

  it("caps materials at 20 per item", async () => {
    const { gw } = harness(() =>
      json({
        courseWork: [
          { ...work(1), materials: Array.from({ length: 30 }, (_, i) => ({ link: { url: `https://e.org/${i}`, title: `M${i}` } })) },
        ],
      }),
    );
    const [a] = await gw.listCourseWork("t", "c1");
    expect(a.materials).toHaveLength(20);
    expect(a.materials[19].title).toBe("M19");
  });

  it("stops at items older than 60 days and does not fetch further pages", async () => {
    const { gw, calls } = harness(() =>
      json({
        courseWork: [work(1), work(2, "2026-10-07T00:00:00Z"), work(3, "2026-08-01T00:00:00Z")],
        nextPageToken: "more",
      }),
    );
    // cutoff is 2026-10-06; w2 is within, w3 is older
    const items = await gw.listCourseWork("t", "c1");
    expect(items.map((i) => i.id)).toEqual(["w1", "w2"]);
    expect(calls).toHaveLength(1);
  });

  it("is BAD_RESPONSE for items without an id", async () => {
    const { gw } = harness(() => json({ courseWork: [{ title: "x" }] }));
    expect(await codeOf(gw.listCourseWork("t", "c1"))).toBe("BAD_RESPONSE");
  });
});

describe("listCourseWork keepOlderDueFrom (first sync)", () => {
  const OLD = "2026-08-01T00:00:00Z"; // before the 2026-10-06 cutoff
  const due = (i: number, year: number, month: number, day: number, updateTime = OLD) => ({
    ...work(i, updateTime),
    dueDate: { year, month, day },
  });
  // 2026-11-21 in UTC; the time of day does not matter, only the UTC date. Items due from 2026-11-20 are kept (one
  // day of slack so an untimed due in a westward zone is never lost; sync's assignment filter decides exactly).
  const FROM = new Date("2026-11-21T18:30:00Z");

  const pages = [
    {
      courseWork: [work(1), due(2, 2027, 1, 15), work(3, OLD), due(4, 2026, 11, 20), due(8, 2026, 11, 19)],
      nextPageToken: "p1",
    },
    { courseWork: [due(5, 2026, 11, 21), work(6, "2026-10-07T00:00:00Z"), due(7, 2025, 12, 1)] },
  ];

  it("keeps an old item due on or after the day before the date, skips old items with no or an earlier due, and keeps paging", async () => {
    const { gw, calls } = harness((_c, n) => json(pages[n]));
    const items = await gw.listCourseWork("t", "c1", { keepOlderDueFrom: FROM });
    expect(items.map((i) => i.id)).toEqual(["w1", "w2", "w4", "w5", "w6"]);
    expect(items[1]).toMatchObject({ id: "w2", updatedAt: OLD, due: { date: { year: 2027, month: 1, day: 15 } } });
    expect(calls).toHaveLength(2);
    expect(new URL(calls[1].url).searchParams.get("pageToken")).toBe("p1");
  });

  it("a westward untimed due exactly 14 days back is kept: the boundary is the UTC date minus one day", async () => {
    // First connect at 2026-12-06T03:00Z (Dec 5, 7 pm in Los Angeles): the window starts 2026-11-22T03:00Z. An
    // untimed due of Nov 21 means Nov 21, 23:59 in Los Angeles (Nov 22, 07:59Z), inside the window.
    const from = new Date("2026-11-22T03:00:00Z");
    const { gw } = harness(() => json({ courseWork: [due(1, 2026, 11, 22), due(2, 2026, 11, 21), due(3, 2026, 11, 20)] }));
    expect((await gw.listCourseWork("t", "c1", { keepOlderDueFrom: from })).map((i) => i.id)).toEqual(["w1", "w2"]);
  });

  /** Runs `fn` with the process time zone pinned (this project runs in forks, so setting TZ applies). */
  async function inTimeZone(tz: string, fn: () => Promise<void>): Promise<void> {
    const prev = process.env.TZ;
    process.env.TZ = tz;
    try {
      await fn();
    } finally {
      if (prev === undefined) delete process.env.TZ;
      else process.env.TZ = prev;
    }
  }

  it.each([
    // Local date Nov 20: a local-date boundary would also keep Nov 19.
    ["America/Los_Angeles", "2026-11-21T02:00:00Z", 20],
    // Local date Nov 22: a local-date boundary would skip Nov 20.
    ["Pacific/Kiritimati", "2026-11-21T23:30:00Z", 22],
  ])("compares UTC dates, not local ones (TZ=%s, from %s)", async (tz, iso, localDay) => {
    await inTimeZone(tz, async () => {
      const from = new Date(iso);
      expect(from.getDate()).toBe(localDay); // the pin took effect: the local and UTC dates differ
      expect(from.getUTCDate()).toBe(21);
      const { gw } = harness(() => json({ courseWork: [due(1, 2026, 11, 21), due(2, 2026, 11, 20), due(3, 2026, 11, 19)] }));
      expect((await gw.listCourseWork("t", "c1", { keepOlderDueFrom: from })).map((i) => i.id)).toEqual(["w1", "w2"]);
    });
  });

  it("without the option the old item still stops paging, even with a future due", async () => {
    const { gw, calls } = harness((_c, n) => json(pages[n]));
    const items = await gw.listCourseWork("t", "c1");
    expect(items.map((i) => i.id)).toEqual(["w1"]);
    expect(calls).toHaveLength(1);
  });

  it("the 100 cap still bounds the listing", async () => {
    const { gw, calls } = harness((_c, n) =>
      json({ courseWork: Array.from({ length: 40 }, (_, i) => due(n * 40 + i, 2027, 1, 1)), nextPageToken: `p${n + 1}` }),
    );
    expect(await gw.listCourseWork("t", "c1", { keepOlderDueFrom: FROM })).toHaveLength(100);
    expect(calls).toHaveLength(3);
  });

  it("MAX_PAGES still bounds the listing when every old item is skipped", async () => {
    const { gw, calls } = harness(() => json({ courseWork: [work(1, OLD), due(2, 2025, 1, 1)], nextPageToken: "again" }));
    expect(await gw.listCourseWork("t", "c1", { keepOlderDueFrom: FROM })).toEqual([]);
    expect(calls).toHaveLength(20);
  });
});

describe("listAnnouncements", () => {
  it("uses the first non-empty line as title and the whole text as body", async () => {
    const text = "\n\n  Hello class  \nSecond line";
    const { gw, calls } = harness(() =>
      json({
        announcements: [
          { id: "a1", text, creationTime: "2026-11-01T00:00:00Z", updateTime: "2026-12-01T00:00:00Z" },
        ],
      }),
    );
    const [a] = await gw.listAnnouncements("t", "c1");
    expect(a.kind).toBe("announcement");
    expect(a.title).toBe("Hello class");
    expect(a.body).toBe(text);
    expect(new URL(calls[0].url).pathname).toBe("/v1/courses/c1/announcements");
  });

  it("limits the title to 300 code points and caps at 50", async () => {
    const long = "😀".repeat(400);
    const { gw } = harness((_c, n) =>
      json({
        announcements: Array.from({ length: 30 }, (_, i) => ({
          id: `a${n}-${i}`,
          text: long,
          creationTime: "2026-11-01T00:00:00Z",
          updateTime: "2026-12-01T00:00:00Z",
        })),
        nextPageToken: "more",
      }),
    );
    const items = await gw.listAnnouncements("t", "c1");
    expect(items).toHaveLength(50);
    expect([...items[0].title]).toHaveLength(300);
  });

  it("maps 403 to FORBIDDEN", async () => {
    const { gw } = harness(() => json({ error: { message: "tok-secret" } }, 403));
    expect(await codeOf(gw.listAnnouncements("tok-secret", "c1"))).toBe("FORBIDDEN");
  });
});

describe("listMySubmissions", () => {
  it("lists submissions for the current user across coursework", async () => {
    const { gw, calls } = harness((_c, n) =>
      n === 0
        ? json({
            studentSubmissions: [{ courseWorkId: "w1", state: "TURNED_IN", updateTime: "2026-12-01T00:00:00Z" }],
            nextPageToken: "p",
          })
        : json({ studentSubmissions: [{ courseWorkId: "w2", state: "NEW", updateTime: "2026-12-02T00:00:00Z" }] }),
    );
    expect(await gw.listMySubmissions("t", "c1")).toEqual([
      { courseWorkId: "w1", state: "TURNED_IN", updatedAt: "2026-12-01T00:00:00Z" },
      { courseWorkId: "w2", state: "NEW", updatedAt: "2026-12-02T00:00:00Z" },
    ]);
    const u = new URL(calls[0].url);
    expect(u.pathname).toBe("/v1/courses/c1/courseWork/-/studentSubmissions");
    expect(u.searchParams.get("userId")).toBe("me");
  });
});

describe("submission timestamps", () => {
  it("falls back to creationTime and skips submissions with no timestamp", async () => {
    const { gw } = harness(() =>
      json({
        studentSubmissions: [
          { courseWorkId: "w1", state: "NEW", creationTime: "2026-11-01T00:00:00Z" },
          { courseWorkId: "w2", state: "NEW" },
          { courseWorkId: "w3", state: "NEW", updateTime: "2026-12-01T00:00:00Z", creationTime: "2026-11-01T00:00:00Z" },
        ],
      }),
    );
    expect(await gw.listMySubmissions("t", "c1")).toEqual([
      { courseWorkId: "w1", state: "NEW", updatedAt: "2026-11-01T00:00:00Z" },
      { courseWorkId: "w3", state: "NEW", updatedAt: "2026-12-01T00:00:00Z" },
    ]);
  });
});

describe("paging and transport robustness", () => {
  it("stops after 20 pages of endless empty pages", async () => {
    const { gw, calls } = harness(() => json({ nextPageToken: "again" }));
    expect(await gw.listMySubmissions("t", "c1")).toEqual([]);
    expect(calls).toHaveLength(20);
  });

  it("maps abort/timeout from fetch to UNAVAILABLE", async () => {
    for (const name of ["AbortError", "TimeoutError"]) {
      const { gw } = harness(() => {
        throw new DOMException("x", name);
      });
      expect(await codeOf(gw.listActiveCourses("t"))).toBe("UNAVAILABLE");
    }
  });

  it("maps abort/timeout while reading the body to UNAVAILABLE, bad JSON stays BAD_RESPONSE", async () => {
    for (const name of ["AbortError", "TimeoutError"]) {
      const res = new Response("{}", { status: 200 });
      res.json = () => Promise.reject(new DOMException("x", name));
      const { gw } = harness(() => res);
      expect(await codeOf(gw.listActiveCourses("t"))).toBe("UNAVAILABLE");
    }
    const bad = harness(() => new Response("nope", { status: 200 }));
    expect(await codeOf(bad.gw.listActiveCourses("t"))).toBe("BAD_RESPONSE");
  });
});

describe("list error mapping", () => {
  it.each([
    [401, "UNAUTHORIZED"],
    [403, "FORBIDDEN"],
    [429, "RATE_LIMITED"],
    [500, "UNAVAILABLE"],
    [502, "UNAVAILABLE"],
  ])("maps %s to %s", async (status, code) => {
    const { gw } = harness(() => json({}, status));
    expect(await codeOf(gw.listActiveCourses("t"))).toBe(code);
  });

  it("maps network errors and malformed JSON", async () => {
    const net = harness(() => {
      throw new TypeError("x");
    });
    expect(await codeOf(net.gw.listActiveCourses("t"))).toBe("UNAVAILABLE");
    const bad = harness(() => new Response("<html>", { status: 200 }));
    expect(await codeOf(bad.gw.listCourseWork("t", "c"))).toBe("BAD_RESPONSE");
  });
});
