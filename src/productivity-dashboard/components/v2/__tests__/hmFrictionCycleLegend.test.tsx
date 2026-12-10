// HM friction's "HM review" segment times the stage other pages call "HM
// screen". Its legend entry says so, so the two names read as one stage.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { CycleLegend } from '../HMFrictionTabV2';

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: jest.fn() }));

describe('HM friction cycle legend', () => {
  it('names the HM screen stage behind "HM review" and lists only drawn steps', () => {
    render(<CycleLegend keys={['hmReview', 'feedback']} />);
    expect(screen.getByText('HM review').closest('span')?.getAttribute('title'))
      .toBe('Time in the HM screen stage, from HM screen to onsite.');
    expect(screen.getByText('Feedback wait').closest('span')?.getAttribute('title')).toBeNull();
    expect(screen.queryByText('Sourcing')).toBeNull();
  });
});
