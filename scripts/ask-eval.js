// The Ask eval's no-model gate (src/productivity-dashboard/evals/askEval):
// runs its Jest suites once, in CI mode. Jest rejects flags it does not know,
// so the eval's own flags become environment variables here.
//
//   npm run eval:ask                              grade against baseline.json
//   npm run eval:ask -- --update-baseline         rewrite baseline.json with today's grades
//   npm run eval:ask -- --verbose-grades          list every question's grade
const { spawnSync } = require('node:child_process');

const args = process.argv.slice(2);
const env = { ...process.env, CI: 'true' };
if (args.includes('--update-baseline')) env.ASK_EVAL_UPDATE_BASELINE = '1';
if (args.includes('--verbose-grades')) env.ASK_EVAL_VERBOSE = '1';
const rest = args.filter(a => a !== '--update-baseline' && a !== '--verbose-grades');

const result = spawnSync(
  process.execPath,
  [require.resolve('react-scripts/bin/react-scripts.js'), 'test', '--watchAll=false', 'src/productivity-dashboard/evals', ...rest],
  { stdio: 'inherit', env },
);
process.exit(result.status === null ? 1 : result.status);
