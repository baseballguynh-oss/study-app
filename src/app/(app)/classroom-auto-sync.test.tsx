import { StrictMode } from "react";
import { render, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const syncNowAction = vi.fn();
vi.mock("./settings/classroom/actions", () => ({ syncNowAction: (...a: unknown[]) => syncNowAction(...a) }));

import { ClassroomAutoSync } from "./classroom-auto-sync";

beforeEach(() => {
  refresh.mockReset();
  syncNowAction.mockReset();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

test("when stale it syncs once with a 30 minute minimum age, then refreshes when synced", async () => {
  syncNowAction.mockResolvedValue({ synced: true });
  const { container } = render(<ClassroomAutoSync stale />);
  expect(container).toBeEmptyDOMElement();
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(syncNowAction).toHaveBeenCalledTimes(1);
  expect(syncNowAction).toHaveBeenCalledWith({ minAgeMs: 30 * 60_000 });
});

test("when fresh it never syncs", async () => {
  syncNowAction.mockResolvedValue({ synced: true });
  render(<ClassroomAutoSync stale={false} />);
  await flush();
  expect(syncNowAction).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

test("does not refresh when nothing was synced", async () => {
  syncNowAction.mockResolvedValue({ synced: false });
  render(<ClassroomAutoSync stale />);
  await waitFor(() => expect(syncNowAction).toHaveBeenCalledTimes(1));
  await flush();
  expect(refresh).not.toHaveBeenCalled();
});

test("runs only once under strict mode double effects and across re-renders", async () => {
  syncNowAction.mockResolvedValue({ synced: true });
  const { rerender } = render(
    <StrictMode>
      <ClassroomAutoSync stale />
    </StrictMode>,
  );
  rerender(
    <StrictMode>
      <ClassroomAutoSync stale />
    </StrictMode>,
  );
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  await flush();
  expect(syncNowAction).toHaveBeenCalledTimes(1);
});

test("a rejected sync is swallowed and does not refresh", async () => {
  syncNowAction.mockRejectedValue(new Error("network"));
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    render(<ClassroomAutoSync stale />);
    await waitFor(() => expect(syncNowAction).toHaveBeenCalledTimes(1));
    await flush();
    expect(refresh).not.toHaveBeenCalled();
    expect(unhandled).not.toHaveBeenCalled();
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});
