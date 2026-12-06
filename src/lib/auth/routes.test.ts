import { redirectFor } from "./routes";

test.each([
  ["/dashboard", { signedIn: false, onboarded: false }, "/login?next=%2Fdashboard"],
  ["/login", { signedIn: true, onboarded: true }, "/dashboard"],
  ["/login", { signedIn: true, onboarded: false }, "/onboarding"],
  ["/dashboard", { signedIn: true, onboarded: false }, "/onboarding"],
  ["/onboarding", { signedIn: true, onboarded: true }, "/dashboard"],
  ["/dashboard", { signedIn: true, onboarded: true }, null],
  ["/", { signedIn: false, onboarded: false }, null],
  ["/pay/abc", { signedIn: false, onboarded: false }, null], // parents have no account
  ["/pay/manage/abc", { signedIn: false, onboarded: false }, null],
  ["/api/stripe/webhook", { signedIn: false, onboarded: false }, null],
  ["/auth/callback", { signedIn: false, onboarded: false }, null],
  ["/api/anything", { signedIn: false, onboarded: false }, null], // API routes answer 401 themselves
  ["/api/jobs/classroom-sync", { signedIn: false, onboarded: false }, null], // cron routes check x-cron-secret themselves
  ["/api/jobs/classroom-parse", { signedIn: false, onboarded: false }, null],
  ["/onboarding", { signedIn: false, onboarded: false }, "/login?next=%2Fonboarding"],
  ["/onboarding", { signedIn: true, onboarded: false }, null],
])("%s %o -> %s", (p, s, want) => expect(redirectFor(p, s)).toBe(want));
