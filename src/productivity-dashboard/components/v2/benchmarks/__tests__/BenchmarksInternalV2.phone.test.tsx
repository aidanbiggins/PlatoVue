/**
 * Benchmarks on a phone: the organizations come first, and "Every view of
 * this page is logged" is one quiet line under them. The period and the sort
 * sit in one View sheet. View sits at the right end of its own row, and one
 * full-width line under that row always names the period.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BenchmarksInternalV2 } from '../BenchmarksInternalV2';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ userRole: 'super_admin' }),
}));

const mockList = jest.fn();
jest.mock('../../../../services/benchmarksService', () => ({
  listInternalBenchmarkRows: (...a: any[]) => mockList(...a),
}));

const row = (org: string, name: string, metric: string, value: number | null, n: number, period = 'trailing_90d') => ({
  organization_id: org, organization_name: name, metric_key: metric, period, value, sample_size: n, computed_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
});

const TWO_ORGS = [
  row('a', 'Alpha Co', 'ttf_days', 41.25, 8),
  row('a', 'Alpha Co', 'offer_accept_rate', 0.8, 10),
  row('b', 'Beta Inc', 'ttf_days', 30, 5),
  row('b', 'Beta Inc', 'ttf_days', 99, 50, 'trailing_365d'),
];

describe('Benchmarks on a phone', () => {
  test('the audit line sits under the organizations, once', async () => {
    mockList.mockResolvedValue(TWO_ORGS);
    const { container } = render(<BenchmarksInternalV2 />);
    await screen.findByText('Alpha Co');
    const audit = screen.getAllByText('Every view of this page is logged.');
    expect(audit).toHaveLength(1);
    expect(container.firstElementChild?.lastElementChild).toBe(audit[0]);
  });

  test('a failed load still says the view was logged, under the failure', async () => {
    mockList.mockRejectedValue(new Error('boom'));
    render(<BenchmarksInternalV2 />);
    const alert = await screen.findByRole('alert');
    const audit = screen.getByText('Every view of this page is logged.');
    expect(alert.compareDocumentPosition(audit) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Benchmarks period and sort on a phone', () => {
  test('one line names the period and the sort; no period switch or Sort row above the cards', async () => {
    mockList.mockResolvedValue(TWO_ORGS);
    render(<BenchmarksInternalV2 />);
    await screen.findByText('Alpha Co');
    expect(screen.queryByRole('button', { name: /365 days/ })).toBeNull();
    expect(screen.queryByText('Sort by')).toBeNull();
    expect(screen.getByText('Trailing 90 days · sorted by organization, A to Z')).toBeTruthy();
  });

  test('View is at the right end of the control row and the line is under that row, not beside it', async () => {
    mockList.mockResolvedValue(TWO_ORGS);
    render(<BenchmarksInternalV2 />);
    await screen.findByText('Alpha Co');
    const view = screen.getByRole('button', { name: /^View options:/ });
    const line = screen.getByText('Trailing 90 days · sorted by organization, A to Z');
    const row = view.parentElement as HTMLElement;
    expect(row.className).toContain('justify-end');
    expect(row.contains(line)).toBe(false);
    expect(row.nextElementSibling).toBe(line);
  });

  test('the View sheet changes the period and the sort, and the line says so', async () => {
    mockList.mockResolvedValue(TWO_ORGS);
    render(<BenchmarksInternalV2 />);
    await screen.findByText('Alpha Co');
    fireEvent.click(screen.getByRole('button', { name: 'View options: Trailing 90 days · sorted by organization, A to Z' }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('button', { name: /365 days/ }));
    await waitFor(() => expect(screen.getAllByText('99.0d').length).toBeGreaterThan(0));
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Organization, Z to A' }));
    await waitFor(() => expect(screen.getByText('Trailing 365 days · sorted by organization, Z to A')).toBeTruthy());
  });
});
