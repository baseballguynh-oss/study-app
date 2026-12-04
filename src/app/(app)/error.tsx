"use client";

import { Button } from "@/components/ui/button";

// Never render error.message: it can contain database or auth details.
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p>Something went wrong loading this page. Please try again in a minute.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
