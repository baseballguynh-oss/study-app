export type HelpMode = "guide" | "answer" | "tutor";

export type UploadMediaType = "application/pdf" | "image/png" | "image/jpeg" | "image/webp" | "image/gif";

export type HelpThread = {
  id: string;
  mode: HelpMode;
  title: string;
  assignmentId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type HelpMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  incomplete: boolean;
  createdAt: string;
  attachmentIds: string[];
};

export type HelpAttachment = {
  id: string;
  mediaType: UploadMediaType;
  storagePath: string;
  sizeBytes: number;
  messageId: string | null;
};

export type AssignmentContext = {
  title: string;
  courseLabel: string | null;
  dueAt: string;
  body: string;
  materials: { title: string; link: string | null }[];
};

export interface HelpRepo {
  /** The student's thread for an assignment; created when missing; mode set to `mode`. Null if the assignment is not theirs. */
  openAssignmentThread(userId: string, assignmentId: string, mode: "guide" | "answer"): Promise<HelpThread | null>;
  createTutorThread(userId: string): Promise<HelpThread>; // title "Tutor chat"
  getThread(userId: string, threadId: string): Promise<HelpThread | null>;
  listThreads(userId: string, limit: number): Promise<HelpThread[]>; // updatedAt desc
  listMessages(userId: string, threadId: string): Promise<HelpMessage[]>; // createdAt asc
  /** Null when the thread has no assignment or it is gone. Body and materials come from the linked classroom_item; manual assignments have body "" and no materials. */
  assignmentContext(userId: string, threadId: string): Promise<AssignmentContext | null>;
  listAttachments(userId: string, threadId: string): Promise<HelpAttachment[]>;
  addAttachment(userId: string, threadId: string, a: Omit<HelpAttachment, "messageId">): Promise<HelpAttachment>;
  /** Saves the user message (claiming unclaimed attachments) and the assistant reply in one transaction-like RPC; bumps thread.updatedAt. */
  saveExchange(
    userId: string,
    threadId: string,
    user: { content: string },
    assistant: { content: string; incomplete: boolean },
  ): Promise<{ userMessageId: string; assistantMessageId: string }>;
}

/** Any database failure. Carries the Postgres code on `.code`; the message never includes student text. */
export class HelpRepoError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "HelpRepoError";
  }
}

export type HelpEvent =
  | { type: "text"; text: string }
  | { type: "end"; stopReason: string | null; inputTokens: number; outputTokens: number };

export interface HelpModel {
  stream(req: import("./model-input").ModelRequest, signal: AbortSignal): AsyncIterable<HelpEvent>;
}

/** Private file storage for help uploads (bucket "help-uploads"), reached only by the service role. */
export interface HelpFileStore {
  put(path: string, bytes: Uint8Array, mediaType: UploadMediaType): Promise<void>;
  get(path: string): Promise<Uint8Array>;
  remove(paths: string[]): Promise<void>;
}

/** A model failure reduced to a code; never carries model or student text. */
export class HelpModelError extends Error {
  constructor(public code: "RATE_LIMITED" | "OVERLOADED" | "API_ERROR" | "TIMEOUT") {
    super(code);
    this.name = "HelpModelError";
  }
}
