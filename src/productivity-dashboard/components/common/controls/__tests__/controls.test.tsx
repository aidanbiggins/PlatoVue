// Shared controls kit — one test per control.
//
// The kit exists to kill 281 hand-rolled button/input class signatures, so the
// assertions here are the contract wave 3 migrates onto: a 44px touch target,
// a visible focus ring, token colours only, `transition-colors`, and a ref
// that reaches the real DOM node.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { INPUT, SELECT, TEXTAREA } from '../controlStyles';
import {
  Badge,
  Button,
  Checkbox,
  CheckboxIndicator,
  Chip,
  Field,
  IconButton,
  InfoTip,
  Input,
  Segmented,
  Select,
  SelectPopover,
  Textarea,
  Toggle,
} from '../index';

// Radix (Popover, Tooltip, Checkbox) needs these in jsdom
beforeAll(() => {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (!Element.prototype.hasPointerCapture) {
    (Element.prototype as any).hasPointerCapture = () => false;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
  }
  (Element.prototype as any).scrollIntoView = () => {};
});

/** Every interactive control in the kit must satisfy these. */
function expectControlContract(el: HTMLElement) {
  expect(el.className).toMatch(/min-h-\[(44|36)px\]|min-h-\[44px\]/);
  expect(el.className).toContain('focus-visible:ring-2');
  expect(el.className).not.toContain('transition-all');
  // Token colours only — no raw palette, no hard-coded white
  expect(el.className).not.toMatch(/\b(bg|text|border)-(white|black|gray|slate|red|amber|violet|cyan)[-/\s]/);
}

// ── iOS field-zoom rule ────────────────────────────────
//
// iOS Safari zooms the whole page in when a focused field's text is under
// 16px, and never zooms back out. Every text-entry control has to be 16px on a
// phone and may drop to 14px from `md` up, where no zoom happens.

describe('field text size (iOS zoom)', () => {
  it.each([
    ['INPUT', INPUT],
    ['TEXTAREA', TEXTAREA],
    ['SELECT', SELECT],
  ])('%s is 16px on mobile and 14px from md up', (_name, style) => {
    expect(style).toContain('text-base');
    expect(style).toContain('md:text-sm');
    expect(style).not.toMatch(/(^|\s)text-sm(\s|$)/);
    expect(style).not.toContain('text-xs');
  });

  it('Input renders the field at 16px on mobile', () => {
    render(<Input aria-label="Name" />);
    const el = screen.getByLabelText('Name');
    expect(el.className).toContain('text-base');
    expect(el.className).toContain('md:text-sm');
  });

  it('Textarea renders the field at 16px on mobile', () => {
    render(<Textarea aria-label="Notes" />);
    const el = screen.getByLabelText('Notes');
    expect(el.className).toContain('text-base');
    expect(el.className).toContain('md:text-sm');
  });
});

describe('Button', () => {
  it('renders a real button with the primary token colours and a focus ring', () => {
    render(<Button variant="primary">Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('type')).toBe('button');
    expect(btn.className).toContain('brand-action');
    expect(btn.className).not.toContain('text-primary-foreground');
    expect(btn.className).toContain('transition-colors');
    expectControlContract(btn);
  });

  it.each(['primary', 'secondary', 'ghost', 'danger', 'success'] as const)(
    'variant %s clears the 44px touch target',
    (variant) => {
      render(<Button variant={variant}>Go</Button>);
      expect(screen.getByRole('button', { name: 'Go' }).className).toContain('min-h-[44px]');
    },
  );

  // `success` is the "this is now done" action (Mark as done). Filled, like
  // primary and danger — not a status pill.
  it('variant success is a filled success button on tokens', () => {
    render(<Button variant="success">Mark as done</Button>);
    const btn = screen.getByRole('button', { name: 'Mark as done' });
    expect(btn.className).toContain('bg-success');
    expect(btn.className).toContain('text-success-foreground');
    expect(btn.className).toContain('hover:bg-success/90');
    expectControlContract(btn);
  });

  it('size sm drops to 36px for dense toolbars', () => {
    render(<Button size="sm">Export</Button>);
    expect(screen.getByRole('button', { name: 'Export' }).className).toContain('min-h-[36px]');
  });

  it('loading disables the button and marks it busy', () => {
    const onClick = jest.fn();
    render(
      <Button loading onClick={onClick}>
        Saving
      </Button>,
    );
    const btn = screen.getByRole('button', { name: /saving/i });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('renders a leading icon before the label', () => {
    const Icon = (props: any) => <svg data-testid="lead" {...props} />;
    render(<Button icon={Icon as any}>Download</Button>);
    expect(screen.getByTestId('lead')).toBeTruthy();
  });

  it('forwards a ref to the DOM node', () => {
    const ref = React.createRef<HTMLButtonElement>();
    render(<Button ref={ref}>Ref</Button>);
    expect(ref.current?.tagName).toBe('BUTTON');
  });
});

describe('IconButton', () => {
  it('is 44x44, named, and comes from the overlay system', () => {
    render(
      <IconButton aria-label="Close">
        <svg />
      </IconButton>,
    );
    const btn = screen.getByRole('button', { name: 'Close' });
    expect(btn.className).toContain('min-w-[44px]');
    expect(btn.className).toContain('min-h-[44px]');
    expectControlContract(btn);
  });
});

describe('Field', () => {
  it('connects validation feedback to its control without losing existing descriptions', () => {
    render(<Field label="Email" htmlFor="email" required error="Enter a valid email">
      <Input id="email" aria-describedby="email-context" />
    </Field>);
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.getAttribute('aria-describedby')).toBe('email-context email-error');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-required')).toBe('true');
  });

  it('connects hints to the shared rich select', () => {
    render(<Field label="Stage" htmlFor="hinted-stage" hint="Choose the hiring stage">
      <Select id="hinted-stage" value="" options={[]} onChange={() => {}} />
    </Field>);
    expect(screen.getByRole('combobox', { name: 'Stage' }).getAttribute('aria-describedby')).toBe('hinted-stage-hint');
  });
  it('links the label to the control and shows the hint', () => {
    render(
      <Field label="Start date" htmlFor="start" hint="Local time">
        <Input id="start" type="date" />
      </Field>,
    );
    expect(screen.getByLabelText('Start date')).toBeTruthy();
    expect(screen.getByText('Local time')).toBeTruthy();
  });

  it('replaces the hint with an announced error', () => {
    render(
      <Field label="Target" htmlFor="t" hint="Optional" error="Pick a date">
        <Input id="t" />
      </Field>,
    );
    expect(screen.queryByText('Optional')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Pick a date');
  });
});

describe('Input', () => {
  it('is 44px tall on the muted surface with a focus ring', () => {
    render(<Input aria-label="Search" placeholder="Search" />);
    const input = screen.getByLabelText('Search');
    expect(input.className).toContain('min-h-[44px]');
    expect(input.className).toContain('bg-muted');
    expect(input.className).toContain('border-border');
    expect(input.className).toContain('rounded-lg');
    expectControlContract(input);
  });

  it('keeps date inputs native so the OS picker still works', () => {
    render(<Input type="date" aria-label="Start" />);
    expect(screen.getByLabelText('Start').getAttribute('type')).toBe('date');
  });

  it('marks itself invalid and forwards a ref', () => {
    const ref = React.createRef<HTMLInputElement>();
    render(<Input ref={ref} invalid aria-label="Email" />);
    expect(screen.getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    expect(ref.current?.tagName).toBe('INPUT');
  });
});

describe('Select', () => {
  function renderSelect(onChange = jest.fn()) {
    render(
      <>
        <span id="stage-label">Stage</span>
        <Select
          id="stage"
          labelledBy="stage-label"
          value="SCREEN"
          onChange={onChange}
          options={[
            { value: 'SCREEN', label: 'Screen' },
            { value: 'ONSITE', label: 'Onsite' },
          ]}
        />
      </>,
    );
    return onChange;
  }

  it('is the one rich single-select: a 44px combobox over a glass popover', () => {
    renderSelect();
    const trigger = screen.getByRole('combobox', { name: 'Stage' });
    expect(trigger.className).toContain('min-h-[44px]');
    expect(trigger.className).toContain('focus-visible:ring-2');
    expect(trigger.className).not.toContain('transition-all');

    fireEvent.click(trigger);
    const listbox = screen.getByRole('listbox');
    expect(within(listbox).getAllByRole('option')).toHaveLength(2);
    expect((listbox.parentElement as HTMLElement).className).toContain('glass-panel');
  });

  it('commits the picked value', () => {
    const onChange = renderSelect();
    fireEvent.click(screen.getByRole('combobox', { name: 'Stage' }));
    fireEvent.click(screen.getByRole('option', { name: /Onsite/ }));
    expect(onChange).toHaveBeenCalledWith('ONSITE');
  });
});

describe('Textarea', () => {
  it('shares the input surface and does not resize', () => {
    render(<Textarea aria-label="Notes" />);
    const area = screen.getByLabelText('Notes');
    expect(area.tagName).toBe('TEXTAREA');
    expect(area.className).toContain('resize-none');
    expect(area.className).toContain('min-h-[88px]');
  });
});

describe('Checkbox', () => {
  it('toggles and gets its touch target from the label row', () => {
    const onCheckedChange = jest.fn();
    render(<Checkbox id="c1" label="Include closed reqs" onCheckedChange={onCheckedChange} />);
    const box = screen.getByRole('checkbox', { name: 'Include closed reqs' });
    fireEvent.click(box);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
    const row = screen.getByText('Include closed reqs').closest('label');
    expect(row?.className).toContain('min-h-[44px]');
  });

  it('CheckboxIndicator is decorative so it can live inside another control', () => {
    const { container } = render(<CheckboxIndicator checked />);
    const span = container.firstElementChild as HTMLElement;
    expect(span.getAttribute('aria-hidden')).toBe('true');
    expect(span.className).toContain('bg-primary');
  });
});

describe('Toggle', () => {
  it('is a switch that uses the brand token when on', () => {
    const onChange = jest.fn();
    render(<Toggle checked onChange={onChange} aria-label="Mask names" />);
    const sw = screen.getByRole('switch', { name: 'Mask names' });
    expect(sw.getAttribute('aria-checked')).toBe('true');
    // The button is the touch target; the inner span is the visible track, so
    // the tone and the focus ring live on the span. Grey track off, brand
    // track on, a white thumb in both states.
    const track = sw.querySelector('span');
    expect(track?.className).toContain('bg-brand');
    expect(track?.className).toContain('group-focus-visible:ring-2');
    expect(sw.className).not.toContain('transition-all');
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it('is at least 44px on a phone and shrinks onto the track from md up', () => {
    render(<Toggle checked={false} onChange={jest.fn()} aria-label="Mask names" />);
    const sw = screen.getByRole('switch', { name: 'Mask names' });
    expect(sw.className).toContain('min-h-[44px]');
    expect(sw.className).toContain('min-w-[44px]');
    expect(sw.className).toContain('md:min-h-0');
  });
});

describe('Segmented', () => {
  const options = [
    { value: 'log' as const, label: 'Log' },
    { value: 'linear' as const, label: 'Linear' },
  ];

  it('exposes the pressed state and switches value', () => {
    const onChange = jest.fn();
    render(
      <Segmented options={options} value="log" onChange={onChange} ariaLabel="Axis scale" />,
    );
    const group = screen.getByRole('group', { name: 'Axis scale' });
    expect(within(group).getByRole('button', { name: 'Log' }).getAttribute('aria-pressed')).toBe('true');
    const linear = within(group).getByRole('button', { name: 'Linear' });
    expect(linear.getAttribute('aria-pressed')).toBe('false');
    expectControlContract(linear);
    fireEvent.click(linear);
    expect(onChange).toHaveBeenCalledWith('linear');
  });
});

describe('Chip', () => {
  it('static chip carries its tone and a real 44px remove button', () => {
    const onRemove = jest.fn();
    render(
      <Chip onRemove={onRemove} removeLabel="Remove function filter">
        Engineering
      </Chip>,
    );
    const remove = screen.getByRole('button', { name: 'Remove function filter' });
    expect(remove.className).toContain('min-w-[44px]');
    expect(remove.className).toContain('min-h-[44px]');
    fireEvent.click(remove);
    expect(onRemove).toHaveBeenCalled();
  });

  it('interactive chip is a toggle button', () => {
    const onClick = jest.fn();
    render(
      <Chip selected onClick={onClick}>
        30d
      </Chip>,
    );
    const chip = screen.getByRole('button', { name: '30d' });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expectControlContract(chip);
    fireEvent.click(chip);
    expect(onClick).toHaveBeenCalled();
  });
});

describe('Badge', () => {
  it('is a static span at the badge radius with a token tone', () => {
    render(<Badge tone="warning">Stalled</Badge>);
    const badge = screen.getByText('Stalled');
    expect(badge.tagName).toBe('SPAN');
    expect(badge.className).toContain('rounded-md');
    expect(badge.className).toContain('text-warning');
    expect(badge.className).not.toContain('rounded-full');
  });
});

describe('InfoTip', () => {
  it('renders a named icon trigger rather than a native title', () => {
    render(<InfoTip content="Days from req opened to hire." label="What is time to fill" />);
    const trigger = screen.getByRole('button', { name: 'What is time to fill' });
    expect(trigger.getAttribute('title')).toBeNull();
    expectControlContract(trigger);
  });

  describe('on a screen that cannot hover', () => {
    const originalMatchMedia = window.matchMedia;
    beforeAll(() => {
      window.matchMedia = ((query: string) => ({
        matches: query === '(hover: none)', media: query, onchange: null,
        addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
    });
    afterAll(() => { window.matchMedia = originalMatchMedia; });

    it('opens below instead of off the side of a phone, kept inside the screen edge', () => {
      render(<InfoTip side="left" content="Hours are counted per req." label="About team workload" />);
      fireEvent.click(screen.getByRole('button', { name: 'About team workload' }));
      const tip = screen.getByText('Hours are counted per req.');
      expect(tip.closest('[data-side]')?.getAttribute('data-side')).toBe('bottom');
    });

    it('spends the tap that dismisses it, so nothing underneath is pressed', () => {
      const pressed = jest.fn();
      render(
        <>
          <InfoTip content="Median days a req has been open." label="More info about Median days open" />
          <button type="button" onClick={pressed}>Median time to fill</button>
        </>,
      );
      fireEvent.click(screen.getByRole('button', { name: 'More info about Median days open' }));
      expect(screen.getByText('Median days a req has been open.')).toBeTruthy();
      // A tap inside the tip leaves it open.
      fireEvent.pointerDown(screen.getByText('Median days a req has been open.'));
      expect(screen.getByText('Median days a req has been open.')).toBeTruthy();
      const tile = screen.getByRole('button', { name: 'Median time to fill' });
      fireEvent.pointerDown(tile);
      fireEvent.click(tile);
      expect(pressed).not.toHaveBeenCalled();
      expect(screen.queryByText('Median days a req has been open.')).toBeNull();
      // The next tap is an ordinary one.
      fireEvent.pointerDown(tile);
      fireEvent.click(tile);
      expect(pressed).toHaveBeenCalledTimes(1);
    });

    it('toggles from its own trigger', () => {
      render(<InfoTip content="Hours are counted per req." label="About team workload" />);
      const trigger = screen.getByRole('button', { name: 'About team workload' });
      fireEvent.click(trigger);
      expect(screen.getByText('Hours are counted per req.')).toBeTruthy();
      fireEvent.pointerDown(trigger);
      fireEvent.click(trigger);
      expect(screen.queryByText('Hours are counted per req.')).toBeNull();
    });
  });
});

describe('SelectPopover', () => {
  it('bounds rendered identity options while searching the entire account list', () => {
    const options = Array.from({ length: 10000 }, (unused, index) => ({ value: `account-${index}`, label: `Account ${index}` }));
    render(<SelectPopover label="Accounts" ariaLabel="Review accounts" options={options} selectedValues={[]} onToggle={jest.fn()} maxVisibleOptions={100} />);
    fireEvent.click(screen.getByRole('button', { name: 'Review accounts' }));
    expect(screen.getAllByRole('option')).toHaveLength(100);
    expect(screen.getByText(/Showing 100 of 10,000/)).toBeTruthy();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search accounts' }), { target: { value: 'account-9999' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getByRole('option', { name: 'Account 9999' })).toBeTruthy();
  });
  it('searches a long option list without losing its existing selections', () => {
    const onToggle = jest.fn();
    render(<SelectPopover label="Recruiters" options={Array.from({ length: 30 }, (_, index) => ({ value: `recruiter-${index}`, label: `Recruiter ${index}` }))} selectedValues={['recruiter-1']} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: /recruiter-1/ }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search recruiters' }), { target: { value: 'Recruiter 29' } });
    expect(screen.getAllByRole('option')).toHaveLength(1);
    fireEvent.click(screen.getByRole('option', { name: 'Recruiter 29' }));
    expect(onToggle).toHaveBeenCalledWith('recruiter-29');
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  function renderPopover(onToggle = jest.fn()) {
    render(
      <SelectPopover
        label="Function"
        options={[
          { value: 'Engineering', label: 'Engineering', count: 3 },
          { value: 'Sales', label: 'Sales', count: 0 },
        ]}
        selectedValues={[]}
        onToggle={onToggle}
      />,
    );
    return onToggle;
  }

  it('opens onto the glass surface and lists options as buttons', () => {
    renderPopover();
    fireEvent.click(screen.getByRole('button', { name: /all function/i }));

    const listbox = screen.getByRole('listbox', { name: 'Function options' });
    const surface = listbox.parentElement as HTMLElement;
    expect(surface.className).toContain('glass-panel');
    expect(surface.className).toContain('rounded-xl');
    expect(surface.style.zIndex).toBe('1050');

    const options = within(listbox).getAllByRole('option');
    expect(options).toHaveLength(2);
    options.forEach((o) => {
      expect(o.tagName).toBe('BUTTON');
      expect(o.className).toContain('min-h-[44px]');
    });
  });

  it('reports the toggled value', () => {
    const onToggle = renderPopover();
    fireEvent.click(screen.getByRole('button', { name: /all function/i }));
    fireEvent.click(screen.getByRole('option', { name: /Engineering/ }));
    expect(onToggle).toHaveBeenCalledWith('Engineering');
  });

  it('moves focus with the arrow keys', () => {
    renderPopover();
    fireEvent.click(screen.getByRole('button', { name: /all function/i }));
    const listbox = screen.getByRole('listbox', { name: 'Function options' });
    const options = within(listbox).getAllByRole('option');
    options[0].focus();
    fireEvent.keyDown(options[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[1]);
    fireEvent.keyDown(options[1], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(options[0]);
  });
});

describe('SelectPopover on a phone', () => {
  const ORIGINAL = window.innerWidth;
  afterEach(() => { (window as any).innerWidth = ORIGINAL; window.dispatchEvent(new Event('resize')); });

  it('opens as a sheet with its own scrolling list, a search box and a Done button', () => {
    (window as any).innerWidth = 390;
    const onToggle = jest.fn();
    render(<SelectPopover label="Business Unit" options={Array.from({ length: 12 }, (_, i) => ({ value: `bu-${i}`, label: `Unit ${i}`, count: i }))} selectedValues={['bu-1']} onToggle={onToggle} />);
    fireEvent.click(screen.getByRole('button', { name: /bu-1/ }));
    const sheet = screen.getByRole('dialog');
    expect(sheet.textContent).toContain('Business Unit');
    // No anchored popover: the list is not height-capped, the sheet scrolls.
    const list = screen.getByRole('listbox', { name: 'Business Unit options' });
    expect(list.className).not.toContain('max-h-[280px]');
    expect(screen.getAllByRole('option')).toHaveLength(12);
    fireEvent.click(screen.getByRole('option', { name: /Unit 3/ }));
    expect(onToggle).toHaveBeenCalledWith('bu-3');
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search business unit' }), { target: { value: 'Unit 1' } });
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Unit 1'), expect.stringContaining('Unit 10')]));
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
  });
});
