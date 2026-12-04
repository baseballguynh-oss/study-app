import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const FEATURES = [
  { title: "All your assignments in one place", body: "See what's due and when, without digging through every class." },
  { title: "Nudges before tests", body: "Get a heads-up and a simple plan in the days before a test." },
  { title: "An AI study helper", body: "Get guided help with homework when you're stuck." },
] as const;

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col items-center justify-center gap-10 p-6">
      <section className="flex flex-col items-center gap-4 text-center">
        <h1 className="text-4xl font-semibold tracking-tight">Study App</h1>
        <p className="max-w-xl text-lg text-muted-foreground">
          A study app for high schoolers: your assignments in one place, nudges before tests, and an AI study helper.
        </p>
        <div className="flex gap-3">
          <Button asChild>
            <Link href="/login">Get started</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </section>

      <section className="grid w-full gap-4 sm:grid-cols-3">
        {FEATURES.map((f) => (
          <Card key={f.title}>
            <CardHeader>
              <CardTitle>{f.title}</CardTitle>
              <CardDescription>{f.body}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </section>

      <Card className="w-full">
        <CardHeader>
          <CardTitle>Plans</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1 text-sm">
          <p>Free: your assignments, test nudges, flashcards and 3 AI help uses a day.</p>
          <p>Premium: $9.99/month for unlimited homework help, AI study guides and flashcards from your notes. Cancel anytime.</p>
        </CardContent>
      </Card>
    </main>
  );
}
