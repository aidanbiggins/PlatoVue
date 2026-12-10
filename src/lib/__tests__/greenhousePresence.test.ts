// Runs the Deno suite for the Greenhouse presence sweep (applications deleted
// in Greenhouse) under Jest, so the sweep is exercised in CI where Deno is
// not installed. The suite itself lives beside the edge function code:
//   supabase/functions/_shared/__tests__/greenhousePresence.test.ts

(globalThis as unknown as { Deno: { test: (name: string, fn: () => void | Promise<void>) => void } }).Deno = {
  test: (name, fn) => test(name, fn),
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
require('../../../supabase/functions/_shared/__tests__/greenhousePresence.test.ts');
