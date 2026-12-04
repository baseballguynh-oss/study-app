import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import CanceledPage, { metadata as canceledMeta } from "./canceled/page";
import { PAY_LINK_COPY } from "./copy";
import PayError from "./error";
import InvalidPage, { metadata as invalidMeta } from "./invalid/page";
import ThanksPage, { metadata as thanksMeta } from "./thanks/page";

test("/pay/thanks shows the thank-you copy and is noindex/no-referrer", () => {
  render(<ThanksPage />);
  expect(
    screen.getByText(
      "Payment received — thank you. Your student's Premium will activate shortly. We've emailed you a link to manage the subscription.",
    ),
  ).toBeTruthy();
  expect(thanksMeta).toMatchObject({ robots: { index: false }, referrer: "no-referrer" });
});

test("/pay/canceled shows the canceled copy and is noindex/no-referrer", () => {
  render(<CanceledPage />);
  expect(
    screen.getByText(
      "Checkout canceled. No payment was made. You can use the link in your email again until it expires.",
    ),
  ).toBeTruthy();
  expect(canceledMeta).toMatchObject({ robots: { index: false }, referrer: "no-referrer" });
});

test("/pay/invalid shows the same 'isn't valid' copy as /pay/[token] and is noindex/no-referrer", () => {
  render(<InvalidPage />);
  expect(PAY_LINK_COPY.invalid).toBe("This link isn't valid.");
  expect(screen.getByText(PAY_LINK_COPY.invalid)).toBeTruthy();
  expect(invalidMeta).toMatchObject({ robots: { index: false }, referrer: "no-referrer" });
});

test("/pay error boundary shows a retry-later message", () => {
  render(<PayError />);
  expect(screen.getByText("Something went wrong. Please try the link again in a minute.")).toBeTruthy();
});
