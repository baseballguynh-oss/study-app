import type { ModelRequest } from "./model-input";
import {
  HelpModelError,
  HelpRepoError,
  type AssignmentContext,
  type HelpAttachment,
  type HelpEvent,
  type HelpFileStore,
  type HelpMessage,
  type HelpModel,
  type HelpRepo,
  type HelpThread,
} from "./types";

export type FakeAssignmentSeed = {
  title: string;
  courseLabel?: string | null;
  dueAt?: string;
  body?: string;
  materials?: AssignmentContext["materials"];
};

export type FakeHelpRepo = HelpRepo & {
  /** Seeds an assignment owned by `userId`; returns its id. */
  addAssignment(userId: string, seed: FakeAssignmentSeed): string;
  /** Deletes the assignment; threads keep their snapshot title and lose the link. */
  deleteAssignment(assignmentId: string): void;
};

type Thread = HelpThread & { userId: string };
type Message = HelpMessage & { threadId: string; userId: string };
type Attachment = HelpAttachment & { threadId: string; userId: string };
type Assignment = Required<FakeAssignmentSeed> & { id: string; userId: string };

/** In-memory HelpRepo that follows the database rules (ownership, snapshot titles, ordering, claiming). */
export function fakeHelpRepo(): FakeHelpRepo {
  const threads: Thread[] = [];
  const messages: Message[] = [];
  const attachments: Attachment[] = [];
  const assignments: Assignment[] = [];
  let seq = 0;
  let clock = Date.UTC(2026, 11, 7, 12, 0, 0);
  const nextId = () => `00000000-0000-4000-9000-${String(++seq).padStart(12, "0")}`;
  // Every write moves the clock, so createdAt/updatedAt order matches write order.
  const tick = () => new Date((clock += 1000)).toISOString();
  const own = (userId: string, threadId: string) => threads.find((t) => t.id === threadId && t.userId === userId);
  const publicThread = (t: Thread): HelpThread => ({
    id: t.id,
    mode: t.mode,
    title: t.title,
    assignmentId: t.assignmentId,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  });
  const publicAttachment = (a: Attachment): HelpAttachment => ({
    id: a.id,
    mediaType: a.mediaType,
    storagePath: a.storagePath,
    sizeBytes: a.sizeBytes,
    messageId: a.messageId,
  });

  return {
    addAssignment(userId, seed) {
      const id = nextId();
      assignments.push({
        id,
        userId,
        title: seed.title,
        courseLabel: seed.courseLabel ?? null,
        dueAt: seed.dueAt ?? "2026-12-10T23:59:00.000Z",
        body: seed.body ?? "",
        materials: seed.materials ?? [],
      });
      return id;
    },
    deleteAssignment(assignmentId) {
      const i = assignments.findIndex((a) => a.id === assignmentId);
      if (i >= 0) assignments.splice(i, 1);
      for (const t of threads) if (t.assignmentId === assignmentId) t.assignmentId = null;
    },

    async openAssignmentThread(userId, assignmentId, mode) {
      const assignment = assignments.find((a) => a.id === assignmentId && a.userId === userId);
      if (!assignment) return null;
      let thread = threads.find((t) => t.userId === userId && t.assignmentId === assignmentId);
      if (thread) {
        thread.mode = mode;
        thread.updatedAt = tick();
      } else {
        const now = tick();
        thread = { id: nextId(), userId, assignmentId, mode, title: assignment.title, createdAt: now, updatedAt: now };
        threads.push(thread);
      }
      return publicThread(thread);
    },
    async createTutorThread(userId) {
      const now = tick();
      const thread: Thread = {
        id: nextId(),
        userId,
        assignmentId: null,
        mode: "tutor",
        title: "Tutor chat",
        createdAt: now,
        updatedAt: now,
      };
      threads.push(thread);
      return publicThread(thread);
    },
    async getThread(userId, threadId) {
      const t = own(userId, threadId);
      return t ? publicThread(t) : null;
    },
    async listThreads(userId, limit) {
      return threads
        .filter((t) => t.userId === userId)
        .sort((x, y) => (x.updatedAt < y.updatedAt ? 1 : x.updatedAt > y.updatedAt ? -1 : 0))
        .slice(0, limit)
        .map(publicThread);
    },
    async listMessages(userId, threadId) {
      return messages
        .filter((m) => m.threadId === threadId && m.userId === userId)
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          incomplete: m.incomplete,
          createdAt: m.createdAt,
          attachmentIds: attachments.filter((a) => a.messageId === m.id).map((a) => a.id),
        }));
    },
    async assignmentContext(userId, threadId) {
      const t = own(userId, threadId);
      const a = t?.assignmentId ? assignments.find((x) => x.id === t.assignmentId && x.userId === userId) : undefined;
      if (!a) return null;
      return {
        title: a.title,
        courseLabel: a.courseLabel,
        dueAt: a.dueAt,
        body: a.body,
        materials: a.materials.map((m) => ({ ...m })),
      };
    },
    async listAttachments(userId, threadId) {
      return attachments.filter((a) => a.threadId === threadId && a.userId === userId).map(publicAttachment);
    },
    async addAttachment(userId, threadId, a) {
      if (!own(userId, threadId)) throw new HelpRepoError("addAttachment failed: thread not found", "P0002");
      if (attachments.some((x) => x.storagePath === a.storagePath || x.id === a.id)) {
        throw new HelpRepoError("addAttachment failed (23505)", "23505");
      }
      const row: Attachment = { ...a, messageId: null, threadId, userId };
      attachments.push(row);
      return publicAttachment(row);
    },
    async saveExchange(userId, threadId, user, assistant) {
      const thread = own(userId, threadId);
      if (!thread) throw new HelpRepoError("saveExchange failed (P0002)", "P0002");
      const userMessageId = nextId();
      const assistantMessageId = nextId();
      messages.push(
        { id: userMessageId, threadId, userId, role: "user", content: user.content, incomplete: false, createdAt: tick(), attachmentIds: [] },
        {
          id: assistantMessageId,
          threadId,
          userId,
          role: "assistant",
          content: assistant.content,
          incomplete: assistant.incomplete,
          createdAt: tick(),
          attachmentIds: [],
        },
      );
      for (const a of attachments) if (a.threadId === threadId && a.userId === userId && a.messageId === null) a.messageId = userMessageId;
      thread.updatedAt = tick();
      return { userMessageId, assistantMessageId };
    },
  };
}

/** One scripted model step: an event to yield, an error to throw, or a side effect (e.g. aborting the request). */
export type FakeModelStep =
  | HelpEvent
  | { type: "throw"; error: unknown }
  | { type: "call"; fn: () => void }
  | { type: "hang" }; // waits until the signal aborts

export type FakeHelpModel = HelpModel & { calls: number; requests: ModelRequest[] };

/**
 * Scripted HelpModel. Like the SDK, it throws HelpModelError("API_ERROR") as soon as the signal is aborted.
 * Defaults to one text event and an end_turn.
 */
export function fakeHelpModel(steps?: FakeModelStep[]): FakeHelpModel {
  const script: FakeModelStep[] = steps ?? [
    { type: "text", text: "Let's start." },
    { type: "end", stopReason: "end_turn", inputTokens: 100, outputTokens: 10 },
  ];
  const model: FakeHelpModel = {
    calls: 0,
    requests: [],
    async *stream(req, signal) {
      model.calls++;
      model.requests.push(req);
      for (const step of script) {
        if (signal.aborted) throw new HelpModelError("API_ERROR");
        if (step.type === "throw") throw step.error;
        if (step.type === "hang") {
          await new Promise<void>((resolve) => {
            if (signal.aborted) resolve();
            else signal.addEventListener("abort", () => resolve(), { once: true });
          });
          throw new HelpModelError("API_ERROR");
        }
        if (step.type === "call") step.fn();
        else yield step;
      }
      if (signal.aborted) throw new HelpModelError("API_ERROR");
    },
  };
  return model;
}

export type FakeFileStore = HelpFileStore & { objects: Map<string, Uint8Array>; failPut: boolean };

/** In-memory HelpFileStore. `get` of a missing path throws, like a missing Storage object; `failPut` makes `put` throw. */
export function fakeFileStore(): FakeFileStore {
  const objects = new Map<string, Uint8Array>();
  const store: FakeFileStore = {
    objects,
    failPut: false,
    async put(path, bytes) {
      if (store.failPut) throw new Error("storage down");
      objects.set(path, bytes);
    },
    async get(path) {
      const bytes = objects.get(path);
      if (!bytes) throw new Error("object not found");
      return bytes;
    },
    async remove(paths) {
      for (const p of paths) objects.delete(p);
    },
  };
  return store;
}
