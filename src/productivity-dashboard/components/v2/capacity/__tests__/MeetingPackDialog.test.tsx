import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { MeetingPackDialog } from '../MeetingPackDialog';
import { formatMeetingPack } from '../../../../services/rebalanceDecisionService';
import type { RebalanceDecision } from '../../../../types/rebalanceDecisionTypes';

// Mock GlassModal to render children (and its footer) directly
jest.mock('../../../common', () => ({
  GlassModal: ({ open, children, title, subtitle, onClose, footer }: any) => open === false ? null : (
    <div data-testid="glass-modal" role="dialog" aria-label={title}>
      <div data-testid="modal-title">{title}</div>
      <div data-testid="modal-subtitle">{subtitle}</div>
      <button data-testid="modal-close" onClick={onClose}>Close</button>
      {children}
      <div data-testid="modal-footer">{footer}</div>
    </div>
  ),
  BUTTON: { primary: 'primary', secondary: 'secondary', ghost: 'ghost', danger: 'danger' },
}));

// Mock the service functions
jest.mock('../../../../services/rebalanceDecisionService', () => {
  const actual = jest.requireActual('../../../../services/rebalanceDecisionService');
  return {
    ...actual,
    formatMeetingPack: jest.fn(() => '# Meeting Pack — 2026-W08\n\nTest content'),
    exportMeetingPackMarkdown: jest.fn(),
  };
});

const mockDecision: RebalanceDecision = {
  decision_id: 'dec_1',
  week_key: '2026-W08',
  recommendation: {
    reqId: 'REQ-100',
    reqTitle: 'Senior Backend Engineer',
    fromRecruiterId: 'rec-alice',
    fromRecruiterName: 'Alice',
    fromUtilization: 1.2,
    toRecruiterId: 'rec-bob',
    toRecruiterName: 'Bob',
    toUtilization: 0.6,
    rationale: 'Rebalance',
    demandImpact: 10,
    rank: 1,
  },
  status: 'ACCEPTED',
  reason: null,
  shown_at: '2026-02-16T10:00:00.000Z',
  decided_at: '2026-02-17T15:00:00.000Z',
  projected_utilizations: { from_recruiter_util_after: 0.9, to_recruiter_util_after: 0.9 },
  owner: null,
  due_date: null,
  follow_through_status: null,
  follow_through_note: null,
};

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  decisions: [mockDecision],
  weekKey: '2026-W08',
  privacyMode: 'normal' as const,
  onCopy: jest.fn().mockResolvedValue(true),
  onExport: jest.fn(),
};

describe('MeetingPackDialog', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (formatMeetingPack as jest.Mock).mockReturnValue('# Meeting Pack — 2026-W08\n\nTest content');
    defaultProps.onCopy.mockResolvedValue(true);
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(<MeetingPackDialog {...defaultProps} isOpen={false} />);
    expect(container.innerHTML).toBe('');
  });

  it('renders the modal with title and subtitle when open', () => {
    render(<MeetingPackDialog {...defaultProps} />);
    expect(screen.getByRole('dialog', { name: /meeting pack/i })).toBeTruthy();
    expect(screen.getByTestId('modal-title').textContent).toContain('Meeting pack');
    expect(screen.getByTestId('modal-subtitle').textContent).toContain('2026-W08');
  });

  it('renders preview pane with formatted text', () => {
    render(<MeetingPackDialog {...defaultProps} />);
    expect(screen.getByRole('region', { name: /meeting pack preview/i }).textContent).toContain('Test content');
  });

  it('renders all status filter pills', () => {
    render(<MeetingPackDialog {...defaultProps} />);
    expect(screen.getByText('ACCEPTED')).toBeTruthy();
    expect(screen.getByText('REJECTED')).toBeTruthy();
    expect(screen.getByText('DEFERRED')).toBeTruthy();
    expect(screen.getByText('PENDING')).toBeTruthy();
  });

  it('calls onClose when the close button is clicked', () => {
    render(<MeetingPackDialog {...defaultProps} />);
    fireEvent.click(screen.getByTestId('modal-close'));
    expect(defaultProps.onClose).toHaveBeenCalled();
  });

  it('updates preview when status filter is toggled', () => {
    render(<MeetingPackDialog {...defaultProps} />);

    // Click REJECTED pill to deselect it
    fireEvent.click(screen.getByText('REJECTED'));

    // formatMeetingPack should be called again with REJECTED removed
    expect(formatMeetingPack).toHaveBeenLastCalledWith(
      expect.any(Array),
      '2026-W08',
      expect.objectContaining({
        includeStatuses: expect.not.arrayContaining(['REJECTED']),
      })
    );
  });

  it('does not allow deselecting all statuses', () => {
    render(<MeetingPackDialog {...defaultProps} />);

    // Deselect 3 of 4
    fireEvent.click(screen.getByText('REJECTED'));
    fireEvent.click(screen.getByText('DEFERRED'));
    fireEvent.click(screen.getByText('PENDING'));

    // Try to deselect the last one (ACCEPTED)
    fireEvent.click(screen.getByText('ACCEPTED'));

    // Should still have ACCEPTED selected
    expect(formatMeetingPack).toHaveBeenLastCalledWith(
      expect.any(Array),
      '2026-W08',
      expect.objectContaining({
        includeStatuses: ['ACCEPTED'],
      })
    );
  });

  it('calls onCopy and shows success state', async () => {
    render(<MeetingPackDialog {...defaultProps} />);

    const copyBtn = screen.getByText('Copy');
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(defaultProps.onCopy).toHaveBeenCalledWith(expect.stringContaining('Test content'));
    });

    // Should show "Copied" text
    await waitFor(() => {
      expect(screen.getByText('Copied')).toBeTruthy();
    });
  });

  it('calls onExport when Download markdown is clicked', () => {
    render(<MeetingPackDialog {...defaultProps} />);

    fireEvent.click(screen.getByText('Download markdown'));
    expect(defaultProps.onExport).toHaveBeenCalledWith(
      expect.stringContaining('Test content'),
      '2026-W08'
    );
  });

  it('shows Anonymized badge when privacyMode is anonymized', () => {
    render(<MeetingPackDialog {...defaultProps} privacyMode="anonymized" />);
    expect(screen.getByText('Anonymized')).toBeTruthy();
  });

  it('does not show Anonymized badge in normal mode', () => {
    render(<MeetingPackDialog {...defaultProps} privacyMode="normal" />);
    expect(screen.queryByText('Anonymized')).toBeNull();
  });

  describe('AI enhancement', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      (formatMeetingPack as jest.Mock).mockReturnValue('# Meeting Pack — 2026-W08\n\nTest content');
      defaultProps.onCopy.mockResolvedValue(true);
    });

    it('shows no AI bar when aiEnabled is falsy', () => {
      render(<MeetingPackDialog {...defaultProps} />);
      expect(screen.queryByText('AI Narration')).toBeNull();
    });

    it('shows idle "Enhance with AI" button when aiEnabled and no narration', () => {
      render(<MeetingPackDialog {...defaultProps} aiEnabled={true} />);
      expect(screen.getByText('AI Narration')).toBeTruthy();
      expect(screen.getByText('Enhance with AI')).toBeTruthy();
    });

    it('shows "Generating…" when aiLoading', () => {
      render(<MeetingPackDialog {...defaultProps} aiEnabled={true} aiLoading={true} />);
      expect(screen.getByText('Generating…')).toBeTruthy();
    });

    it('shows validated AI panel when aiNarration provided', () => {
      const narration = {
        summary: 'Test summary',
        key_risks: ['Risk 1'],
        recommendation: 'Do X',
        generated_by: 'test',
        validated: true,
      };
      render(<MeetingPackDialog {...defaultProps} aiEnabled={true} aiNarration={narration} />);
      expect(screen.getByText('Test summary')).toBeTruthy();
      expect(screen.getByText('Risk 1')).toBeTruthy();
      expect(screen.getByText('Do X')).toBeTruthy();
      expect(screen.getByText('Generated')).toBeTruthy();
      expect(screen.getByText((content) => content.includes('AI-generated by test'))).toBeTruthy();
    });

    it('shows fallback warning when aiFallbackReason set', () => {
      render(
        <MeetingPackDialog
          {...defaultProps}
          aiEnabled={true}
          aiFallbackReason="Validation failed"
        />
      );
      expect(screen.getByText('Validation failed')).toBeTruthy();
      // Should not show the enhance button when fallback reason is present
      expect(screen.queryByText('Enhance with AI')).toBeNull();
    });
  });
});
