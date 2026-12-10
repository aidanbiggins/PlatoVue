import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { DataMaskingSettingsV2 } from '../DataMaskingSettingsV2';
import { SETTINGS_ARTICLES } from '../../../help/guides/settings';

// Mock DataMaskingContext — closure variables survive resetMocks
let mockIsMasked = false;
const mockToggleMasking = jest.fn();

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useDataMasking: () => ({
    isMasked: mockIsMasked,
    toggleMasking: mockToggleMasking,
    mask: (v: string) => v,
  }),
}));

beforeEach(() => {
  mockIsMasked = false;
  mockToggleMasking.mockClear();
});

describe('DataMaskingSettingsV2', () => {
  // The switch is a per-device display setting (candidate names design, D11):
  // its copy says what this screen paints, never who is allowed to see a name.
  it('renders toggle in disabled state by default', () => {
    render(<DataMaskingSettingsV2 />);

    expect(screen.getByText('Mask personal data')).toBeTruthy();
    expect(screen.getByText('Names you are allowed to see are shown as recorded.')).toBeTruthy();
    expect(screen.queryByText(/Names are replaced with pseudonyms/)).toBeNull();

    const toggle = screen.getByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('false');
  });

  it('renders toggle in enabled state when masked', () => {
    mockIsMasked = true;
    render(<DataMaskingSettingsV2 />);

    expect(screen.getByText('Names are replaced with pseudonyms on this device.')).toBeTruthy();
    expect(screen.queryByText(/Names you are allowed to see/)).toBeNull();

    const toggle = screen.getByRole('switch');
    expect(toggle.getAttribute('aria-checked')).toBe('true');
  });

  it('calls toggleMasking when toggle is clicked', () => {
    render(<DataMaskingSettingsV2 />);

    const toggle = screen.getByRole('switch');
    fireEvent.click(toggle);

    expect(mockToggleMasking).toHaveBeenCalledTimes(1);
  });

  it('says who decides candidate-name visibility, in either state', () => {
    const { unmount } = render(<DataMaskingSettingsV2 />);
    expect(screen.getByText(/Who can see candidate names is set by an organization admin/)).toBeTruthy();
    unmount();

    mockIsMasked = true;
    render(<DataMaskingSettingsV2 />);
    expect(screen.getByText(/Who can see candidate names is set by an organization admin/)).toBeTruthy();
  });

  it('renders "What gets masked" section with all items', () => {
    render(<DataMaskingSettingsV2 />);

    expect(screen.getByText('What gets masked')).toBeTruthy();
    // Candidate names are masked only for accounts that can see them at all;
    // the list must not promise to hide something the switch never receives.
    expect(screen.getByText('Recruiter and hiring manager names, and candidate names when your account can view them')).toBeTruthy();
    expect(screen.queryByText(/Recruiter, candidate, and hiring manager names/)).toBeNull();
    expect(screen.getByText(/Email addresses/)).toBeTruthy();
    expect(screen.getByText(/Identifiers/)).toBeTruthy();
    expect(screen.getByText('Person_04217')).toBeTruthy();
    expect(screen.getByText('user418362@masked.example')).toBeTruthy();
    expect(screen.getByText('ID_004217')).toBeTruthy();
  });

  it('leaves when to use it, and that masking is consistent, to the page\'s help', () => {
    render(<DataMaskingSettingsV2 />);

    expect(screen.queryByText('When to use')).toBeNull();
    expect(screen.queryByText(/Masking is consistent/)).toBeNull();
    const article = SETTINGS_ARTICLES.find(a => a.id === 'settings-data-masking');
    const help = (article?.sections ?? []).flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join('\n');
    expect(help).toMatch(/Screen sharing/);
    expect(help).toMatch(/screenshots/i);
    expect(help).toMatch(/Demos where real employee data/);
    expect(help).toMatch(/Masking is consistent/);
  });

  it('shows browser-local storage note', () => {
    render(<DataMaskingSettingsV2 />);

    expect(screen.getByText(/stored locally in your browser/)).toBeTruthy();
  });
});
