/**
 * Every surface describes a page the same way: the help drawer opens with the
 * page's question from pageMeta.ts (the words the sidebar and the page finder
 * use) unless the page has no entry. The page itself shows no question; a
 * date range, time zone or scope goes on the notice line.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SubViewHeader } from '../SubViewHeader';
import { PAGE_META, pageQuestion } from '../pageMeta';

const help = { whatYouSee: 'What', howItWorks: 'How', whatToLookFor: [], watchOutFor: [] };
const renderHeader = (props: React.ComponentProps<typeof SubViewHeader>) =>
  render(<MemoryRouter><SubViewHeader {...props} /></MemoryRouter>);

describe('SubViewHeader question', () => {
  it('shows no question on the page; the help drawer opens with the nav id\'s question', () => {
    renderHeader({ title: 'Velocity', navId: 'diagnose:velocity', helpContent: help });
    expect(screen.queryByText(pageQuestion('diagnose:velocity')!)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(screen.getByText(pageQuestion('diagnose:velocity')!)).toBeTruthy();
  });

  it('opens the help drawer with a passed question (a page with no entry)', () => {
    renderHeader({ title: 'Command Center', question: 'What needs attention this week?', helpContent: help });
    expect(screen.queryByText('What needs attention this week?')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(screen.getByText('What needs attention this week?')).toBeTruthy();
  });

  it('puts a date range, time zone, scope or loading state on the notice line', () => {
    renderHeader({ title: 'Sourcers', navId: 'diagnose:sourcers', notice: <p>Period: Sep 1 – Oct 31</p> });
    expect(screen.getByText('Period: Sep 1 – Oct 31')).toBeTruthy();
  });
});

describe('pages ask their pageMeta question', () => {
  const root = path.join(__dirname, '..');
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (entry.name !== '__tests__') walk(full); }
      else if (entry.name.endsWith('.tsx')) files.push(full);
    }
  };
  walk(root);

  it('every navId a page header passes is a pageMeta entry', () => {
    const used: Array<[string, string]> = [];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const m of source.matchAll(/<SubViewHeader[^>]*?\bnavId="([^"]+)"/gs)) used.push([path.relative(root, file), m[1]]);
    }
    expect(used.length).toBeGreaterThan(15);
    for (const [file, id] of used) {
      expect({ file, id, known: id in PAGE_META }).toEqual({ file, id, known: true });
    }
  });

  it('no page that passes a navId also hand-writes a description of itself', () => {
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const m of source.matchAll(/<SubViewHeader\b[^>]*?\/?>/gs)) {
        const tag = m[0];
        if (!/\bnavId="/.test(tag)) continue;
        // A question next to a navId would be the page's own words, not its pageMeta question.
        expect({ file: path.relative(root, file), question: /\bquestion=/.test(tag) }).toEqual({ file: path.relative(root, file), question: false });
      }
    }
  });
});
