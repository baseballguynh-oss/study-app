import { POST } from "./route";
import * as config from "@/lib/classroom/config";
import * as jobs from "@/lib/classroom/jobs";
import * as server from "@/lib/classroom/server";

vi.mock("@/lib/classroom/config");
vi.mock("@/lib/classroom/server");
vi.mock("@/lib/classroom/jobs", async (orig) => ({ ...(await orig<typeof jobs>()), runSyncJob: vi.fn() }));

const KEY = Buffer.alloc(32, 7);
const GATEWAY = { marker: "gw" } as never;

const req = (secret?: string) =>
  new Request("https://app.test/api/jobs/classroom-sync", { method: "POST", headers: secret === undefined ? {} : { "x-cron-secret": secret } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(config.cronSecret).mockReturnValue("s3cret");
  vi.mocked(config.classroomConfig).mockReturnValue({ clientId: "i", clientSecret: "s", tokenKey: KEY });
  vi.mocked(server.getClassroomGateway).mockReturnValue(GATEWAY);
  vi.mocked(server.getClassroomRepo).mockReturnValue({} as never);
  vi.mocked(server.getTimeZoneOf).mockReturnValue(async () => "UTC");
});

describe("POST /api/jobs/classroom-sync", () => {
  test.each([["wrong"], ["s3cre"], ["s3cret-longer"], [undefined]])("bad secret %s -> 401 and nothing is touched", async (secret) => {
    const res = await POST(req(secret));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(config.classroomConfig).not.toHaveBeenCalled();
    expect(server.getClassroomRepo).not.toHaveBeenCalled();
    expect(server.getClassroomGateway).not.toHaveBeenCalled();
    expect(server.getTimeZoneOf).not.toHaveBeenCalled();
    expect(jobs.runSyncJob).not.toHaveBeenCalled();
  });

  test("no CRON_SECRET configured -> 401", async () => {
    vi.mocked(config.cronSecret).mockReturnValue(null);
    expect((await POST(req("anything"))).status).toBe(401);
    expect(config.classroomConfig).not.toHaveBeenCalled();
    expect(server.getClassroomRepo).not.toHaveBeenCalled();
    expect(server.getClassroomGateway).not.toHaveBeenCalled();
    expect(server.getTimeZoneOf).not.toHaveBeenCalled();
  });

  test("missing Google config -> 503 not_configured", async () => {
    vi.mocked(config.classroomConfig).mockReturnValue(null);
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
    expect(jobs.runSyncJob).not.toHaveBeenCalled();
  });

  test("missing gateway -> 503", async () => {
    vi.mocked(server.getClassroomGateway).mockReturnValue(null);
    expect((await POST(req("s3cret"))).status).toBe(503);
  });

  test("success -> 200 with the summary", async () => {
    vi.mocked(jobs.runSyncJob).mockResolvedValue({ users: 2, results: { synced: 2 } });
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ users: 2, results: { synced: 2 } });
    expect(vi.mocked(jobs.runSyncJob).mock.calls[0][0]).toMatchObject({ tokenKey: KEY, gateway: GATEWAY });
  });

  test("a throw -> 500 job_failed, logged without the message", async () => {
    vi.mocked(jobs.runSyncJob).mockRejectedValue(new Error("secret detail"));
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "job_failed" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret detail");
  });
});
