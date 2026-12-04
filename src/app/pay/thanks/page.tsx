import type { Metadata } from "next";

// Static segments win over /pay/[token]. Public (parents have no account); nothing here is token-bearing.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function ThanksPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="max-w-md text-center text-lg">{"Payment received — thank you. Your student's Premium will activate shortly. We've emailed you a link to manage the subscription."}</p>
    </main>
  );
}
