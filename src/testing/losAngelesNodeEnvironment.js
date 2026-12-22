/**
 * Jest's Node environment with the process timezone set to
 * America/Los_Angeles while a test file runs, then put back.
 *
 * Jest gives each test file a copy of process.env, so withTimezone inside a
 * test cannot move the timezone dates are read in (utcJsdomEnvironment.js
 * says the same). This file runs outside that copy, where setting TZ does.
 * For a test whose fixture organization keeps Los Angeles dates (the weekly
 * digest's Sunday-night week cut) and must give the same answer on every
 * machine. The server's own switch between timezones is proved on the bundle
 * in plain Node (scripts/test-assistant-bundle.js). Pick it per file:
 *
 *   @jest-environment <rootDir>/src/testing/losAngelesNodeEnvironment.js
 *
 * Not a test file: it sits outside __tests__ and is not named *.test.js.
 */
const NodeEnvironment = require('jest-environment-node');

const PINNED_TZ = 'America/Los_Angeles';

class LosAngelesNodeEnvironment extends NodeEnvironment {
  constructor(config, context) {
    const hadTz = Object.prototype.hasOwnProperty.call(process.env, 'TZ');
    const previousTz = process.env.TZ;
    process.env.TZ = PINNED_TZ;
    super(config, context);
    this.global.process.env.TZ = PINNED_TZ;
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

module.exports = LosAngelesNodeEnvironment;
