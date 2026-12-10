// Runs the Deno suite for the cancelled-bookings sweep and rebook links under
// Jest, so it is exercised in CI where Deno is not installed. The suite lives
// beside the edge function code:
//   supabase/functions/_shared/__tests__/greenhouseInterviewBookings.test.ts

(globalThis as unknown as { Deno: { test: (name: string, fn: () => void | Promise<void>) => void } }).Deno = {
  test: (name, fn) => test(name, fn),
};

// eslint-disable-next-line @typescript-eslint/no-var-requires
require('../../../supabase/functions/_shared/__tests__/greenhouseInterviewBookings.test.ts');
