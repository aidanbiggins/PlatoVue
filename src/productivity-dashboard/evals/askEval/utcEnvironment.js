/**
 * The Ask eval's Jest environment: Node, with the worker's clock read in UTC.
 *
 * A test file cannot pin the timezone itself: Jest hands each test a copy of
 * process.env, so `process.env.TZ = 'UTC'` inside a test never reaches the
 * clock. The environment runs in the worker's own process, so setting TZ here
 * does, before the fixture is built. The old value comes back in teardown, so
 * the next suite in the same worker reads its own timezone.
 *
 * Used by a docblock in the eval's test files:
 *   @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
const NodeEnvironment = require('jest-environment-node');

const PINNED_TZ = 'UTC';

class UtcEnvironment extends NodeEnvironment {
  constructor(config, context) {
    const hadTz = Object.prototype.hasOwnProperty.call(process.env, 'TZ');
    const previousTz = process.env.TZ;
    process.env.TZ = PINNED_TZ;
    super(config, context);
    this.restoreTz = () => {
      if (hadTz) process.env.TZ = previousTz;
      else delete process.env.TZ;
    };
  }

  async teardown() {
    this.restoreTz();
    await super.teardown();
  }
}

module.exports = UtcEnvironment;
