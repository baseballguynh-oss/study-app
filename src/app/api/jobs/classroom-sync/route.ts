import { NextResponse } from "next/server";
import { classroomConfig, cronSecret } from "@/lib/classroom/config";
import { checkCronSecret, runSyncJob } from "@/lib/classroom/jobs";
import { getClassroomGateway, getClassroomRepo, getTimeZoneOf } from "@/lib/classroom/server";
import { logRouteError } from "@/lib/log-error";

const ROUTE = "jobs/classroom-sync";

export async function POST(request: Request): Promise<Response> {
  if (!checkCronSecret(request.headers.get("x-cron-secret"), cronSecret())) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const config = classroomConfig();
    const gateway = getClassroomGateway();
    if (!config || !gateway) return NextResponse.json({ error: "not_configured" }, { status: 503 });
    const summary = await runSyncJob(
      {
        repo: getClassroomRepo(),
        gateway,
        tokenKey: config.tokenKey,
        timeZoneOf: getTimeZoneOf(),
        log: (code) => console.error("[route-error]", { route: ROUTE, code }),
      },
      new Date(),
    );
    return NextResponse.json(summary);
  } catch (err) {
    logRouteError({ route: ROUTE }, err);
    return NextResponse.json({ error: "job_failed" }, { status: 500 });
  }
}
