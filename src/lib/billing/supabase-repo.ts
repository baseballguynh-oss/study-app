import type { SupabaseClient } from "@supabase/supabase-js";
import type { BillingRepo, ParentLink, ParentLinkKind, SubscriptionRow } from "./types";

type DbRow = {
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  status: string | null;
  price_id: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  payer_email: string | null;
  duplicate_subscription_ids: string[];
};

const COLUMNS =
  "user_id, stripe_customer_id, stripe_subscription_id, status, price_id, current_period_end, cancel_at_period_end, payer_email, duplicate_subscription_ids";

function fromDb(r: DbRow): SubscriptionRow {
  return {
    userId: r.user_id,
    stripeCustomerId: r.stripe_customer_id,
    stripeSubscriptionId: r.stripe_subscription_id,
    status: r.status,
    priceId: r.price_id,
    currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end) : null,
    cancelAtPeriodEnd: r.cancel_at_period_end,
    payerEmail: r.payer_email,
    duplicateSubscriptionIds: r.duplicate_subscription_ids,
  };
}

type LinkRow = {
  id: string;
  user_id: string;
  kind: ParentLinkKind;
  token_hash: string;
  parent_email: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
};

const LINK_COLUMNS = "id, user_id, kind, token_hash, parent_email, expires_at, used_at, created_at";

function linkFromDb(r: LinkRow): ParentLink {
  return {
    id: r.id,
    userId: r.user_id,
    kind: r.kind,
    tokenHash: r.token_hash,
    parentEmail: r.parent_email,
    expiresAt: new Date(r.expires_at),
    usedAt: r.used_at ? new Date(r.used_at) : null,
    createdAt: new Date(r.created_at),
  };
}

function check(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what} failed: ${error.message}`);
}

/** Billing persistence through the service-role client. Every database error throws (fail closed). */
export function supabaseBillingRepo(admin: SupabaseClient): BillingRepo {
  const upsert = async (userId: string, fields: Record<string, unknown>, what: string) => {
    const { error } = await admin
      .from("subscriptions")
      .upsert({ user_id: userId, ...fields, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
    check(error, what);
  };

  return {
    async getSubscription(userId) {
      const { data, error } = await admin.from("subscriptions").select(COLUMNS).eq("user_id", userId).maybeSingle();
      check(error, "getSubscription");
      return data ? fromDb(data as DbRow) : null;
    },
    async getCustomerId(userId) {
      const { data, error } = await admin
        .from("subscriptions")
        .select("stripe_customer_id")
        .eq("user_id", userId)
        .maybeSingle();
      check(error, "getCustomerId");
      return (data?.stripe_customer_id as string | null | undefined) ?? null;
    },
    async setCustomerId(userId, customerId) {
      await upsert(userId, { stripe_customer_id: customerId }, "setCustomerId");
    },
    async findUserByCustomer(customerId) {
      const { data, error } = await admin
        .from("subscriptions")
        .select("user_id")
        .eq("stripe_customer_id", customerId)
        .maybeSingle();
      check(error, "findUserByCustomer");
      return (data?.user_id as string | undefined) ?? null;
    },
    async writeSubscription(userId, snap) {
      await upsert(
        userId,
        {
          stripe_customer_id: snap.customerId,
          stripe_subscription_id: snap.id,
          status: snap.status,
          price_id: snap.priceId,
          current_period_end: snap.currentPeriodEnd?.toISOString() ?? null,
          cancel_at_period_end: snap.cancelAtPeriodEnd,
        },
        "writeSubscription",
      );
    },
    async addDuplicate(userId, subscriptionId) {
      const { error } = await admin.rpc("add_duplicate_subscription", { p_user: userId, p_sub: subscriptionId });
      check(error, "addDuplicate");
    },
    async removeDuplicate(userId, subscriptionId) {
      const { error } = await admin.rpc("remove_duplicate_subscription", { p_user: userId, p_sub: subscriptionId });
      check(error, "removeDuplicate");
    },
    async setPayerEmail(userId, email) {
      await upsert(userId, { payer_email: email }, "setPayerEmail");
    },
    async claimEvent(id, type) {
      const { data, error } = await admin
        .from("stripe_events")
        .upsert({ event_id: id, type }, { onConflict: "event_id", ignoreDuplicates: true })
        .select("event_id");
      check(error, "claimEvent");
      return (data?.length ?? 0) > 0;
    },
    async releaseEvent(id) {
      const { error } = await admin.from("stripe_events").delete().eq("event_id", id);
      check(error, "releaseEvent");
    },
    async createParentLink(a) {
      const { data, error } = await admin
        .from("parent_links")
        .insert({
          user_id: a.userId,
          kind: a.kind,
          token_hash: a.tokenHash,
          parent_email: a.parentEmail,
          expires_at: a.expiresAt.toISOString(),
        })
        .select("id")
        .single();
      check(error, "createParentLink");
      return data!.id as string;
    },
    async findParentLinkByHash(hash) {
      const { data, error } = await admin.from("parent_links").select(LINK_COLUMNS).eq("token_hash", hash).maybeSingle();
      check(error, "findParentLinkByHash");
      return data ? linkFromDb(data as LinkRow) : null;
    },
    async getParentLink(id) {
      const { data, error } = await admin.from("parent_links").select(LINK_COLUMNS).eq("id", id).maybeSingle();
      check(error, "getParentLink");
      return data ? linkFromDb(data as LinkRow) : null;
    },
    async markParentLinkUsed(id, at) {
      const { data, error } = await admin
        .from("parent_links")
        .update({ used_at: at.toISOString() })
        .eq("id", id)
        .is("used_at", null)
        .select("id");
      check(error, "markParentLinkUsed");
      return (data?.length ?? 0) > 0;
    },
    async createPayLinkIfAllowed(a) {
      const { data, error } = await admin.rpc("create_pay_link_if_allowed", {
        p_user: a.userId,
        p_token_hash: a.tokenHash,
        p_parent_email: a.parentEmail,
        p_expires_at: a.expiresAt.toISOString(),
        p_since: a.since.toISOString(),
        p_limit: a.limit,
      });
      check(error, "createPayLinkIfAllowed");
      return (data as string | null) ?? null;
    },
  };
}
