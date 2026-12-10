#!/usr/bin/env node
/**
 * Public pages as HTML (postbuild).
 *
 * The landing, About and Privacy pages are drawn in the browser, so a crawler
 * that does not run JavaScript (Bing, DuckDuckGo, AI search, link previews)
 * read an empty <div id="root">. This renders the three pages to static HTML
 * after `react-scripts build`:
 *
 *   build/index.html   "/" with the landing in #root (the filesystem serves it for "/")
 *   build/about.html   "/about"   (vercel.json rewrites to it)
 *   build/privacy.html "/privacy" (vercel.json rewrites to it)
 *   build/app.html     the untouched shell every other route rewrites to
 *
 * React does not hydrate: on load it renders over #root as before, so the
 * static copy only shows until the bundle runs. A signed-in visitor to "/"
 * (who gets the app, not the landing) never sees it: an inline script hides
 * #root's static copy when a session is stored (see HIDE_FOR_SESSIONS).
 *
 * Demo frames are lazy and render as their skeletons here; the text, links
 * and head tags are what matter to a crawler.
 */
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const buildDir = path.join(root, 'build');
const shellPath = path.join(buildDir, 'index.html');

const ENTRY = `
import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { HelmetProvider } from 'react-helmet-async';
import { LandingPage } from './components/landing/LandingPage';
import { AboutPage } from './components/landing/AboutPage';
import { PrivacyPage } from './components/landing/PrivacyPage';
import { ThemeProvider } from './contexts/ThemeContext';

const pages = { '/': LandingPage, '/about': AboutPage, '/privacy': PrivacyPage };
const out = {};
for (const [url, Page] of Object.entries(pages)) {
  const helmetContext = {};
  const html = renderToString(
    React.createElement(HelmetProvider, { context: helmetContext },
      React.createElement(ThemeProvider, null,
        React.createElement(StaticRouter, { location: url }, React.createElement(Page))))
  );
  const h = helmetContext.helmet;
  out[url] = { html, title: h.title.toString(), meta: h.meta.toString(), link: h.link.toString() };
}
process.stdout.write(JSON.stringify(out));
`;

// A stored session means "/" is the app for this visitor: hide the static
// landing so it does not flash before the dashboard draws.
const HIDE_FOR_SESSIONS = `<script>!function(){try{for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i);if(/^sb-.*-auth-token$/.test(k)||k==='dev-auth-bypass'){document.documentElement.setAttribute('data-signed-in','');break}}}catch(e){}}()</script><style>[data-signed-in] #root>[data-prerendered]{display:none}</style>`;

function render() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pv-prerender-'));
  const entry = path.join(root, 'src', '.prerender-entry.jsx');
  const outfile = path.join(tmp, 'prerender.cjs');
  fs.writeFileSync(entry, ENTRY);
  try {
    esbuild.buildSync({
      entryPoints: [entry],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile,
      jsx: 'automatic',
      nodePaths: [path.join(root, 'src')],
      loader: { '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.jpg': 'empty', '.webp': 'empty' },
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'error',
    });
  } finally {
    fs.rmSync(entry, { force: true });
  }
  const { execFileSync } = require('node:child_process');
  const json = execFileSync(process.execPath, [outfile], { cwd: root, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, NODE_ENV: 'production' } });
  fs.rmSync(tmp, { recursive: true, force: true });
  return JSON.parse(json.toString());
}

/** The shell's head with the page's own title, description, canonical and share tags. */
function pageHtml(shell, page) {
  let html = shell;
  html = html.replace(/<title>[\s\S]*?<\/title>/, page.title);
  // Drop the shell's tags the page sets itself, then add the page's.
  const names = [...page.meta.matchAll(/(name|property)="([^"]+)"/g)].map(m => m[2]);
  for (const name of new Set(names)) {
    const re = new RegExp(`<meta (?:name|property)="${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'g');
    html = html.replace(re, '');
  }
  html = html.replace(/<link rel="canonical"[^>]*>/g, '');
  // The shell's no-JavaScript summary repeats what the page now carries itself.
  html = html.replace(/<noscript>\s*<main>[\s\S]*?<\/noscript>/g, '');
  html = html.replace('</head>', `${page.meta}${page.link}${HIDE_FOR_SESSIONS}</head>`);
  html = html.replace('<div id="root"></div>', `<div id="root"><div data-prerendered="">${page.html}</div></div>`);
  if (!html.includes('data-prerendered')) throw new Error('prerender: #root not found in the shell');
  return html;
}

function main() {
  if (!fs.existsSync(shellPath)) throw new Error(`prerender: ${shellPath} not found (run after react-scripts build)`);
  const shell = fs.readFileSync(shellPath, 'utf8');
  if (!shell.includes('<div id="root"></div>')) throw new Error('prerender: build/index.html already prerendered or changed shape');
  const pages = render();
  fs.writeFileSync(path.join(buildDir, 'app.html'), shell);
  fs.writeFileSync(path.join(buildDir, 'index.html'), pageHtml(shell, pages['/']));
  fs.writeFileSync(path.join(buildDir, 'about.html'), pageHtml(shell, pages['/about']));
  fs.writeFileSync(path.join(buildDir, 'privacy.html'), pageHtml(shell, pages['/privacy']));
  for (const [url, p] of Object.entries(pages)) {
    const words = p.html.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
    console.log(`prerender ${url}: ${words} words, ${Math.round(p.html.length / 1024)} KB`);
  }
}

main();
