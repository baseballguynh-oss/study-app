import type { SupabaseClient } from "@supabase/supabase-js";
import { iso } from "@/lib/supabase/errors";
import {
  HelpRepoError,
  type AssignmentContext,
  type HelpAttachment,
  type HelpMessage,
  type HelpMode,
  type HelpRepo,
  type HelpThread,
  type UploadMediaType,
} from "./types";

type ThreadRow = {
  id: string;
  mode: HelpMode;
  title: string;
  assignment_id: string | null;
  created_at: string;
  updated_at: string;
};
type MessageRow = { id: string; role: "user" | "assistant"; content: string; incomplete: boolean; created_at: string };
type AttachmentRow = {
  id: string;
  media_type: UploadMediaType;
  storage_path: string;
  size_bytes: number;
  message_id: string | null;
};
type AssignmentRow = { title: string; course_label: string | null; due_at: string; source_item_id: string | null };
type ItemRow = { body: string; materials: unknown };

const THREAD_COLUMNS = "id, mode, title, assignment_id, created_at, updated_at";
const MESSAGE_COLUMNS = "id, role, content, incomplete, created_at";
const ATTACHMENT_COLUMNS = "id, media_type, storage_path, size_bytes, message_id";

const toThread = (r: ThreadRow): HelpThread => ({
  id: r.id,
  mode: r.mode,
  title: r.title,
  assignmentId: r.assignment_id,
  createdAt: iso(r.created_at),
  updatedAt: iso(r.updated_at),
});
const toAttachment = (r: AttachmentRow): HelpAttachment => ({
  id: r.id,
  mediaType: r.media_type,
  storagePath: r.storage_path,
  sizeBytes: r.size_bytes,
  messageId: r.message_id,
});

function toMaterials(raw: unknown): AssignmentContext["materials"] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m: unknown) => {
    const r = m as { title?: unknown; link?: unknown } | null;
    if (!r || typeof r.title !== "string") return [];
    return [{ title: r.title, link: typeof r.link === "string" ? r.link : null }];
  });
}

/**
 * Homework-help persistence as the service role (RLS does not apply): every read and write is scoped to the given
 * user, and the multi-row rules live in service_role-only functions (20261207000002_help_exchange.sql). Any database
 * error becomes a HelpRepoError that carries only the Postgres code, never the message (it can echo student text).
 */
export function supabaseHelpRepo(admin: SupabaseClient): HelpRepo {
  const fail = (what: string, error: { code?: string }): never => {
    throw new HelpRepoError(`${what} failed${error.code ? ` (${error.code})` : ""}`, error.code);
  };
  const unwrap = <T>(res: { data: T | null; error: { code?: string } | null }, what: string): T | null => {
    if (res.error) fail(what, res.error);
    return res.data;
  };

  const getThread: HelpRepo["getThread"] = async (userId, threadId) => {
    const data = unwrap<ThreadRow>(
      await admin.from("chat_threads").select(THREAD_COLUMNS).eq("id", threadId).eq("user_id", userId).maybeSingle(),
      "getThread",
    );
    return data ? toThread(data) : null;
  };

  return {
    async openAssignmentThread(userId, assignmentId, mode) {
      const rows = unwrap<ThreadRow[]>(
        await admin.rpc("open_help_thread", { p_user: userId, p_assignment: assignmentId, p_mode: mode }),
        "openAssignmentThread",
      );
      return rows && rows.length > 0 ? toThread(rows[0]) : null;
    },
    async createTutorThread(userId) {
      const data = unwrap<ThreadRow>(
        await admin
          .from("chat_threads")
          .insert({ user_id: userId, mode: "tutor", title: "Tutor chat" })
          .select(THREAD_COLUMNS)
          .single(),
        "createTutorThread",
      );
      return toThread(data as ThreadRow);
    },
    getThread,
    async listThreads(userId, limit) {
      const rows = unwrap<ThreadRow[]>(
        await admin
          .from("chat_threads")
          .select(THREAD_COLUMNS)
          .eq("user_id", userId)
          .order("updated_at", { ascending: false })
          .limit(limit),
        "listThreads",
      );
      return (rows ?? []).map(toThread);
    },
    async listMessages(userId, threadId) {
      const messages = unwrap<MessageRow[]>(
        await admin
          .from("chat_messages")
          .select(MESSAGE_COLUMNS)
          .eq("thread_id", threadId)
          .eq("user_id", userId)
          .order("created_at", { ascending: true }),
        "listMessages",
      );
      const attachments = unwrap<{ id: string; message_id: string | null }[]>(
        await admin.from("chat_attachments").select("id, message_id").eq("thread_id", threadId).eq("user_id", userId),
        "listMessages",
      );
      return (messages ?? []).map(
        (m): HelpMessage => ({
          id: m.id,
          role: m.role,
          content: m.content,
          incomplete: m.incomplete,
          createdAt: iso(m.created_at),
          attachmentIds: (attachments ?? []).filter((a) => a.message_id === m.id).map((a) => a.id),
        }),
      );
    },
    async assignmentContext(userId, threadId) {
      const thread = unwrap<{ assignment_id: string | null }>(
        await admin.from("chat_threads").select("assignment_id").eq("id", threadId).eq("user_id", userId).maybeSingle(),
        "assignmentContext",
      );
      if (!thread?.assignment_id) return null;
      const assignment = unwrap<AssignmentRow>(
        await admin
          .from("assignments")
          .select("title, course_label, due_at, source_item_id")
          .eq("id", thread.assignment_id)
          .eq("user_id", userId)
          .maybeSingle(),
        "assignmentContext",
      );
      if (!assignment) return null;
      let item: ItemRow | null = null;
      if (assignment.source_item_id) {
        item = unwrap<ItemRow>(
          await admin
            .from("classroom_items")
            .select("body, materials")
            .eq("id", assignment.source_item_id)
            .eq("user_id", userId)
            .maybeSingle(),
          "assignmentContext",
        );
      }
      return {
        title: assignment.title,
        courseLabel: assignment.course_label,
        dueAt: iso(assignment.due_at),
        body: item?.body ?? "",
        materials: toMaterials(item?.materials),
      };
    },
    async listAttachments(userId, threadId) {
      const rows = unwrap<AttachmentRow[]>(
        await admin
          .from("chat_attachments")
          .select(ATTACHMENT_COLUMNS)
          .eq("thread_id", threadId)
          .eq("user_id", userId)
          .order("created_at", { ascending: true }),
        "listAttachments",
      );
      return (rows ?? []).map(toAttachment);
    },
    async addAttachment(userId, threadId, a) {
      if (!(await getThread(userId, threadId))) throw new HelpRepoError("addAttachment failed: thread not found", "P0002");
      const data = unwrap<AttachmentRow>(
        await admin
          .from("chat_attachments")
          .insert({
            id: a.id,
            thread_id: threadId,
            user_id: userId,
            media_type: a.mediaType,
            storage_path: a.storagePath,
            size_bytes: a.sizeBytes,
          })
          .select(ATTACHMENT_COLUMNS)
          .single(),
        "addAttachment",
      );
      return toAttachment(data as AttachmentRow);
    },
    async saveExchange(userId, threadId, user, assistant) {
      const rows = unwrap<{ user_message_id: string; assistant_message_id: string }[]>(
        await admin.rpc("save_help_exchange", {
          p_user: userId,
          p_thread: threadId,
          p_user_text: user.content,
          p_assistant_text: assistant.content,
          p_incomplete: assistant.incomplete,
        }),
        "saveExchange",
      );
      const row = rows?.[0];
      if (!row) throw new HelpRepoError("saveExchange failed: no result");
      return { userMessageId: row.user_message_id, assistantMessageId: row.assistant_message_id };
    },
  };
}
