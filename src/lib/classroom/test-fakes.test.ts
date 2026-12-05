import { describe, expect, it } from "vitest";
import { fakeClassroomGateway } from "./test-fakes";
import { GoogleError } from "./types";

describe("fakeClassroomGateway", () => {
  it("serves seeded data, records calls and fails per course", async () => {
    const fake = fakeClassroomGateway({
      courses: [{ id: "c1", name: "A" }],
      submissions: { c1: [{ courseWorkId: "w", state: "NEW", updatedAt: "2026-12-01T00:00:00Z" }] },
    });
    fake.failWith("listAnnouncements", new GoogleError("FORBIDDEN"), "c2");
    expect(await fake.listActiveCourses("t")).toHaveLength(1);
    expect(await fake.listMySubmissions("t", "c1")).toHaveLength(1);
    expect(await fake.listAnnouncements("t", "c1")).toEqual([]);
    await expect(fake.listAnnouncements("t", "c2")).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fake.calls.map((c) => c.method)).toEqual([
      "listActiveCourses",
      "listMySubmissions",
      "listAnnouncements",
      "listAnnouncements",
    ]);
  });
});
