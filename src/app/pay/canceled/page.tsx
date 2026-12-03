import type { Metadata } from "next";

// Static segments win over /pay/[token]. Public (parents have no account); nothing here is token-bearing.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function CanceledPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="max-w-md text-center text-lg">Checkout canceled. No payment was made. You can use the link in your email again until it expires.</p>
    </main>
  );
}
