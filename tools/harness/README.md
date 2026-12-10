# Comparison harness

Answers one question before a change ships: **which pages changed, and by how much?** It builds two versions of the app, gives both the same rows, opens every page on both at the same moment, and compares each page's text and the position of every control.

## Run it

```bash
npm run harness:compare -- --base origin/main            # main vs your working tree
npm run harness:compare -- --base <ref> --head <ref>     # two commits
npm run harness:compare -- --base origin/main --widths 1440,390 --perf
```

- `--widths` sets the viewport widths. A width under 768 runs as a phone.
- `--routes /a,/b` limits the walk to those pages.
- `--perf` adds cold-load timings: main-thread long tasks from import until the page settles, then the next navigation. Each build runs twice, in alternating order.

The command exits 0 when every page matches, 1 when any page differs, and 2 when the harness fails. Each run writes a receipt to `.harness/receipts/<time>.json`. Base builds are cached per commit under `.harness/builds/`. All of `.harness/` is git-ignored.

## Which rows it uses

- **By default, the synthetic perf fixture** (`npm run perf:fixture`). It holds no secrets and no customer data. Its dates are fixed in 2025, so the harness moves them forward by whole days until the last event falls yesterday.
- **A real organization**: set `HARNESS_DUMP` to a JSON dump of a workspace's rows (the dump tool used during development is not included). Delete the dump when you are done.

## Trust it first

Run `--base HEAD` on a clean tree. Every page must come out identical. If any page differs, the harness is noisy, and its diffs mean nothing until you fix that.

If `package-lock.json` differs between the two sides, the receipt says `depsDiffer`. In that case the base was built with the head's `node_modules`, so treat its "before" as approximate.
