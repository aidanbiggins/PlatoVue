/**
 * SelectV2's listbox is portalled.
 *
 * It used to render inline, so any `overflow-x-auto` table wrapper — the
 * mapping tables, the Greenhouse tables — clipped the menu, and five native
 * `<select>`s had to stay native because of it.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SelectV2, SelectV2Option } from '../SelectV2';
import { OVERLAY_Z } from '../overlay/overlayConstants';

const OPTIONS: SelectV2Option[] = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', hint: 'second' },
  { value: 'c', label: 'Gamma' },
];

function openMenu() {
  fireEvent.click(screen.getByRole('combobox'));
}

describe('SelectV2 portal', () => {
  it('focuses a clicked trigger even when the browser does not focus buttons on click', () => {
    render(<SelectV2 value="a" onChange={() => {}} options={OPTIONS} />);
    openMenu();
    expect(document.activeElement).toBe(screen.getByRole('combobox'));
  });

  it('does not commit an option while composing text', () => {
    const onChange = jest.fn();
    render(<SelectV2 value="a" onChange={onChange} options={OPTIONS} searchable />);
    openMenu();
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter options' }), { key: 'Enter', isComposing: true });
    expect(onChange).not.toHaveBeenCalled();
  });
  it('handles a search-field key once and announces the active option', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="searchable" value="" onChange={onChange} options={OPTIONS} searchable />);
    openMenu();
    const search = screen.getByRole('textbox', { name: 'Filter options' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    const activeId = search.getAttribute('aria-activedescendant');
    expect(activeId).toBeTruthy();
    expect(document.getElementById(activeId!)?.textContent).toContain('Beta');
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('skips disabled options when navigating with the keyboard', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="disabled-options" value="a" onChange={onChange}
      options={OPTIONS.map(option => ({ ...option, disabled: option.value === 'b' }))} />);
    openMenu();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' });
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('c');
  });
  it('renders the listbox into document.body, not beside the trigger', () => {
    const { container } = render(
      <SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />
    );
    openMenu();

    const menu = screen.getByTestId('selectv2-menu');
    expect(menu.parentElement).toBe(document.body);
    expect(container.contains(menu)).toBe(false);
  });

  it('stays visible inside a clipping overflow ancestor', () => {
    render(
      <div data-testid="clipper" style={{ overflow: 'hidden', width: 120 }}>
        <SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />
      </div>
    );
    openMenu();

    const clipper = screen.getByTestId('clipper');
    const menu = screen.getByTestId('selectv2-menu');
    // The whole point: the menu is not a descendant of the thing that clips.
    expect(clipper.contains(menu)).toBe(false);
    expect(screen.getByRole('option', { name: /Gamma/ })).toBeTruthy();
  });

  it('positions itself fixed on the single overlay z stack', () => {
    render(<SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />);
    openMenu();

    const menu = screen.getByTestId('selectv2-menu');
    expect(menu.className).toContain('fixed');
    expect(menu.style.zIndex).toBe(String(OVERLAY_Z.panel));
  });

  it('hides the menu immediately and unmounts after its close motion', async () => {
    render(<SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />);
    openMenu();
    expect(screen.getByTestId('selectv2-menu')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('selectv2-menu')).toBeNull());
  });

  it('closes on an outside click but not on a click in the menu', async () => {
    render(
      <>
        <span data-testid="outside">elsewhere</span>
        <SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />
      </>
    );
    openMenu();

    fireEvent.mouseDown(screen.getByTestId('selectv2-menu'));
    expect(screen.queryByTestId('selectv2-menu')).toBeTruthy();

    fireEvent.mouseDown(screen.getByTestId('outside'));
    expect(screen.queryByRole('listbox')).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('selectv2-menu')).toBeNull());
  });

  // ── Keyboard survives the portal ───────────────────────
  //
  // React portals propagate events through the component tree, so the
  // wrapper's onKeyDown still sees keys pressed inside the menu.

  it('keeps arrow-key navigation and Enter selection', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="s" value="" onChange={onChange} options={OPTIONS} />);
    const trigger = screen.getByRole('combobox');
    openMenu();

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('still owns the listbox through aria-controls while open', () => {
    render(<SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />);
    const trigger = screen.getByRole('combobox');
    expect(trigger.getAttribute('aria-controls')).toBeNull();
    openMenu();
    const controls = trigger.getAttribute('aria-controls');
    expect(controls).toBeTruthy();
    expect(document.getElementById(controls as string)?.getAttribute('role')).toBe('listbox');
  });

  it('commits the option that was clicked', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="s" value="" onChange={onChange} options={OPTIONS} />);
    openMenu();
    fireEvent.click(screen.getByRole('option', { name: /Gamma/ }));
    expect(onChange).toHaveBeenCalledWith('c');
  });
});

describe('SelectV2 groups', () => {
  const GROUPED: SelectV2Option[] = [
    { value: 'o1', label: 'GPT-5', group: 'OpenAI' },
    { value: 'o2', label: 'GPT-5 mini', group: 'OpenAI' },
    { value: 'a1', label: 'Opus', group: 'Anthropic' },
  ];

  it('renders a TinyLabel header per group, once', () => {
    render(<SelectV2 id="m" value="" onChange={() => {}} options={GROUPED} />);
    openMenu();

    const openai = screen.getByRole('heading', { name: 'OpenAI' });
    expect(openai.tagName).toBe('H3');
    expect(openai.className).toContain('text-xs');
    expect(openai.className).not.toContain('uppercase');
    expect(screen.getAllByRole('heading', { name: 'OpenAI' })).toHaveLength(1);
    expect(screen.getByRole('heading', { name: 'Anthropic' })).toBeTruthy();
  });

  it('keeps every option selectable under its header', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="m" value="" onChange={onChange} options={GROUPED} />);
    openMenu();
    expect(screen.getAllByRole('option')).toHaveLength(3);
    fireEvent.click(screen.getByRole('option', { name: /Opus/ }));
    expect(onChange).toHaveBeenCalledWith('a1');
  });

  it('draws no headers when no option carries a group', () => {
    render(<SelectV2 id="s" value="" onChange={() => {}} options={OPTIONS} />);
    openMenu();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('groups can be turned off explicitly', () => {
    render(<SelectV2 id="m" value="" onChange={() => {}} options={GROUPED} groups={false} />);
    openMenu();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(3);
  });
});

describe('SelectV2 bounded organization search', () => {
  const people = Array.from({ length: 10000 }, (unused, index) => ({ value: String(index), label: `Person ${index}` }));

  it('renders at most 100 options while retaining keyboard search over all 10,000', () => {
    const onChange = jest.fn();
    render(<SelectV2 id="organization" value="" onChange={onChange} options={people} maxVisibleOptions={100} searchable={false} />);
    openMenu();
    expect(screen.getAllByRole('option')).toHaveLength(100);
    expect(screen.getByRole('status').textContent).toContain('10,000');
    const search = screen.getByRole('textbox', { name: 'Filter options' });
    fireEvent.change(search, { target: { value: 'Person 9999' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(onChange).toHaveBeenCalledWith('9999');
  });

  it('keeps the selected leader visible even when outside the first 100 results', () => {
    render(<SelectV2 id="organization" value="9999" onChange={jest.fn()} options={people} maxVisibleOptions={100} />);
    openMenu();
    expect(screen.getAllByRole('option')).toHaveLength(100);
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('Person 9999');
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter options' }), { target: { value: 'Person 8888' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.queryByRole('option', { selected: true })).toBeNull();
  });
});
