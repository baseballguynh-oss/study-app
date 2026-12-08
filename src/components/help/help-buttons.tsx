import { openAssignmentHelp } from "@/app/(app)/help/actions";
import { shortLabel } from "@/components/forms/short-label";
import { Button } from "@/components/ui/button";

/** "Need help with this?" with Guide me / Answer it. Each submits the mode to openAssignmentHelp, which opens the thread. */
export function HelpButtons({ assignmentId, title }: { assignmentId: string; title: string }) {
  const label = shortLabel(title);
  return (
    <form action={openAssignmentHelp} className="mt-1 flex flex-wrap items-center gap-2 text-sm">
      <input type="hidden" name="assignmentId" value={assignmentId} />
      <span className="text-muted-foreground">Need help with this?</span>
      <Button type="submit" name="mode" value="guide" size="sm" variant="outline" aria-label={`Guide me: ${label}`}>
        Guide me
      </Button>
      <Button type="submit" name="mode" value="answer" size="sm" variant="outline" aria-label={`Answer it: ${label}`}>
        Answer it
      </Button>
    </form>
  );
}
