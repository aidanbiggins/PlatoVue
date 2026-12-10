#!/usr/bin/env node
/**
 * Screens say less (CLAUDE.md, owner 2026-11-02): flags a new caption in a V2
 * screen, where an explanation belongs in the help instead.
 *   - a `subtitle=` prop: a line under a panel or tile title (not on a
 *     GlassDrawer, ViewSheet, GlassModal or EvidenceDrawer: that is drawer
 *     chrome), or a `subtitle: '...'` key in a .ts helper that feeds a tile
 *   - a sentence of seven words or more written straight into small grey text
 *     (a JSX text child on a line that sets text-muted-foreground)
 * A tile's one line that is itself a figure or a scope, a state, an empty
 * state's reason: those stay, and say so on the line, in whichever form the
 * line can carry (a `//` comment inside a tag, a JSX comment after JSX text):
 *   <KPICardV2 subtitle="Any offer date" // caption-ok: scope, the date range does not apply
 *   <p className="text-muted-foreground">Sentence.</p>{/* caption-ok: warning *\/}
 *
 * Every occurrence that existed when this audit was added is in the baseline
 * (scripts/caption-audit.baseline.json, keyed by file and trimmed line, so
 * edits elsewhere never trip it). Usage: node scripts/caption-audit.js [--update-baseline]
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const DIRS = ['src/productivity-dashboard/components/v2'];
const BASELINE = path.join(__dirname, 'caption-audit.baseline.json');
const SUBTITLE = /\bsubtitle=/;
const SUBTITLE_KEY = /\bsubtitle:\s*['"`]/;
// Drawer and modal chrome: their `subtitle=` is the drawer's own label, not a page caption.
const CHROME_TAG = /^(GlassDrawer|ViewSheet|GlassModal|EvidenceDrawer)$/;
// The tag a prop belongs to: the nearest line at or above this one that opens a tag.
const owningTag = (lines, i) => {
  for (let j = i; j >= Math.max(0, i - 12); j--) {
    const upTo = j === i ? lines[j].search(SUBTITLE) : lines[j].length;
    const tags = [...lines[j].slice(0, upTo).matchAll(/<([A-Z]\w*)\b/g)];
    if (tags.length) return tags[tags.length - 1][1];
  }
  return null;
};

// A sentence: starts with a capital and has seven words or more; a {value} counts as one word.
const isSentence = text => {
  const t = text.replace(/\{[^{}]*\}/g, 'N').trim();
  return /^[A-Z]/.test(t) && (t.match(/[A-Za-z][\w'’-]*/g) || []).length >= 7;
};

function* files(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      yield* files(full);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      yield full;
    }
  }
}

const found = [];
for (const dir of DIRS) {
  for (const file of files(path.join(root, dir))) {
    const rel = path.relative(root, file);
    // A grey element whose text runs onto the next lines is still grey there.
    let greyOpen = false;
    const isTs = file.endsWith('.ts');
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const code = line.replace(/\s\/\/\s.*$/, '');
      const grey = /text-muted-foreground/.test(code);
      const texts = grey
        ? [...code.matchAll(/>([^<>]*)</g)].map(m => m[1])
        : greyOpen && !/^\s*[<{)]/.test(code) ? [code] : [];
      greyOpen = grey ? />\s*$/.test(code) && !/\/>\s*$/.test(code) : greyOpen && !/^\s*<\//.test(code);
      if (/^\s*(\*|\/\*|\/\/)/.test(line) || /caption-ok:/.test(line)) return;
      const hit = isTs
        ? SUBTITLE_KEY.test(code)
        : (SUBTITLE.test(code) && !CHROME_TAG.test(owningTag(lines, i) || '')) || texts.some(isSentence);
      if (hit) found.push({ key: `${rel}::${line.trim()}`, where: `${rel}:${i + 1}`, line: line.trim() });
    });
  }
}

if (process.argv.includes('--update-baseline')) {
  const keys = [...new Set(found.map(f => f.key))].sort();
  fs.writeFileSync(BASELINE, `${JSON.stringify(keys, null, 1)}\n`);
  console.log(`Caption audit: baseline written (${keys.length} lines).`);
  process.exit(0);
}

const baseline = new Set(fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : []);
const fresh = found.filter(f => !baseline.has(f.key));
if (fresh.length === 0) {
  console.log(`Caption audit: no new captions (${found.length} known, in the baseline).`);
  process.exit(0);
}
console.log(`Caption audit: ${fresh.length} new caption${fresh.length === 1 ? '' : 's'} on a screen:`);
for (const f of fresh) console.log(`  ${f.where}  ${f.line.slice(0, 160)}`);
console.log('Move the explanation into the page help, the section ?, or the drawer the number opens (CLAUDE.md "Screens say less"). If the line is a figure, a scope, a state or an empty state, end it with `// caption-ok: <why>` (inside a tag or in code) or, after JSX text, `{/* caption-ok: <why> */}`.');
process.exit(1);
