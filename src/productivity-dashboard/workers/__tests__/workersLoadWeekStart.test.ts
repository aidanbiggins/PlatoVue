// Every worker is its own bundle. The Monday-first week setting the main
// bundle applies at startup (src/weekStart.ts) does not reach a worker unless
// the worker imports it, and a worker computing weeks from Sunday while the
// drawers open weeks from Monday made the Weekly Funnel Activity chart say 8
// for a week whose drawer listed 1. This pins the import on every worker
// entry so the two bundles can never disagree on what a week is.

import fs from 'fs';
import path from 'path';
import { startOfWeek } from 'date-fns';

const WORKERS_DIR = path.join(__dirname, '..');

describe('worker bundles share the app week', () => {
  const entries = fs.readdirSync(WORKERS_DIR).filter(f => f.endsWith('.worker.ts'));

  it('finds the worker entries', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)('%s loads src/weekStart', (file) => {
    const src = fs.readFileSync(path.join(WORKERS_DIR, file), 'utf-8');
    expect(src).toMatch(/import '\.\.\/\.\.\/weekStart';/);
  });

  it('the setting makes a Friday belong to the Monday before it, not the Sunday', () => {
    // Loading the module is what the workers now do; here it proves the
    // setting does what the app assumes everywhere.
    require('../../../weekStart');
    const friday = new Date(2026, 7, 28, 12); // Fri Aug 28, 2026
    expect(startOfWeek(friday).getDay()).toBe(1);
    expect(startOfWeek(friday).getDate()).toBe(24);
  });
});
