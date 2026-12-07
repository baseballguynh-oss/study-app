import { Suspense } from "react";
import { ClassroomSettings } from "./classroom-settings";

export default function ClassroomSettingsPage({ searchParams }: PageProps<"/settings/classroom">) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
      <Suspense fallback={<p>Loading...</p>}>
        <ClassroomSettings searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
