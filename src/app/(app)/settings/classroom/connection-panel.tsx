"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ErrorText } from "@/components/forms/error-text";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { INITIAL_FORM_STATE, type FormState } from "@/lib/actions/form-state";
import type { SyncNowResult } from "./actions";

export type ClassroomPanelState = "not_configured" | "not_connected" | "connected" | "needs_reconnect";
export type ClassroomNotice = "connected" | "denied" | "missing_scopes" | "error";

/** Plain, serializable status only: never a token, scopes or user id. */
export type ConnectionPanelProps = {
  state: ClassroomPanelState;
  /** e.g. "5 minutes ago", computed on the server; null before the first sync. */
  lastSynced: string | null;
  /** Never synced and the last attempt failed. A boolean only: the error code stays on the server. */
  firstSyncFailing: boolean;
  /** From the OAuth callback's ?status=. */
  notice: ClassroomNotice | null;
  /** From onboarding (?welcome=1). */
  welcome: boolean;
  syncNow: (opts: { minAgeMs: number }) => Promise<SyncNowResult>;
  disconnect: () => Promise<FormState>;
};

const CONNECT_HREF = "/api/google/connect";

const SYNC_TRY_AGAIN = "Couldn't sync right now. We'll try again soon.";
const syncToast = (r: SyncNowResult | undefined) =>
  r?.synced ? "Classroom synced." : r?.reason === "too_soon" ? "Already up to date." : SYNC_TRY_AGAIN;

const NOTICES: Record<Exclude<ClassroomNotice, "connected">, string> = {
  denied: "You didn't give access, so nothing was connected.",
  missing_scopes: "Please allow all the requested permissions so we can read your classes.",
  error: "Something went wrong connecting Google Classroom. Please try again.",
};

export function ConnectionPanel({
  state,
  lastSynced,
  firstSyncFailing,
  notice: initialNotice,
  welcome,
  syncNow,
  disconnect,
}: ConnectionPanelProps) {
  const router = useRouter();
  // The notice from the first render stays on screen after the URL drops ?status=.
  const [notice] = useState(initialNotice);
  const shown = useRef(false);
  useEffect(() => {
    if (notice === null || shown.current) return;
    shown.current = true;
    if (notice === "connected") toast("Google Classroom connected.");
    // Drop ?status= so a reload does not repeat the toast or notice.
    router.replace(welcome ? "/settings/classroom?welcome=1" : "/settings/classroom", { scroll: false });
  }, [notice, welcome, router]);

  const Heading = welcome ? "h2" : "h1";
  return (
    <div className="flex w-full max-w-md flex-col gap-4">
      {welcome ? <h1 className="text-2xl font-semibold">One more step</h1> : null}
      <Card>
        <CardHeader>
          <CardTitle>
            <Heading>Google Classroom</Heading>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {notice && notice !== "connected" ? (
            <p role="alert" className="text-sm text-destructive">
              {NOTICES[notice]}
            </p>
          ) : null}
          <StateBody
            state={state}
            lastSynced={lastSynced}
            firstSyncFailing={firstSyncFailing}
            syncNow={syncNow}
            disconnect={disconnect}
          />
        </CardContent>
      </Card>
      {welcome ? (
        <Button asChild variant="link" className="self-start">
          <Link href="/dashboard">Skip for now</Link>
        </Button>
      ) : null}
    </div>
  );
}

function StateBody({
  state,
  lastSynced,
  firstSyncFailing,
  syncNow,
  disconnect,
}: Pick<ConnectionPanelProps, "state" | "lastSynced" | "firstSyncFailing" | "syncNow" | "disconnect">) {
  switch (state) {
    case "not_configured":
      return <p>Google Classroom isn&apos;t set up for this app yet. You can still add tests and assignments yourself.</p>;
    case "not_connected":
      return (
        <>
          <p>
            Connect Google Classroom to bring in your classes, assignments and announcements automatically. We only ask
            to read them, never to change anything.
          </p>
          <Button asChild className="self-start">
            {/* A plain link: the OAuth start is a route handler that redirects to Google. */}
            <a href={CONNECT_HREF}>Connect Google Classroom</a>
          </Button>
          <p className="text-sm text-muted-foreground">
            If your school blocks it, no problem: you can add tests and assignments yourself.
          </p>
        </>
      );
    case "needs_reconnect":
      return (
        <>
          <p>Your Google Classroom connection stopped working. Reconnect to keep your classes up to date.</p>
          <Button asChild className="self-start">
            <a href={CONNECT_HREF}>Reconnect</a>
          </Button>
        </>
      );
    case "connected":
      return <Connected lastSynced={lastSynced} firstSyncFailing={firstSyncFailing} syncNow={syncNow} disconnect={disconnect} />;
  }
}

function statusLine(lastSynced: string | null, firstSyncFailing: boolean): string {
  if (lastSynced) return `Connected. Last synced ${lastSynced}.`;
  return firstSyncFailing ? "Connected. We couldn't sync yet. We'll keep trying." : "Connected. First sync in progress.";
}

function Connected({
  lastSynced,
  firstSyncFailing,
  syncNow,
  disconnect,
}: Pick<ConnectionPanelProps, "lastSynced" | "firstSyncFailing" | "syncNow" | "disconnect">) {
  const [syncing, startSync] = useTransition();
  const [disconnectState, runDisconnect, disconnecting] = useActionState(() => disconnect(), INITIAL_FORM_STATE);
  return (
    <>
      <p>{statusLine(lastSynced, firstSyncFailing)}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={syncing}
          onClick={() =>
            // The server clamps the minimum age (2 min) and refreshes the page when it syncs.
            startSync(async () => {
              let result: SyncNowResult | undefined;
              try {
                result = await syncNow({ minAgeMs: 0 });
              } catch {
                result = undefined; // a network failure reads like a failed sync
              }
              toast(syncToast(result));
            })
          }
        >
          {syncing ? "Syncing\u2026" : "Sync now"}
        </Button>
        <form action={runDisconnect}>
          <Button type="submit" variant="outline" disabled={disconnecting}>
            Disconnect
          </Button>
        </form>
      </div>
      <ErrorText error={disconnectState.error} />
    </>
  );
}
