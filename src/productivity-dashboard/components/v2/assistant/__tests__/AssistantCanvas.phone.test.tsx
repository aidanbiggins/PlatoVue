/**
 * The `/ask` header on a phone: the question, its "?" and one ⋯ menu, then
 * at most one line, and only when it changes how the answers read (a narrowed
 * scope, AI off). Asking lives in the docked composer.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AssistantCanvas } from '../AssistantCanvas';
import { SubViewHeaderNoticeContext } from '../../SubViewHeader';
import type { AskFactPack } from '../../../../types/askTypes';
import type { AssistantTurn } from '../../../../types/assistantTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

let mockAssistant: Record<string, any>;
jest.mock('../../../../hooks/useSoWhat', () => ({ useAssistant: () => mockAssistant }));
jest.mock('../../../../services/analyticsService', () => ({ trackEvent: () => undefined }));

let mockAccess: Record<string, unknown> | null = null;
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: () => mockAccess }));

const pack = {
  meta: {
    sample_sizes: { total_reqs: 1600, total_candidates: 80000 },
    data_window: { days: 90 },
    data_health_score: 82,
  },
} as unknown as AskFactPack;

function turn(): AssistantTurn {
  return {
    id: 'turn-1',
    mode: 'question',
    lane: 'quick',
    question: 'Which reqs are stalled?',
    answer: null,
    status: 'error',
    error: 'The assistant could not finish this answer.',
    scope_id: 'workspace',
    asked_at: '2026-10-30T10:00:00.000Z',
  } as AssistantTurn;
}

function setAssistant(overrides: Record<string, any> = {}) {
  mockAssistant = {
    thread: [],
    pending: false,
    pageLabel: null,
    scope: { kind: 'workspace', pack },
    ask: jest.fn(),
    regenerate: jest.fn(),
    clearThread: jest.fn(),
    setWorkspacePack: jest.fn(),
    evidenceFor: () => ({ forValue: () => ({ kind: 'none', reason: 'test' }), forRow: () => ({ kind: 'none', reason: 'test' }) }),
    carried: null,
    clearCarried: jest.fn(),
    quickModel: 'gpt-5.2-mini',
    deepModel: 'claude-opus-5-20260401',
    hasKey: true,
    ...overrides,
  };
  return mockAssistant;
}

beforeEach(() => {
  mockAccess = null;
  setAssistant();
});

const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('Ask PlatoVue header on a phone', () => {
  it('leaves out the default scope line: the whole workspace says nothing the app bar does not', () => {
    render(<AssistantCanvas pack={pack} />);
    expect(screen.queryByText(/^Whole workspace/)).toBeNull();
    expect(screen.queryByText(/1,600 reqs/)).toBeNull();
  });

  it('says a narrowed scope once: the page being continued, or the filters an admin fixed', () => {
    setAssistant({ pageLabel: 'Command Center', scope: { kind: 'page', pack: {} } });
    const { unmount } = render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Continuing from Command Center')).toBeTruthy();
    unmount();

    setAssistant();
    mockAccess = { lockedFilters: { recruiterIds: ['u1'] } };
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Your filters · 1,600 reqs · 80,000 candidates · last 90 days')).toBeTruthy();
  });

  it('keeps AI off as the one line under the question, with the way to turn it on', () => {
    setAssistant({ hasKey: false });
    const onOpenTab = jest.fn();
    render(<AssistantCanvas pack={pack} onOpenTab={onOpenTab} />);
    expect(screen.getByText('AI off')).toBeTruthy();
    expect(screen.queryByText(/^Whole workspace/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Add a key' }));
    expect(onOpenTab).toHaveBeenCalledWith('ai-settings');
  });

  it('moves Clear conversation into ⋯, first, while there is a conversation, then the page\'s own items', async () => {
    const assistant = setAssistant({ thread: [turn()] });
    const onExport = jest.fn();
    render(
      <AssistantCanvas
        pack={pack}
        headerActions={<button type="button">Export data pack</button>}
        moreItems={[{ key: 'export', label: 'Export data pack', onSelect: onExport, immediate: true }]}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Clear conversation' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export data pack' })).toBeNull();

    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Clear conversation', 'Export data pack']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Clear conversation' }));
    await waitFor(() => expect(assistant.clearThread).toHaveBeenCalledTimes(1));
  });

  it('offers no Clear conversation before there is one', () => {
    render(<AssistantCanvas pack={pack} moreItems={[{ key: 'export', label: 'Export data pack', onSelect: () => undefined }]} />);
    const menu = openMenu();
    expect(within(menu).getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Export data pack']);
  });

  it('shows no line at all when there is nothing to say, and the shell\'s own line when there is', () => {
    const { container, unmount } = render(<AssistantCanvas pack={pack} />);
    expect(container.querySelector('.w-full.space-y-1')).toBeNull();
    unmount();

    render(
      <SubViewHeaderNoticeContext.Provider value={<p>Export failed</p>}>
        <AssistantCanvas pack={pack} />
      </SubViewHeaderNoticeContext.Provider>,
    );
    expect(screen.getByText('Export failed')).toBeTruthy();
  });
});
