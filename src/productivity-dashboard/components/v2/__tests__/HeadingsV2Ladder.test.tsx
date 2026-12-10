/**
 * The HeadingsV2 type ladder.
 *
 * The ladder is the contract other screens depend on: Page > Section > Panel >
 * Label > Tiny, one font size per step, no two steps the same. Before this was
 * pinned, `PanelTitle` and `LabelTitle` were both `text-sm font-semibold`, so a
 * drawer's title rendered at the same size as the section headers inside its
 * own body.
 */

import React from 'react';
import { render } from '@testing-library/react';
import {
  PageTitle,
  SectionTitle,
  PanelTitle,
  LabelTitle,
  TinyLabel,
  EmptyStateTitle,
  NoDataTitle,
} from '../HeadingsV2';

/** Tailwind size utilities, smallest first. Index = rung on the ladder. */
const SIZE_ORDER = [
  'text-micro',
  'text-caption',
  'text-xs',
  'text-sm',
  'text-base',
  'text-lg',
  'text-xl',
  'text-2xl',
  'text-3xl',
];

function classesOf(node: React.ReactElement): string[] {
  const { container } = render(node);
  const el = container.firstElementChild as HTMLElement;
  return el.className.split(/\s+/).filter(Boolean);
}

/** The base (non-responsive) size utility on a heading. */
function sizeOf(node: React.ReactElement): string {
  const size = classesOf(node).find((c) => SIZE_ORDER.includes(c));
  if (!size) throw new Error('heading has no size class from the scale');
  return size;
}

function tagOf(node: React.ReactElement): string {
  const { container } = render(node);
  return (container.firstElementChild as HTMLElement).tagName;
}

describe('HeadingsV2 type ladder', () => {
  const LADDER: Array<[string, string, string, React.ReactElement]> = [
    ['PageTitle', 'text-xl', 'H1', <PageTitle>t</PageTitle>],
    ['SectionTitle', 'text-lg', 'H2', <SectionTitle>t</SectionTitle>],
    ['PanelTitle', 'text-base', 'H3', <PanelTitle>t</PanelTitle>],
    ['LabelTitle', 'text-sm', 'H3', <LabelTitle>t</LabelTitle>],
    ['TinyLabel', 'text-xs', 'H3', <TinyLabel>t</TinyLabel>],
  ];

  it.each(LADDER)('%s renders at %s on an %s', (_name, size, tag, node) => {
    expect(sizeOf(node)).toBe(size);
    expect(tagOf(node)).toBe(tag);
  });

  it('is strictly descending — no two rungs share a size', () => {
    const sizes = LADDER.map(([, , , node]) => sizeOf(node));
    expect(new Set(sizes).size).toBe(sizes.length);

    const ranks = sizes.map((s) => SIZE_ORDER.indexOf(s));
    for (let i = 1; i < ranks.length; i += 1) {
      expect(ranks[i]).toBeLessThan(ranks[i - 1]);
    }
  });

  it('PanelTitle reads above LabelTitle so an overlay title beats its own section headers', () => {
    expect(SIZE_ORDER.indexOf(sizeOf(<PanelTitle>t</PanelTitle>))).toBeGreaterThan(
      SIZE_ORDER.indexOf(sizeOf(<LabelTitle>t</LabelTitle>))
    );
  });

  it('PageTitle keeps its responsive step', () => {
    expect(classesOf(<PageTitle>t</PageTitle>)).toContain('md:text-2xl');
  });

  it('every heading paints text from a token, never a literal colour', () => {
    const all = [
      <PageTitle>t</PageTitle>,
      <SectionTitle>t</SectionTitle>,
      <PanelTitle>t</PanelTitle>,
      <LabelTitle>t</LabelTitle>,
      <TinyLabel>t</TinyLabel>,
      <EmptyStateTitle>t</EmptyStateTitle>,
      <NoDataTitle>t</NoDataTitle>,
    ];
    for (const node of all) {
      const classes = classesOf(node);
      const colour = classes.filter((c) => c.startsWith('text-'));
      expect(
        colour.some((c) => c === 'text-foreground' || c === 'text-muted-foreground')
      ).toBe(true);
      expect(classes.some((c) => /^text-(white|black|slate|gray|zinc)/.test(c))).toBe(false);
      expect(classes.some((c) => c.startsWith('text-['))).toBe(false);
    }
  });

  it('off-ladder state headings keep their own sizes', () => {
    expect(sizeOf(<EmptyStateTitle>t</EmptyStateTitle>)).toBe('text-lg');
    expect(sizeOf(<NoDataTitle>t</NoDataTitle>)).toBe('text-xl');
  });

  it('a caller className still wins (tailwind-merge)', () => {
    expect(classesOf(<PanelTitle className="mb-4">t</PanelTitle>)).toContain('mb-4');
  });
});
