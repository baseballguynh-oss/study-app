"use client";

import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pickInitialTimezone, timezoneOptions } from "@/lib/profile/timezone";
import { saveOnboarding, type OnboardingState } from "./actions";

export function OnboardingForm() {
  const [state, action, pending] = useActionState<OnboardingState, FormData>(saveOnboarding, { error: null });
  // Both start empty so the prerendered HTML bakes in nothing from the build machine; filled from the browser after mount.
  const [zones, setZones] = useState<string[]>([]);
  const [timezone, setTimezone] = useState("");
  useEffect(() => {
    const list = Intl.supportedValuesOf("timeZone");
    const initial = pickInitialTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone, list);
    const all = timezoneOptions(list, initial);
    /* eslint-disable react-hooks/set-state-in-effect -- browser-only values, must be read after mount */
    setZones(all);
    setTimezone(initial);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  return (
    <form action={action} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="displayName">Display name</Label>
        <Input id="displayName" name="displayName" autoComplete="nickname" maxLength={60} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="timezone">Time zone</Label>
        <select
          id="timezone"
          name="timezone"
          value={timezone}
          onChange={(e) => setTimezone(e.target.value)}
          className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
        >
          {timezone ? null : <option value="">Detecting...</option>}
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <input id="ageConfirmed" name="ageConfirmed" type="checkbox" className="size-4" />
        <Label htmlFor="ageConfirmed">I am 13 or older</Label>
      </div>
      <p className="text-sm text-muted-foreground">You must be 13 or older to use Study App.</p>
      {state.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      <Button type="submit" disabled={pending || !timezone}>
        Continue
      </Button>
    </form>
  );
}
