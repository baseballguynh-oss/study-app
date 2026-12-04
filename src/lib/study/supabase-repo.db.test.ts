import type { SupabaseClient } from "@supabase/supabase-js";
import type pg from "pg";
import { afterEach, beforeEach, expect, test } from "vitest";
import { asService, asUser, freshDb, insertUser, resetRole } from "../../../test/db/helpers";
import { gradeCard } from "./scheduler";
import { supabaseStudyRepo, type RecordReviewRpc } from "./supabase-repo";
import type { CardSchedule } from "./types";

// There is no PostgREST here, so the rpc function is a stub that runs the same function, with the same
// named arguments, against the real database as the service role. That pins the repo's JSON keys to what
// record_review actually reads.

let db: pg.Client;
let a: string;
let b: string;
beforeEach(async () => {
  db = await freshDb();
  a = await insertUser(db);
  b = await insertUser(db);
});
afterEach(async () => {
  await db.end();
});

type RpcCall = { name: string; args: Record<string, unknown> };

function rpcStub(calls: RpcCall[]): RecordReviewRpc {
  const name = "record_review";
  return async (typed) => {
      const args: Record<string, unknown> = typed;
      calls.push({ name, args });
      try {
        if (!/^[a-z_]+$/.test(name) || !Object.keys(args).every((k) => /^[a-z_]+$/.test(k))) throw new Error("bad name");
        const keys = Object.keys(args);
        const named = keys.map((k, i) => `${k} => $${i + 1}`).join(", ");
        const values = keys.map((k) => (typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
        await asService(db);
        const { rows } = await db.query(`select public.${name}(${named}) as result`, values);
        return { data: rows[0].result, error: null };
      } catch (e) {
        const err = e as { message: string; code?: string };
        return { data: null, error: { message: err.message, code: err.code } };
      }
  };
}

async function seedCard(owner: string): Promise<string> {
  await asUser(db, owner);
  const deck = await db.query<{ id: string }>("insert into decks(user_id,title) values ($1,'Bio') returning id", [owner]);
  const card = await db.query<{ id: string }>(
    "insert into cards(deck_id,user_id,front,back) values ($1,$2,'Q','A') returning id",
    [deck.rows[0].id, owner],
  );
  await resetRole(db);
  return card.rows[0].id;
}

const NOW = new Date("2030-01-01T00:00:00.000Z");
const fresh: CardSchedule = {
  due: NOW.toISOString(),
  stability: 0,
  difficulty: 0,
  scheduledDays: 0,
  learningSteps: 0,
  reps: 0,
  lapses: 0,
  state: 0,
  lastReview: null,
};

async function stored(card: string) {
  await resetRole(db);
  const c = await db.query("select * from cards where id = $1", [card]);
  const l = await db.query("select * from review_logs where card_id = $1", [card]);
  return { card: c.rows[0], logs: l.rows };
}

test("recordReview sends the keys record_review reads, applies the grade once, then reports stale", async () => {
  const cardId = await seedCard(a);
  const { next, log } = gradeCard(fresh, 3, NOW);
  const calls: RpcCall[] = [];
  const repo = supabaseStudyRepo({} as SupabaseClient, rpcStub(calls));

  expect(await repo.recordReview(a, cardId, 0, next, log)).toBe("recorded");
  expect(await repo.recordReview(a, cardId, 0, next, log)).toBe("stale");

  expect(calls).toHaveLength(2);
  expect(calls.every((c) => c.name === "record_review" && c.args.p_user === a && c.args.p_card === cardId)).toBe(true);
  expect(Object.keys(calls[0].args).sort()).toEqual(["p_card", "p_expected_reps", "p_log", "p_next", "p_user"]);

  const { card, logs } = await stored(cardId);
  expect(new Date(card.due).toISOString()).toBe(next.due);
  expect(card.stability).toBe(next.stability);
  expect(card.difficulty).toBe(next.difficulty);
  expect(card.scheduled_days).toBe(next.scheduledDays);
  expect(card.learning_steps).toBe(next.learningSteps);
  expect(card.reps).toBe(next.reps);
  expect(card.lapses).toBe(next.lapses);
  expect(card.state).toBe(next.state);
  expect(new Date(card.last_review).toISOString()).toBe(next.lastReview);

  expect(logs).toHaveLength(1); // the stale call wrote nothing
  expect(logs[0].user_id).toBe(a);
  expect(logs[0].rating).toBe(log.rating);
  expect(logs[0].state).toBe(log.state);
  expect(new Date(logs[0].due).toISOString()).toBe(log.due);
  expect(logs[0].stability).toBe(log.stability);
  expect(logs[0].difficulty).toBe(log.difficulty);
  expect(logs[0].scheduled_days).toBe(log.scheduledDays);
  expect(logs[0].learning_steps).toBe(log.learningSteps);
  expect(new Date(logs[0].reviewed_at).toISOString()).toBe(log.reviewedAt);
});

test("recordReview for another student's card is not_found and writes nothing", async () => {
  const cardId = await seedCard(a);
  const { next, log } = gradeCard(fresh, 3, NOW);
  const calls: RpcCall[] = [];
  const repo = supabaseStudyRepo({} as SupabaseClient, rpcStub(calls));

  expect(await repo.recordReview(b, cardId, 0, next, log)).toBe("not_found");
  expect(calls[0].args.p_user).toBe(b);

  const { card, logs } = await stored(cardId);
  expect(card.reps).toBe(0);
  expect(card.state).toBe(0);
  expect(logs).toHaveLength(0);
});
