#!/usr/bin/env node
/**
 * Points git at the repo's hooks (.githooks/: pre-commit blocks local-only
 * paths and secrets, pre-push runs the release checks before main). Run once
 * per clone: npm run hooks:install. Does nothing on Vercel or CI, or outside
 * a git checkout, so it can never break a deploy's install.
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

if (process.env.CI || process.env.VERCEL) process.exit(0);
const root = path.resolve(__dirname, '..');
if (!fs.existsSync(path.join(root, '.git'))) process.exit(0);
try {
  execSync('git config core.hooksPath .githooks', { cwd: root, stdio: 'ignore' });
  for (const hook of ['pre-commit', 'pre-push']) fs.chmodSync(path.join(root, '.githooks', hook), 0o755);
  console.log('git hooks installed (.githooks/pre-commit, .githooks/pre-push)');
} catch (err) {
  console.warn(`git hooks not installed: ${err.message}`);
}
