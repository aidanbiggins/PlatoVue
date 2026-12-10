import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';

export function NotFoundPage() {
  return (
    <main className="min-h-screen min-h-[100dvh] bg-background text-foreground flex items-center justify-center p-6">
      <section className="glass-panel w-full max-w-lg rounded-3xl p-6 md:p-10 space-y-5">
        <Compass className="h-10 w-10 text-accent" aria-hidden="true" />
        <p className="text-xs uppercase tracking-widest text-muted-foreground">Page not found</p>
        <h1 className="text-2xl font-semibold tracking-tight">Let’s get you back on track.</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          This link may be out of date, or the address may have a typo. Your dashboard is still available from the home page.
        </p>
        <Link to="/" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Go to home
        </Link>
      </section>
    </main>
  );
}
