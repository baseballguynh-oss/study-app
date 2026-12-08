import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { PaywallProvider, usePaywallFetch } from "./client";

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function Probe({ onResponse }: { onResponse?: (r: Response) => void }) {
  const paywallFetch = usePaywallFetch();
  return (
    <button
      onClick={async () => {
        const res = await paywallFetch("/api/ai");
        onResponse?.(res);
      }}
    >
      call ai
    </button>
  );
}

function setup(onResponse?: (r: Response) => void) {
  render(
    <PaywallProvider>
      <Probe onResponse={onResponse} />
    </PaywallProvider>,
  );
}

const upgradeBody = {
  code: "UPGRADE_REQUIRED",
  reason: "DAILY_LIMIT",
  resetsAt: "2026-12-04T08:00:00Z",
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

test("usePaywallFetch opens the modal on 402 UPGRADE_REQUIRED", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse(402, upgradeBody));
  const seen: Response[] = [];
  setup((r) => seen.push(r));
  await userEvent.click(screen.getByRole("button", { name: "call ai" }));
  expect(
    await screen.findByRole("heading", {
      name: "You've used your 3 free help sessions today",
    }),
  ).toBeInTheDocument();
  expect(seen[0].status).toBe(402);
});

test("usePaywallFetch passes other responses through without a modal", async () => {
  fetchMock.mockResolvedValueOnce(jsonResponse(200, { ok: true }));
  const seen: Response[] = [];
  setup((r) => seen.push(r));
  await userEvent.click(screen.getByRole("button", { name: "call ai" }));
  await waitFor(() => expect(seen).toHaveLength(1));
  expect(seen[0].status).toBe(200);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("429 FAIR_USE_LIMIT shows a toast and no modal", async () => {
  fetchMock.mockResolvedValueOnce(
    jsonResponse(429, {
      code: "FAIR_USE_LIMIT",
      resetsAt: "2026-12-04T08:00:00Z",
    }),
  );
  setup();
  await userEvent.click(screen.getByRole("button", { name: "call ai" }));
  expect(
    await screen.findByText("You've hit today's limit. Try again later."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

async function openModal() {
  fetchMock.mockResolvedValueOnce(jsonResponse(402, upgradeBody));
  setup();
  await userEvent.click(screen.getByRole("button", { name: "call ai" }));
  await screen.findByRole("dialog");
}

test("upgrade posts to checkout and redirects on 200", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  await openModal();
  fetchMock.mockResolvedValueOnce(
    jsonResponse(200, { url: "https://checkout.stripe.test/s" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  await waitFor(() =>
    expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/s"),
  );
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/billing/checkout",
    expect.objectContaining({ method: "POST" }),
  );
  // internal call must not re-trigger the modal logic: still exactly one dialog
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});

test("double-click Upgrade posts to checkout once", async () => {
  const assign = vi.fn();
  vi.stubGlobal("location", { ...window.location, assign });
  await openModal();
  fetchMock.mockImplementationOnce(
    () =>
      new Promise((resolve) =>
        setTimeout(
          () =>
            resolve(
              jsonResponse(200, { url: "https://checkout.stripe.test/s" }),
            ),
          20,
        ),
      ),
  );
  await userEvent.dblClick(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  await waitFor(() => expect(assign).toHaveBeenCalledTimes(1));
  const checkoutCalls = fetchMock.mock.calls.filter(
    (c) => c[0] === "/api/billing/checkout",
  );
  expect(checkoutCalls).toHaveLength(1);
});

test("SESSION_LIMIT 402 opens the session-limit modal", async () => {
  fetchMock.mockResolvedValueOnce(
    jsonResponse(402, { code: "UPGRADE_REQUIRED", reason: "SESSION_LIMIT" }),
  );
  setup();
  await userEvent.click(screen.getByRole("button", { name: "call ai" }));
  expect(
    await screen.findByRole("heading", { name: "This chat is full for today" }),
  ).toBeInTheDocument();
});

test("upgrade 409 ALREADY_PREMIUM toasts and closes the modal", async () => {
  await openModal();
  fetchMock.mockResolvedValueOnce(
    jsonResponse(409, { code: "ALREADY_PREMIUM" }),
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  expect(
    await screen.findByText("You already have Premium."),
  ).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

test("upgrade failure toasts a checkout error", async () => {
  await openModal();
  fetchMock.mockResolvedValueOnce(jsonResponse(500, {}));
  await userEvent.click(
    screen.getByRole("button", { name: "Upgrade for $9.99/month" }),
  );
  expect(
    await screen.findByText("Couldn't start checkout. Please try again."),
  ).toBeInTheDocument();
});

async function sendParentEmail(response: Response) {
  await openModal();
  fetchMock.mockResolvedValueOnce(response);
  await userEvent.click(
    screen.getByRole("button", { name: "Ask a parent to pay" }),
  );
  await userEvent.type(
    screen.getByLabelText("Parent email"),
    "mom@example.com",
  );
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
}

test("ask a parent: 200 shows success and keeps the modal open", async () => {
  await sendParentEmail(jsonResponse(200, { ok: true }));
  expect(
    await screen.findByText(
      "Sent! We emailed your parent a secure payment link.",
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenLastCalledWith(
    "/api/billing/parent-link",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ parentEmail: "mom@example.com" }),
    }),
  );
});

test("ask a parent: 429 shows the too-many-requests message", async () => {
  await sendParentEmail(jsonResponse(429, {}));
  expect(
    await screen.findByText(
      "You've sent too many requests today. Try again tomorrow.",
    ),
  ).toBeInTheDocument();
});
