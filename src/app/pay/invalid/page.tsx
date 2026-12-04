import type { Metadata } from "next";
import { PAY_LINK_COPY } from "../copy";

// Static segment: wins over /pay/[token]. /pay/manage/[token] redirects here for any bad or failed link.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function InvalidPayLinkPage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="max-w-md text-center text-lg">{PAY_LINK_COPY.invalid}</p>
    </main>
  );
}
