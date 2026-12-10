/**
 * ShareReportButton — the sender's side of "Send a link".
 *
 * The modal has to be honest about two things before anything is created:
 * how long the link lives, and what it does not carry. After that it is a
 * URL to copy and a list to revoke from.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { ShareReportButton } from '../ShareReportButton';
import { PageMoreMenu } from '../../common/PageMoreMenu';
import type { WeeklyHiringUpdatePack } from '../../../../services/weeklyHiringUpdateService';

jest.mock('../../../../services/reportShareService', () => ({
  createHiringUpdateShare: jest.fn(),
  listMyShares: jest.fn(),
  revokeShare: jest.fn(),
  SHARE_EXPIRY_DAYS: [7, 30, 90],
  DEFAULT_SHARE_EXPIRY_DAYS: 30,
  HIRING_UPDATE_KIND: 'hiring-update',
}));

jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: jest.fn(),
}));

const shareService = require('../../../../services/reportShareService');
const { useAuth } = require('../../../../../contexts/AuthContext');

const PACK = {
  window: { lastWeekLabel: 'Aug 30 – Sep 5' },
  rolesFilled: { total: 0, rows: [], groups: [] },
} as unknown as WeeklyHiringUpdatePack;

function liveShare(overrides: Record<string, unknown> = {}) {
  return {
    id: 'share-1',
    title: 'Weekly hiring update — week of Aug 30 – Sep 5',
    url: 'https://app.platovue.com/share/tok-live',
    createdAt: new Date('2026-09-01T00:00:00.000Z'),
    expiresAt: new Date('2026-10-01T00:00:00.000Z'),
    revokedAt: null,
    viewCount: 3,
    isLive: true,
    ...overrides,
  };
}

beforeEach(() => {
  useAuth.mockReturnValue({ currentOrg: { id: 'org-1', name: 'Contoso Ltd' } });
  shareService.listMyShares.mockResolvedValue([]);
  shareService.createHiringUpdateShare.mockResolvedValue({
    id: 'share-1',
    token: 'tok-live',
    url: 'https://app.platovue.com/share/tok-live',
    expiresAt: new Date('2026-10-08T00:00:00.000Z'),
  });
  shareService.revokeShare.mockResolvedValue(undefined);
});

async function openModal(maskNames = false) {
  render(<ShareReportButton pack={PACK} orgName="Contoso Ltd" maskNames={maskNames} />);
  fireEvent.click(screen.getByRole('button', { name: /Send a link/i }));
  await screen.findByRole('heading', { name: 'Send a link' });
}

describe('ShareReportButton', () => {
  it('retains the sharing dialog through its exit motion', async () => {
    await openModal();
    const dialog = screen.getByRole('dialog', { name: 'Send a link' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
    expect(dialog.isConnected).toBe(true);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  });

  it('animates the revoke confirmation away without closing the sharing dialog', async () => {
    shareService.listMyShares.mockResolvedValue([liveShare()]);
    await openModal();
    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    const dialog = await screen.findByRole('dialog', { name: 'Revoke this link?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
    expect(dialog.isConnected).toBe(true);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(screen.getByRole('dialog', { name: 'Send a link' })).toBeTruthy();
    expect(shareService.revokeShare).not.toHaveBeenCalled();
  });

  it('offers the action without opening anything', () => {
    render(<ShareReportButton pack={PACK} />);
    expect(screen.getByRole('button', { name: /Send a link/i })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Send a link' })).toBeNull();
  });

  it('defaults to 30 days and says what the link does not carry', async () => {
    await openModal();
    expect(screen.getByRole('button', { name: '30 days' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '7 days' }).getAttribute('aria-pressed')).toBe('false');
    expect(
      screen.getByText(/new-hire names are never included/i),
    ).toBeTruthy();
  });

  it('creates a link with the chosen expiry and the privacy-mode flag', async () => {
    await openModal(true);
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    fireEvent.click(screen.getByRole('button', { name: /Create link/i }));

    await waitFor(() => expect(shareService.createHiringUpdateShare).toHaveBeenCalledTimes(1));
    expect(shareService.createHiringUpdateShare).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: 'org-1', expiresInDays: 7, maskNames: true }),
    );
  });

  it('shows the URL read-only, with a copy button and an open link', async () => {
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: /Create link/i }));

    const field = (await screen.findByLabelText('Share link')) as HTMLInputElement;
    expect(field.value).toBe('https://app.platovue.com/share/tok-live');
    expect(field.readOnly).toBe(true);
    expect(screen.getByRole('link', { name: /Open/i }).getAttribute('href')).toBe(
      'https://app.platovue.com/share/tok-live',
    );

    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://app.platovue.com/share/tok-live'));
    await screen.findByText('Copied');
  });

  it('reports a failure instead of pretending a link exists', async () => {
    shareService.createHiringUpdateShare.mockRejectedValue(new Error('permission denied'));
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: /Create link/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('permission denied');
    expect(screen.queryByLabelText('Share link')).toBeNull();
  });

  it('lists links already shared, with views and expiry', async () => {
    shareService.listMyShares.mockResolvedValue([liveShare()]);
    await openModal();
    expect(await screen.findByText(/3 views/)).toBeTruthy();
    expect(screen.getByText(/Expires/)).toBeTruthy();
  });

  it('revokes only after the confirmation is accepted', async () => {
    shareService.listMyShares.mockResolvedValue([liveShare()]);
    await openModal();

    fireEvent.click(await screen.findByRole('button', { name: 'Revoke' }));
    await screen.findByRole('heading', { name: 'Revoke this link?' });
    expect(shareService.revokeShare).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Revoke link' }));
    await waitFor(() => expect(shareService.revokeShare).toHaveBeenCalledWith('share-1'));
  });

  it('offers no Revoke on a link that is already dead', async () => {
    shareService.listMyShares.mockResolvedValue([
      liveShare({ id: 'share-2', isLive: false, revokedAt: new Date('2026-09-02T00:00:00.000Z') }),
    ]);
    await openModal();
    expect(await screen.findByText(/Revoked/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
  });

  it('opens a fresh form each time, never the last link', async () => {
    await openModal();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    fireEvent.click(screen.getByRole('button', { name: /Create link/i }));
    await screen.findByLabelText('Share link');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Send a link' })).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /Send a link/i }));
    await screen.findByRole('heading', { name: 'Send a link' });
    expect(screen.queryByLabelText('Share link')).toBeNull();
    expect(screen.getByRole('button', { name: '30 days' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('ShareReportButton opened by the page', () => {
  it('shows no button of its own with hideTrigger, and opens and closes through open / onOpenChange', async () => {
    const onOpenChange = jest.fn();
    const { rerender } = render(<ShareReportButton pack={PACK} open={false} onOpenChange={onOpenChange} hideTrigger />);
    expect(screen.queryByRole('button', { name: /Send a link/i })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<ShareReportButton pack={PACK} open onOpenChange={onOpenChange} hideTrigger />);
    const dialog = await screen.findByRole('dialog', { name: 'Send a link' });
    await waitFor(() => expect(shareService.listMyShares).toHaveBeenCalledWith('hiring-update', 'org-1'));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    // The page holds the state: until it says closed, the dialog stays.
    expect(dialog.isConnected).toBe(true);
    rerender(<ShareReportButton pack={PACK} open={false} onOpenChange={onOpenChange} hideTrigger />);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  });

  it('keeps its button with open / onOpenChange alone, the tap asking the page to open', () => {
    const onOpenChange = jest.fn();
    render(<ShareReportButton pack={PACK} open={false} onOpenChange={onOpenChange} />);
    fireEvent.click(screen.getByRole('button', { name: /Send a link/i }));
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('starts a fresh form when the page opens it again', async () => {
    const Page = ({ open }: { open: boolean }) => <ShareReportButton pack={PACK} open={open} hideTrigger />;
    const { rerender } = render(<Page open />);
    await screen.findByRole('heading', { name: 'Send a link' });
    fireEvent.click(screen.getByRole('button', { name: /Create link/i }));
    await screen.findByLabelText('Share link');
    rerender(<Page open={false} />);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Send a link' })).toBeNull());
    rerender(<Page open />);
    await screen.findByRole('heading', { name: 'Send a link' });
    expect(screen.queryByLabelText('Share link')).toBeNull();
    expect(screen.getByRole('button', { name: /Create link/i })).toBeTruthy();
  });

  it('opens from a ⋯ item once the menu has closed, and hands focus back to ⋯ when it closes', async () => {
    const onAfterClose = jest.fn();
    function Page() {
      const [open, setOpen] = React.useState(false);
      const moreRef = React.useRef<HTMLButtonElement | null>(null);
      return (
        <>
          <PageMoreMenu ref={moreRef} items={[{ label: 'Send a link', onSelect: () => setOpen(true) }]} />
          <ShareReportButton
            pack={PACK}
            open={open}
            onOpenChange={setOpen}
            hideTrigger
            onAfterClose={() => { onAfterClose(); moreRef.current?.focus(); }}
          />
        </>
      );
    }
    render(<Page />);
    const more = screen.getByRole('button', { name: 'More for this page' });
    fireEvent.keyDown(more, { key: 'ArrowDown' });
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Send a link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Send a link' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel', exact: true }));
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(onAfterClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(more);
  });
});
