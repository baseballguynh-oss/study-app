import { requireStudent } from "@/lib/auth/page-access";
import { classroomConfig } from "@/lib/classroom/config";
import { getClassroomRepo } from "@/lib/classroom/server";
import type { ConnectionStatus } from "@/lib/classroom/types";
import { timeAgo } from "@/lib/time/relative";
import { ClassroomAutoSync } from "../../classroom-auto-sync";
import { disconnectClassroomAction, syncNowAction } from "./actions";
import { ConnectionPanel, type ClassroomNotice, type ConnectionPanelProps } from "./connection-panel";

type SearchParams = Record<string, string | string[] | undefined>;

const NOTICE_OF: Record<string, ClassroomNotice> = {
  connected: "connected",
  denied: "denied",
  missing_scopes: "missing_scopes",
  error: "error",
  unavailable: "error",
};

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

function stateOf(configured: boolean, conn: ConnectionStatus | null): ConnectionPanelProps["state"] {
  if (!configured) return "not_configured";
  if (!conn) return "not_connected";
  return conn.status === "needs_reconnect" ? "needs_reconnect" : "connected";
}

/**
 * The Classroom settings body. Rendered inside <Suspense> by the page (request-time reads). Reads the connection's
 * status only (never the token) and hands the client panel plain, serializable props.
 */
export async function ClassroomSettings({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Server-side gate in addition to the proxy; the service-role repo is created only after it.
  const userId = await requireStudent();
  const params = await searchParams;

  const configured = classroomConfig() !== null;
  const conn = configured ? await getClassroomRepo().getConnectionStatus(userId) : null;
  const state = stateOf(configured, conn);
  const status = one(params.status);

  return (
    <>
      <ConnectionPanel
        state={state}
        lastSynced={state === "connected" && conn?.lastSyncedAt ? timeAgo(conn.lastSyncedAt, new Date()) : null}
        // Only a boolean crosses: the error code itself stays on the server.
        firstSyncFailing={state === "connected" && conn?.lastSyncedAt === null && conn.lastError !== null}
        notice={status !== undefined && Object.hasOwn(NOTICE_OF, status) ? NOTICE_OF[status] : null}
        welcome={one(params.welcome) === "1"}
        syncNow={syncNowAction}
        disconnect={disconnectClassroomAction}
      />
      {/* Just connected: start the first sync now rather than on the next dashboard or planner visit. */}
      <ClassroomAutoSync stale={state === "connected" && conn?.lastSyncedAt === null} />
    </>
  );
}
