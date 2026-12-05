"use client";

import { Button } from "@/components/ui/button";

// Never render error.message: it can contain database or auth details.
// `retry` re-fetches the segment on the server; `reset` only re-renders and cannot recover from a server error.
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p>Something went wrong loading this page. Please try again in a minute.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </main>
  );
}
