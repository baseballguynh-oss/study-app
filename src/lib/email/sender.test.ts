import { afterEach, expect, test, vi } from "vitest";
import { consoleSender, memorySender } from "./sender";

afterEach(() => vi.restoreAllMocks());

test("consoleSender logs only to and subject, never the body", async () => {
  const spy = vi.spyOn(console, "info").mockImplementation(() => {});
  await consoleSender().send({ to: "mom@x.com", subject: "Hi", text: "secret https://app/pay/TOKEN" });
  expect(spy).toHaveBeenCalledTimes(1);
  const logged = JSON.stringify(spy.mock.calls);
  expect(logged).toContain("mom@x.com");
  expect(logged).toContain("Hi");
  expect(logged).not.toContain("TOKEN");
  expect(logged).not.toContain("secret");
});

test("memorySender records messages", async () => {
  const m = memorySender();
  await m.send({ to: "a@b.com", subject: "s", text: "t" });
  expect(m.sent).toEqual([{ to: "a@b.com", subject: "s", text: "t" }]);
});
