import Link from "next/link";
import { Button } from "@/components/ui/button";
import { signOut } from "./dashboard/actions";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/decks", label: "Decks" },
  { href: "/planner", label: "Tests & assignments" },
  { href: "/help", label: "Help" },
  { href: "/settings/classroom", label: "Classroom" },
  { href: "/settings/billing", label: "Billing" },
];

export function Nav() {
  return (
    <nav aria-label="Main" className="flex flex-wrap items-center gap-2 border-b p-2">
      {LINKS.map((l) => (
        <Button key={l.href} asChild variant="link">
          <Link href={l.href}>{l.label}</Link>
        </Button>
      ))}
      <form action={signOut} className="ml-auto">
        <Button type="submit" variant="outline">
          Sign out
        </Button>
      </form>
    </nav>
  );
}
