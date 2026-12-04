import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ActivationPoller } from "./activation-poller";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const DELAYED = "Payment received — activation is taking longer than usual. Refresh in a minute.";

test("shows success once status turns premium", async () => {
  const fetchStatus = vi.fn().mockResolvedValueOnce({ premium: false }).mockResolvedValue({ premium: true });
  render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  expect(screen.getByText("Activating Premium…")).toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.getByText("You're Premium! 🎉")).toBeInTheDocument();
});

test("stops polling after success", async () => {
  const fetchStatus = vi.fn().mockResolvedValue({ premium: true });
  render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  const calls = fetchStatus.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(fetchStatus).toHaveBeenCalledTimes(calls);
});

test("after 30 s without activation shows the delayed message and stops polling", async () => {
  const fetchStatus = vi.fn().mockResolvedValue({ premium: false });
  render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  await act(() => vi.advanceTimersByTimeAsync(30_000));
  expect(screen.getByText(DELAYED)).toBeInTheDocument();
  const calls = fetchStatus.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(fetchStatus).toHaveBeenCalledTimes(calls);
});

test("a rejected fetchStatus counts as not-yet and keeps polling", async () => {
  const fetchStatus = vi
    .fn()
    .mockRejectedValueOnce(new Error("network"))
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValue({ premium: true });
  render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  await act(() => vi.advanceTimersByTimeAsync(4000));
  expect(screen.getByText("You're Premium! 🎉")).toBeInTheDocument();
  expect(fetchStatus).toHaveBeenCalledTimes(3);
});

test("clears its timers on unmount", async () => {
  const fetchStatus = vi.fn().mockResolvedValue({ premium: false });
  const { unmount } = render(<ActivationPoller fetchStatus={fetchStatus} intervalMs={2000} timeoutMs={30000} />);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  unmount();
  const calls = fetchStatus.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(60_000));
  expect(fetchStatus).toHaveBeenCalledTimes(calls);
  expect(vi.getTimerCount()).toBe(0);
});
