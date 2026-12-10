import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getSlaPolicies, SlaSettingsTabV2 } from '../SlaSettingsTabV2';
import { DEFAULT_SLA_POLICIES } from '../../../types/slaTypes';

let mockOrgId = 'validation-org';
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: mockOrgId } }) }));

describe('SLA settings validation', () => {
  beforeEach(() => { localStorage.clear(); mockOrgId = 'validation-org'; });

  it('prefers organization targets over browser-local targets, including an empty policy list', () => {
    localStorage.setItem('platovue_sla_policies_validation-org', JSON.stringify(DEFAULT_SLA_POLICIES));
    expect(getSlaPolicies(mockOrgId, [])).toEqual([]);
    const configured = [{ ...DEFAULT_SLA_POLICIES[0], sla_hours: 57 }];
    render(<SlaSettingsTabV2 configuredPolicies={configured} />);
    expect((screen.getAllByRole('spinbutton')[0] as HTMLInputElement).value).toBe('57');
  });

  it('retains edits after a rejected organization save and allows retry', async () => {
    const onSave = jest.fn().mockResolvedValueOnce({ saved: false, error: 'Try again later.' }).mockResolvedValue({ saved: true });
    render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} onSave={onSave} />);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '57' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    expect((await screen.findByRole('alert')).textContent).toContain('Try again later.');
    expect((screen.getAllByRole('spinbutton')[0] as HTMLInputElement).value).toBe('57');
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    await waitFor(() => expect(screen.getByText('Response targets saved for this organization.')).toBeTruthy());
    expect(onSave).toHaveBeenLastCalledWith(expect.arrayContaining([expect.objectContaining({ sla_hours: 57 })]));
    expect((screen.getAllByRole('spinbutton')[0] as HTMLInputElement).value).toBe('57');
    expect(localStorage.getItem('platovue_sla_policies_validation-org')).toBeNull();
  });

  it('locks controls during a save and ignores completion after an organization switch', async () => {
    let resolveSave!: (result: { saved: boolean }) => void;
    const onSave = jest.fn(() => new Promise<{ saved: boolean }>(resolve => { resolveSave = resolve; }));
    const { rerender } = render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} onSave={onSave} />);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '57' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    expect(screen.getAllByRole('spinbutton')[0].closest('fieldset')?.disabled).toBe(true);
    mockOrgId = 'other-org';
    rerender(<SlaSettingsTabV2 configuredPolicies={[{ ...DEFAULT_SLA_POLICIES[0], sla_hours: 96 }]} onSave={onSave} />);
    await act(async () => resolveSave({ saved: true }));
    expect((screen.getAllByRole('spinbutton')[0] as HTMLInputElement).value).toBe('96');
    expect(screen.getAllByRole('spinbutton')[0].closest('fieldset')?.disabled).toBe(false);
    expect(screen.queryByText('Response targets saved for this organization.')).toBeNull();
  });

  it('does not overwrite an unsaved draft when shared configuration refreshes', () => {
    const { rerender } = render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} />);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '57' } });
    rerender(<SlaSettingsTabV2 configuredPolicies={[{ ...DEFAULT_SLA_POLICIES[0], sla_hours: 96 }]} />);
    expect((screen.getAllByRole('spinbutton')[0] as HTMLInputElement).value).toBe('57');
  });

  it('offers only funnel stages without a target, and hides Add when every stage has one', () => {
    const { unmount } = render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES} />);
    expect(screen.queryByText('Add a stage')).toBeNull();
    // A funnel stage is turned off with Enabled, never deleted.
    expect(screen.queryByRole('button', { name: /^Remove the/ })).toBeNull();
    unmount();

    render(<SlaSettingsTabV2 configuredPolicies={DEFAULT_SLA_POLICIES.filter(p => p.stage_key !== 'ONSITE')} />);
    expect(screen.getByText('Add a stage')).toBeTruthy();
    expect(screen.queryByLabelText('Stage key')).toBeNull();
    const count = screen.getAllByRole('row').length;
    fireEvent.click(screen.getByLabelText('Stage'));
    const options = screen.getAllByRole('option').map(o => o.textContent);
    expect(options).toEqual(['Onsite']);
    fireEvent.click(screen.getByRole('option', { name: 'Onsite' }));
    expect((screen.getByLabelText('Display name') as HTMLInputElement).value).toBe('Onsite');
    fireEvent.click(screen.getByRole('button', { name: 'Add', exact: true }));
    expect(screen.getAllByRole('row')).toHaveLength(count + 1);
    expect(screen.queryByText('Add a stage')).toBeNull();
  });

  it('keeps invalid hours out of saved policies', () => {
    render(<SlaSettingsTabV2 />);
    fireEvent.change(screen.getAllByRole('spinbutton')[0], { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    expect(screen.getByRole('alert').textContent).toContain('between 1 and 720 hours');
    expect(localStorage.getItem('platovue_sla_policies_validation-org')).toBeNull();
  });
});
