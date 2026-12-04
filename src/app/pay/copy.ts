/** Copy shown to parents for each pay-link outcome (shared by /pay/[token] and /pay/invalid). */
export const PAY_LINK_COPY = {
  expired: "This link has expired. Ask your student to send a new one.",
  used: "This plan is already paid for — thank you!",
  already_premium: "Your student already has Premium. No payment needed.",
  invalid: "This link isn't valid.",
} as const;
