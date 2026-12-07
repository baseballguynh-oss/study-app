import { POST } from "./route";
import * as config from "@/lib/classroom/config";
import * as jobs from "@/lib/classroom/jobs";
import * as server from "@/lib/classroom/server";

vi.mock("@/lib/classroom/config");
vi.mock("@/lib/classroom/server");
vi.mock("@/lib/classroom/jobs", async (orig) => ({ ...(await orig<typeof jobs>()), runParseJob: vi.fn() }));

const req = (secret?: string) =>
  new Request("https://app.test/api/jobs/classroom-parse", { method: "POST", headers: secret === undefined ? {} : { "x-cron-secret": secret } });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(config.cronSecret).mockReturnValue("s3cret");
  vi.mocked(config.parserConfig).mockReturnValue({ apiKey: "k", model: "m", dailyBudgetMicroUsd: 5_000_000 });
  vi.mocked(server.getTestDetector).mockReturnValue({ detect: vi.fn() });
  vi.mocked(server.getClassroomRepo).mockReturnValue({} as never);
  vi.mocked(server.getTimeZoneOf).mockReturnValue(async () => "UTC");
});

describe("POST /api/jobs/classroom-parse", () => {
  test.each([["wrong"], ["s3cre"], ["s3cret-longer"], [undefined]])("bad secret %s -> 401 and nothing is touched", async (secret) => {
    const res = await POST(req(secret));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(config.parserConfig).not.toHaveBeenCalled();
    expect(server.getClassroomRepo).not.toHaveBeenCalled();
    expect(server.getTestDetector).not.toHaveBeenCalled();
    expect(server.getTimeZoneOf).not.toHaveBeenCalled();
    expect(jobs.runParseJob).not.toHaveBeenCalled();
  });

  test("no CRON_SECRET configured -> 401", async () => {
    vi.mocked(config.cronSecret).mockReturnValue(null);
    expect((await POST(req("anything"))).status).toBe(401);
    expect(config.parserConfig).not.toHaveBeenCalled();
    expect(server.getClassroomRepo).not.toHaveBeenCalled();
    expect(server.getTestDetector).not.toHaveBeenCalled();
    expect(server.getTimeZoneOf).not.toHaveBeenCalled();
  });

  test("missing parser config -> 503 not_configured", async () => {
    vi.mocked(config.parserConfig).mockReturnValue(null);
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "not_configured" });
  });

  test("missing detector -> 503", async () => {
    vi.mocked(server.getTestDetector).mockReturnValue(null);
    expect((await POST(req("s3cret"))).status).toBe(503);
  });

  test("success -> 200 with the summary, passing the config's model and budget", async () => {
    vi.mocked(jobs.runParseJob).mockResolvedValue({ parsed: 4, candidates: 1, stoppedBy: "done" });
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ parsed: 4, candidates: 1, stoppedBy: "done" });
    expect(vi.mocked(jobs.runParseJob).mock.calls[0][0]).toMatchObject({ model: "m", budgetMicroUsd: 5_000_000 });
  });

  test("a throw -> 500 job_failed", async () => {
    vi.mocked(jobs.runParseJob).mockRejectedValue(new Error("x"));
    const res = await POST(req("s3cret"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "job_failed" });
  });
});
