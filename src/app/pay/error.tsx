"use client";

// Error boundary for /pay/*. Shows nothing from the error itself (the URL carries a capability token).
export default function PayError() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <p className="max-w-md text-center text-lg">Something went wrong. Please try the link again in a minute.</p>
    </main>
  );
}
