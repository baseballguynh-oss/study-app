import Stripe from "stripe";
import { afterEach, expect, test, vi } from "vitest";
import { errorLogFields, logRouteError } from "./log-error";

afterEach(() => vi.restoreAllMocks());

const stripeError = () =>
  new Stripe.errors.StripeInvalidRequestError({
    message: "No such customer: 'cus_123' (mom@example.com)",
    type: "invalid_request_error",
    code: "resource_missing",
    statusCode: 404,
    requestId: "req_abc",
  });

test("plain error: only its name, never its message", () => {
  const e = new TypeError("token abc123 for mom@example.com");
  expect(errorLogFields(e)).toEqual({ name: "TypeError" });
});

test("Stripe error: name, type, code and statusCode, never message or request id", () => {
  expect(errorLogFields(stripeError())).toEqual({
    name: "Error",
    type: "StripeInvalidRequestError",
    code: "resource_missing",
    statusCode: 404,
  });
});

test("a Postgres-style code on a plain error passes through the safe filter", () => {
  expect(errorLogFields(Object.assign(new Error("secret card text"), { code: "42501" }))).toEqual({ name: "Error", code: "42501" });
});

test("a code that is not a short identifier, or not a string, is not logged", () => {
  expect(errorLogFields(Object.assign(new Error("x"), { code: "mom@example.com" }))).toEqual({ name: "Error" });
  expect(errorLogFields(Object.assign(new Error("x"), { code: "a".repeat(65) }))).toEqual({ name: "Error" });
  expect(errorLogFields(Object.assign(new Error("x"), { code: 42501 }))).toEqual({ name: "Error" });
  expect(errorLogFields(Object.assign(new Error("x"), { code: undefined }))).toEqual({ name: "Error" });
});

test("non-Error throwables are logged as unknown", () => {
  expect(errorLogFields("mom@example.com")).toEqual({ name: "unknown" });
  expect(errorLogFields({ name: "x", message: "secret" })).toEqual({ name: "unknown" });
});

test("a name that is not a plain identifier is not copied into the log", () => {
  const e = new Error("x");
  e.name = "mom@example.com token=abc";
  expect(errorLogFields(e)).toEqual({ name: "unknown" });
});

test("logRouteError writes one structured line with the scope and the safe fields only", () => {
  const spy = vi.spyOn(console, "error").mockImplementation(() => {});
  logRouteError({ route: "billing/checkout" }, stripeError());
  expect(spy).toHaveBeenCalledTimes(1);
  expect(spy.mock.calls[0]).toEqual([
    "[route-error]",
    { route: "billing/checkout", name: "Error", type: "StripeInvalidRequestError", code: "resource_missing", statusCode: 404 },
  ]);
  const printed = JSON.stringify(spy.mock.calls);
  expect(printed).not.toContain("mom@example.com");
  expect(printed).not.toContain("cus_123");
  expect(printed).not.toContain("req_abc");
});
