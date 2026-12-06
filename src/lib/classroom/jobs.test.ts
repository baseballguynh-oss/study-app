import { checkCronSecret, runParseJob, runSyncJob, type SyncJobDeps } from "./jobs";
import { fakeClassroomGateway, fakeClassroomRepo } from "./test-fakes";
import type { ClassroomRepo } from "./types";

const NOW = new Date("2026-12-06T12:00:00Z");
const ids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`);

describe("checkCronSecret", () => {
  test.each([
    ["s3cret", "s3cret", true],
    ["wrong!", "s3cret", false],
    ["s3cre", "s3cret", false],
    ["s3cret-longer", "s3cret", false],
    [null, "s3cret", false],
    ["s3cret", null, false],
    [null, null, false],
    ["", "", false],
  ])("%s vs %s -> %s", (header, secret, want) => expect(checkCronSecret(header, secret)).toBe(want));
});

function syncSetup(due: string[]) {
  const { repo } = fakeClassroomRepo();
  vi.spyOn(repo, "claimSyncBatch").mockImplementation(async (limit) => due.slice(0, limit));
  const releaseSync = vi.spyOn(repo, "releaseSync").mockResolvedValue();
  const failSync = vi.spyOn(repo, "failSync").mockResolvedValue();
  const clock = () => NOW;
  const log = vi.fn<(code: string) => void>();
  const timeZoneOf = vi.fn(async () => "America/Chicago");
  const deps: SyncJobDeps = { repo: repo as ClassroomRepo, gateway: fakeClassroomGateway(), tokenKey: Buffer.alloc(32), timeZoneOf, log, clock };
  return { deps, releaseSync, failSync, log, timeZoneOf };
}

describe("runSyncJob", () => {
  test("7 due users: claims at most 5 and syncs them", async () => {
    const t = syncSetup(ids(7));
    const sync = vi.fn(async () => "synced" as const);
    const r = await runSyncJob({ ...t.deps, sync }, NOW);
    expect(sync).toHaveBeenCalledTimes(5);
    expect(r).toEqual({ users: 5, results: { synced: 5 } });
    expect(t.releaseSync).not.toHaveBeenCalled();
    expect(t.timeZoneOf).toHaveBeenCalledTimes(5);
  });

  test("deadline passing after 2 users releases the 3 unstarted leases (no failSync)", async () => {
    const t = syncSetup(ids(7));
    let started = 0;
    const sync = vi.fn(async () => {
      started++;
      return "synced" as const;
    });
    // The deadline is NOW + 25 s; the clock is past it once 2 users have started.
    const deps = { ...t.deps, sync, clock: () => new Date(NOW.getTime() + (started >= 2 ? 25_000 : 0)) };
    const r = await runSyncJob(deps, NOW);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(t.releaseSync.mock.calls.map((c) => c[0])).toEqual(ids(5).slice(2));
    expect(t.failSync).not.toHaveBeenCalled();
    expect(r).toEqual({ users: 5, results: { synced: 2, released: 3 } });
  });

  test("a releaseSync that throws still releases the others", async () => {
    const t = syncSetup(ids(4));
    t.releaseSync.mockRejectedValueOnce(new Error("db down"));
    const r = await runSyncJob({ ...t.deps, sync: vi.fn(), clock: () => new Date(NOW.getTime() + 25_000) }, NOW);
    expect(t.releaseSync).toHaveBeenCalledTimes(4);
    expect(t.log).toHaveBeenCalledWith("RELEASE_FAILED");
    expect(r).toEqual({ users: 4, results: { released: 3 } });
  });

  test("counts outcomes by status", async () => {
    const t = syncSetup(ids(3));
    const out = ["synced", "failed", "synced"] as const;
    let i = 0;
    const r = await runSyncJob({ ...t.deps, sync: async () => out[i++] }, NOW);
    expect(r.results).toEqual({ synced: 2, failed: 1 });
  });

  test("one user's sync throwing does not stop the others; it counts as failed and logs a code only", async () => {
    const t = syncSetup(ids(3));
    let i = 0;
    const sync = vi.fn(async () => {
      if (i++ === 0) throw new Error("boom 00000000-0000-4000-8000-000000000001");
      return "synced" as const;
    });
    const r = await runSyncJob({ ...t.deps, sync }, NOW);
    expect(sync).toHaveBeenCalledTimes(3);
    expect(r.results).toEqual({ failed: 1, synced: 2 });
    expect(t.log).toHaveBeenCalledWith("SYNC_THREW");
    for (const [arg] of t.log.mock.calls) expect(arg).not.toMatch(/0000/);
  });

  test("nothing due", async () => {
    const t = syncSetup([]);
    expect(await runSyncJob({ ...t.deps, sync: vi.fn() }, NOW)).toEqual({ users: 0, results: {} });
  });
});

describe("runParseJob", () => {
  test("calls parsePendingItems with limit 20, a 25 s deadline and the config's model and budget", async () => {
    const parse = vi.fn(async () => ({ parsed: 3, candidates: 1, stoppedBy: "done" as const }));
    const { repo } = fakeClassroomRepo();
    const clock = () => NOW;
    const detector = { detect: vi.fn() };
    const r = await runParseJob(
      { repo, detector, model: "m", budgetMicroUsd: 5_000_000, timeZoneOf: async () => "UTC", log: vi.fn(), clock, parse },
      NOW,
    );
    expect(r).toEqual({ parsed: 3, candidates: 1, stoppedBy: "done" });
    const [deps, opts] = parse.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(opts).toEqual({ limit: 20 });
    expect(deps).toMatchObject({ model: "m", budgetMicroUsd: 5_000_000, deadline: NOW.getTime() + 25_000 });
  });
});
