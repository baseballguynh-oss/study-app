"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { syncNowAction } from "./settings/classroom/actions";

const MIN_AGE_MS = 30 * 60_000;

/**
 * Syncs the student's Classroom in the background when the page opens on a stale connection (`stale` is computed on
 * the server), then refreshes the page if anything was synced. Renders nothing; failures are ignored. The ref guard
 * keeps it to one call per mount, including React strict mode's double effects.
 */
export function ClassroomAutoSync({ stale }: { stale: boolean }) {
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => {
    if (!stale || started.current) return;
    started.current = true;
    syncNowAction({ minAgeMs: MIN_AGE_MS })
      .then((r) => {
        if (r?.synced) router.refresh();
      })
      .catch(() => {});
  }, [stale, router]);
  return null;
}
