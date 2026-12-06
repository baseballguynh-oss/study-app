import { NextResponse } from "next/server";
import { cronSecret, parserConfig } from "@/lib/classroom/config";
import { checkCronSecret, runParseJob } from "@/lib/classroom/jobs";
import { getClassroomRepo, getTestDetector, getTimeZoneOf } from "@/lib/classroom/server";
import { logRouteError } from "@/lib/log-error";

const ROUTE = "jobs/classroom-parse";

export async function POST(request: Request): Promise<Response> {
  if (!checkCronSecret(request.headers.get("x-cron-secret"), cronSecret())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const config = parserConfig();
    const detector = getTestDetector();
    if (!config || !detector) return NextResponse.json({ error: "not_configured" }, { status: 503 });
    const summary = await runParseJob(
      {
        repo: getClassroomRepo(),
        detector,
        model: config.model,
        budgetMicroUsd: config.dailyBudgetMicroUsd,
        timeZoneOf: getTimeZoneOf(),
        log: (code) => console.error("[route-error]", { route: ROUTE, code }),
        clock: () => new Date(),
      },
      new Date(),
    );
    return NextResponse.json(summary);
  } catch (err) {
    logRouteError({ route: ROUTE }, err);
    return NextResponse.json({ error: "job_failed" }, { status: 500 });
  }
}
