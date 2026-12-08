import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ChatThread } from "@/components/help/chat-thread";
import { requireStudent } from "@/lib/auth/page-access";
import { helpConfig } from "@/lib/help/config";
import { helpRepo } from "@/lib/help/server";
import type { AssignmentContext } from "@/lib/help/types";
import { isUuid } from "@/lib/ids";

type Params = Promise<{ threadId: string }>;

export default function HelpThreadPage({ params }: { params: Params }) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <HelpThread params={params} />
      </Suspense>
    </main>
  );
}

/**
 * The assignment's own text is missing: no context at all, or an empty body. Classroom materials do not count: the
 * model cannot open them, so the student is asked for a file either way.
 */
const contentMissing = (ctx: AssignmentContext | null) => ctx === null || ctx.body.trim() === "";

async function HelpThread({ params }: { params: Params }) {
  const userId = await requireStudent();
  const { threadId } = await params;
  if (!isUuid(threadId)) notFound();
  const repo = helpRepo();
  const thread = await repo.getThread(userId, threadId);
  if (!thread) notFound();
  const isAssignment = thread.mode !== "tutor";
  const [messages, attachments, context] = await Promise.all([
    repo.listMessages(userId, threadId),
    repo.listAttachments(userId, threadId),
    isAssignment ? repo.assignmentContext(userId, threadId) : Promise.resolve(null),
  ]);

  return (
    <ChatThread
      threadId={thread.id}
      mode={thread.mode}
      title={thread.title}
      initialMessages={messages}
      attachmentCount={attachments.length}
      needsFile={isAssignment && contentMissing(context)}
      aiReady={helpConfig() !== null}
    />
  );
}
