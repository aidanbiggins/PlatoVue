// Compare two snapshots of the same pages: text lines and control boxes, page by page.
//   node tools/harness/diff.mjs <dirA> <dirB>      (folders of <page>.json from compare.mjs)

/** Lines only in a, lines only in b (multiset difference, order kept). */
function lineDiff(a, b) {
  const count = new Map();
  for (const l of b) count.set(l, (count.get(l) ?? 0) + 1);
  const onlyA = [];
  for (const l of a) { const n = count.get(l) ?? 0; if (n) count.set(l, n - 1); else onlyA.push(l); }
  const left = new Map();
  for (const l of a) left.set(l, (left.get(l) ?? 0) + 1);
  const onlyB = [];
  for (const l of b) { const n = left.get(l) ?? 0; if (n) left.set(l, n - 1); else onlyB.push(l); }
  return { onlyA, onlyB };
}

const controlKey = c => c.join('|');

export function diffSnapshots(a, b) {
  const textSame = a.text === b.text;
  const ka = a.controls.map(controlKey);
  const kb = b.controls.map(controlKey);
  const controlsSame = ka.length === kb.length && ka.every((k, i) => k === kb[i]);
  if (textSame && controlsSame) return null;
  const text = lineDiff(a.text.split('\n'), b.text.split('\n'));
  const controls = lineDiff(ka, kb);
  return {
    textLines: text.onlyA.length + text.onlyB.length,
    removed: text.onlyA, added: text.onlyB,
    controls: [a.controls.length, b.controls.length],
    controlsMoved: controls.onlyA.length + controls.onlyB.length,
    docHeight: [a.docHeight, b.docHeight],
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readdirSync, readFileSync, existsSync } = await import('node:fs');
  const path = await import('node:path');
  const [dirA, dirB] = process.argv.slice(2);
  let same = 0;
  const differ = [];
  for (const f of readdirSync(dirA).filter(f => f.endsWith('.json')).sort()) {
    if (!existsSync(path.join(dirB, f))) continue;
    const d = diffSnapshots(JSON.parse(readFileSync(path.join(dirA, f))), JSON.parse(readFileSync(path.join(dirB, f))));
    if (d) differ.push([f, d]); else same++;
  }
  console.log(`identical ${same} of ${same + differ.length}`);
  for (const [f, d] of differ) {
    console.log(`== ${f}: ${d.textLines} text lines differ; controls ${d.controls.join(' -> ')} (${d.controlsMoved} moved)`);
    for (const l of d.removed.slice(0, 8)) console.log(`   - ${l.slice(0, 150)}`);
    for (const l of d.added.slice(0, 8)) console.log(`   + ${l.slice(0, 150)}`);
  }
}
