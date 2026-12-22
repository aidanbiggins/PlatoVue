/**
 * CRA's jsdom test environment with the process timezone set to UTC while a
 * test file runs, then put back.
 *
 * Jest gives each test file a copy of process.env, so withTimezone inside a
 * test cannot move the timezone dates are read in (mcpQueries.test.ts says
 * the same). This file runs outside that copy, where setting TZ does. Pick
 * it per file with a docblock:
 *
 *   @jest-environment <rootDir>/src/testing/utcJsdomEnvironment.js
 *
 * Only for a test whose answer depends on the timezone (calendar days,
 * weekdays) and must be the same on every machine. Not a test file: it sits
 * outside __tests__ and is not named *.test.js.
 */
const JSDOMEnvironment = require('jest-environment-jsdom');

class UtcJsdomEnvironment extends JSDOMEnvironment {
  async setup() {
    this.previousTimezone = process.env.TZ;
    process.env.TZ = 'UTC';
    this.global.process.env.TZ = 'UTC';
    await super.setup();
  }

  async teardown() {
    if (this.previousTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = this.previousTimezone;
    await super.teardown();
  }
}

module.exports = UtcJsdomEnvironment;
