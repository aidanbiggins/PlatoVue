import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { BlueprintMarket } from '../BlueprintMarket';

jest.mock('../../../../services/blueprint/talentMarketClient', () => {
  class TalentMarketUnavailable extends Error {}
  return { fetchTalentMarket: jest.fn(), TalentMarketUnavailable };
});

const ORG = '10000000-0000-0000-0000-00000000000a';
const ANSWER = {
  occupation: { code: '172071', name: 'Electrical Engineers', how: 'listed', options: [{ code: '172071', name: 'Electrical Engineers' }, { code: '172199', name: 'Engineers, All Other' }] },
  place: { office: 'Eugene, OR', code: '0021660', name: 'Eugene, OR', how: 'named', options: [{ code: '0021660', name: 'Eugene, OR' }] },
  bls: { status: 'ready', year: 2025, national: { employment: 198750, medianWage: 120630 }, area: { employment: 480, medianWage: 110280, locationQuotient: null }, placeIsNational: false, fetchedAt: '2026-10-22T00:00:00Z' },
  pdl: { status: 'not_configured', title: 'Controls Engineer', where: 'Eugene, OR' },
  sources: { onet: '30.2' },
};

function mockAnswer(answer: unknown) {
  const { fetchTalentMarket } = require('../../../../services/blueprint/talentMarketClient');
  fetchTalentMarket.mockResolvedValue(answer);
  return fetchTalentMarket as jest.Mock;
}

describe('BlueprintMarket', () => {
  test('names the occupation and metro, shows BLS figures with the US beside them, and says a suppressed cell is not published', async () => {
    const fetchMock = mockAnswer(ANSWER);
    render(<BlueprintMarket organizationId={ORG} title="Controls Engineer" office="Eugene, OR" canSave={false} />);
    await waitFor(() => expect(screen.getByText(/US 198,750/)).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, title: 'Controls Engineer', office: 'Eugene, OR' }), expect.anything());
    expect(screen.getByText(/US \$120,630/)).toBeTruthy();
    expect(screen.getByText('Not published for this area')).toBeTruthy();
    expect(screen.getByText('Needs a People Data Labs key on the server')).toBeTruthy();
    expect(document.body.textContent).toMatch(/BLS Occupational Employment and Wage Statistics, May 2025/);
    expect(document.body.textContent).toMatch(/O\*NET 30\.2 titles \(U\.S\. Department of Labor, CC BY 4\.0\)/);
  });

  test('a PDL count names its title, place and date', async () => {
    mockAnswer({ ...ANSWER, pdl: { status: 'ready', title: 'Controls Engineer', where: 'Eugene, OR', total: 1234, fetchedAt: '2026-10-22T12:00:00Z' } });
    render(<BlueprintMarket organizationId={ORG} title="Controls Engineer" office="Eugene, OR" canSave={false} />);
    await waitFor(() => expect(screen.getByText(/list "Controls Engineer" as their current title in Eugene, OR/)).toBeTruthy());
    expect(document.body.textContent).toMatch(/People Data Labs, Oct 2\d, 2026/);
  });

  test('a place that is not a metro by name asks for one; without a title nothing is fetched', async () => {
    const fetchMock = mockAnswer({ ...ANSWER, place: { office: 'Lakeside, OR', code: null, name: null, how: null, options: [{ code: '0021660', name: 'Eugene, OR' }] }, bls: { ...ANSWER.bls, area: null, placeIsNational: true } });
    const { rerender } = render(<BlueprintMarket organizationId={ORG} title="Controls Engineer" office="Lakeside, OR" canSave />);
    await waitFor(() => expect(screen.getByText(/Lakeside, OR is not a metro by name: pick the one it's in/)).toBeTruthy());
    fetchMock.mockClear();
    rerender(<BlueprintMarket organizationId={ORG} title={null} office="Lakeside, OR" canSave />);
    expect(screen.getByText('Type a job title above to see the market for it.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
