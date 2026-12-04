import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, test } from "vitest";
import { completeOnboarding } from "./save-onboarding";

type Row = {
  id: string;
  display_name: string | null;
  timezone: string | null;
  age_confirmed_at: string | null;
  onboarded_at: string | null;
};

/**
 * A tiny in-memory stand-in for `admin.from("profiles").update(..).eq(..).is(..).select(..)` that applies the
 * eq/is filters like PostgREST, so a missing `.is("onboarded_at", null)` shows up as an overwrite.
 */
function fakeAdmin(rows: Row[], opts: { error?: boolean } = {}) {
  const calls: string[] = [];
  const admin = {
    from(table: string) {
      calls.push(`from:${table}`);
      let patch: Partial<Row> = {};
      const filters: Array<(r: Row) => boolean> = [];
      const builder = {
        update(p: Partial<Row>) {
          patch = p;
          return builder;
        },
        eq(col: keyof Row, v: unknown) {
          calls.push(`eq:${String(col)}`);
          filters.push((r) => r[col] === v);
          return builder;
        },
        is(col: keyof Row, v: null) {
          calls.push(`is:${String(col)}`);
          filters.push((r) => r[col] === v);
          return builder;
        },
        select() {
          return builder;
        },
        then(resolve: (r: { data: { id: string }[] | null; error: { message: string } | null }) => unknown) {
          if (opts.error) return Promise.resolve(resolve({ data: null, error: { message: "db down" } }));
          const hit = rows.filter((r) => filters.every((f) => f(r)));
          for (const r of hit) Object.assign(r, patch);
          return Promise.resolve(resolve({ data: hit.map((r) => ({ id: r.id })), error: null }));
        },
      };
      return builder;
    },
  };
  return { admin: admin as unknown as SupabaseClient, calls };
}

const value = { displayName: "Sam", timezone: "America/New_York" };
const NOW = new Date("2026-12-03T12:00:00Z");

test("first run: saves the profile and stamps age_confirmed_at / onboarded_at", async () => {
  const rows: Row[] = [{ id: "u1", display_name: null, timezone: null, age_confirmed_at: null, onboarded_at: null }];
  const { admin, calls } = fakeAdmin(rows);
  expect(await completeOnboarding(admin, "u1", value, NOW)).toBe("saved");
  expect(rows[0]).toEqual({
    id: "u1",
    display_name: "Sam",
    timezone: "America/New_York",
    age_confirmed_at: NOW.toISOString(),
    onboarded_at: NOW.toISOString(),
  });
  expect(calls).toContain("is:onboarded_at");
});

test("re-run when already onboarded: nothing is overwritten, original age_confirmed_at kept", async () => {
  const original = "2026-11-01T09:00:00.000Z";
  const rows: Row[] = [
    { id: "u1", display_name: "Sam", timezone: "America/Chicago", age_confirmed_at: original, onboarded_at: original },
  ];
  const { admin } = fakeAdmin(rows);
  expect(await completeOnboarding(admin, "u1", { displayName: "Other", timezone: "Asia/Tokyo" }, NOW)).toBe(
    "already_onboarded",
  );
  expect(rows[0]).toEqual({
    id: "u1",
    display_name: "Sam",
    timezone: "America/Chicago",
    age_confirmed_at: original,
    onboarded_at: original,
  });
});

test("database error: reports error", async () => {
  const { admin } = fakeAdmin([], { error: true });
  expect(await completeOnboarding(admin, "u1", value, NOW)).toBe("error");
});
