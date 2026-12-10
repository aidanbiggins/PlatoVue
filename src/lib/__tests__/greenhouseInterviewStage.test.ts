// Runs the Deno suite for the Greenhouse interview stage rule under Jest, so
// the rule is exercised in CI where Deno is not installed. The suite itself
// lives beside the edge function code:
//   supabase/functions/_shared/__tests__/greenhouseInterviewStage.test.ts

(globalThis as unknown as { Deno: { test: (name: string, fn: () => void | Promise<void>) => void } }).Deno = {
  test: (name, fn) => test(name, fn),
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
require('../../../supabase/functions/_shared/__tests__/greenhouseInterviewStage.test.ts');
