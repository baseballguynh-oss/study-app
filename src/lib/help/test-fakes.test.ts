import { describe, expect, it } from "vitest";
import { fakeHelpRepo } from "./test-fakes";
import { HelpRepoError } from "./types";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const att = (n: string) => ({ id: `00000000-0000-4000-a000-00000000000${n}`, mediaType: "image/png" as const, storagePath: `${A}/${n}.png`, sizeBytes: 100 });

describe("fakeHelpRepo follows the HelpRepo database contract", () => {
  it("openAssignmentThread creates once and switches mode, keeping the snapshot title", async () => {
    const repo = fakeHelpRepo();
    const assignment = repo.addAssignment(A, { title: "Essay" });
    const first = await repo.openAssignmentThread(A, assignment, "guide");
    expect(first).toMatchObject({ mode: "guide", title: "Essay", assignmentId: assignment });
    const second = await repo.openAssignmentThread(A, assignment, "answer");
    expect(second).toMatchObject({ id: first?.id, mode: "answer", title: "Essay" });
    expect(await repo.listThreads(A, 10)).toHaveLength(1);
  });

  it("openAssignmentThread returns null for another user's or a missing assignment", async () => {
    const repo = fakeHelpRepo();
    const assignment = repo.addAssignment(B, { title: "Essay" });
    expect(await repo.openAssignmentThread(A, assignment, "guide")).toBeNull();
    expect(await repo.openAssignmentThread(A, "nope", "guide")).toBeNull();
  });

  it("assignmentContext reads body and materials; manual assignments have none; tutor threads have no context", async () => {
    const repo = fakeHelpRepo();
    const materials = [{ title: "Rubric", link: "https://example.com/r" }, { title: "Notes", link: null }];
    const withItem = repo.addAssignment(A, { title: "Lab", courseLabel: "Bio", body: "Write it.", materials });
    const manual = repo.addAssignment(A, { title: "Essay" });
    const t1 = (await repo.openAssignmentThread(A, withItem, "guide"))!;
    const t2 = (await repo.openAssignmentThread(A, manual, "guide"))!;
    expect(await repo.assignmentContext(A, t1.id)).toEqual({
      title: "Lab",
      courseLabel: "Bio",
      dueAt: "2026-12-10T23:59:00.000Z",
      body: "Write it.",
      materials,
    });
    expect(await repo.assignmentContext(A, t2.id)).toMatchObject({ body: "", materials: [], courseLabel: null });
    expect(await repo.assignmentContext(B, t1.id)).toBeNull();
    expect(await repo.assignmentContext(A, (await repo.createTutorThread(A)).id)).toBeNull();
  });

  it("assignmentContext is null after the assignment is deleted, and getThread still returns the snapshot title", async () => {
    const repo = fakeHelpRepo();
    const assignment = repo.addAssignment(A, { title: "Essay" });
    const thread = (await repo.openAssignmentThread(A, assignment, "guide"))!;
    repo.deleteAssignment(assignment);
    expect(await repo.assignmentContext(A, thread.id)).toBeNull();
    expect(await repo.getThread(A, thread.id)).toMatchObject({ title: "Essay", assignmentId: null });
  });

  it("saveExchange orders user before assistant and claims attachments once", async () => {
    const repo = fakeHelpRepo();
    const thread = await repo.createTutorThread(A);
    expect(thread).toMatchObject({ mode: "tutor", title: "Tutor chat" });
    const added = await repo.addAttachment(A, thread.id, att("1"));
    expect(added.messageId).toBeNull();

    const ids = await repo.saveExchange(A, thread.id, { content: "Q" }, { content: "Part", incomplete: true });
    const messages = await repo.listMessages(A, thread.id);
    expect(messages.map((m) => [m.id, m.role, m.content, m.incomplete])).toEqual([
      [ids.userMessageId, "user", "Q", false],
      [ids.assistantMessageId, "assistant", "Part", true],
    ]);
    expect(messages[0].createdAt < messages[1].createdAt).toBe(true);
    expect(messages[0].attachmentIds).toEqual([added.id]);
    expect(messages[1].attachmentIds).toEqual([]);
    expect(await repo.listAttachments(A, thread.id)).toEqual([{ ...added, messageId: ids.userMessageId }]);

    await repo.saveExchange(A, thread.id, { content: "Q2" }, { content: "A2", incomplete: false });
    expect((await repo.listAttachments(A, thread.id))[0].messageId).toBe(ids.userMessageId);
  });

  it("saveExchange and addAttachment on another user's thread throw HelpRepoError", async () => {
    const repo = fakeHelpRepo();
    const thread = await repo.createTutorThread(B);
    await expect(repo.saveExchange(A, thread.id, { content: "x" }, { content: "y", incomplete: false })).rejects.toBeInstanceOf(HelpRepoError);
    await expect(repo.addAttachment(A, thread.id, att("2"))).rejects.toBeInstanceOf(HelpRepoError);
    expect(await repo.listMessages(B, thread.id)).toEqual([]);
    expect(await repo.getThread(A, thread.id)).toBeNull();
  });

  it("listThreads is newest first (a saved exchange bumps updatedAt) and honours the limit", async () => {
    const repo = fakeHelpRepo();
    const t1 = await repo.createTutorThread(A);
    const t2 = await repo.createTutorThread(A);
    const t3 = await repo.createTutorThread(A);
    await repo.createTutorThread(B);
    expect((await repo.listThreads(A, 10)).map((t) => t.id)).toEqual([t3.id, t2.id, t1.id]);
    await repo.saveExchange(A, t1.id, { content: "hi" }, { content: "yo", incomplete: false });
    expect((await repo.listThreads(A, 10)).map((t) => t.id)).toEqual([t1.id, t3.id, t2.id]);
    expect(await repo.listThreads(A, 2)).toHaveLength(2);
  });
});
