import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SpinUpTeamFormV2 } from '../SpinUpTeamFormV2';
import { HiringFreezeFormV2 } from '../HiringFreezeFormV2';
import { RecruiterLeavesFormV2 } from '../RecruiterLeavesFormV2';
import { DataMaskingProvider } from '../../../../../contexts/DataMaskingContext';

/**
 * Accessibility contract: every form control in the scenario parameter forms
 * must expose an accessible name. Before this, visual <label> elements had no
 * htmlFor/id pairing, so screen readers announced "edit text, blank".
 */

function renderWithMasking(ui: React.ReactElement) {
  return render(<DataMaskingProvider>{ui}</DataMaskingProvider>);
}

const FUNCTIONS = [{ value: 'Engineering', openReqCount: 4 }];
const LEVELS = [{ value: 'L4', openReqCount: 3 }];
const JOB_FAMILIES = [{ value: 'Backend', openReqCount: 2 }];

describe('scenario parameter form accessibility', () => {
  test('says why Run scenario is off beside it, in every form (people-32)', () => {
    const { unmount } = renderWithMasking(<SpinUpTeamFormV2 recruiters={[]} hiringManagers={[]} functions={FUNCTIONS} levels={LEVELS} onSubmit={jest.fn()} isRunning={false} />);
    expect(screen.queryByText(/to run\.$/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Target timeline (days)'), { target: { value: '9' } });
    expect(screen.getByText('Enter a timeline from 30 to 180 days to run.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Run scenario/ }).getAttribute('aria-describedby')).toBe('spin-up-team-run-reason');
    unmount();

    renderWithMasking(<HiringFreezeFormV2 jobFamilies={JOB_FAMILIES} levels={LEVELS} onSubmit={jest.fn()} isRunning={false} />);
    expect(screen.queryByText(/to run\.$/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Freeze duration (weeks)'), { target: { value: '27' } });
    expect(screen.getByText('Enter a freeze length from 1 to 26 weeks to run.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Run scenario/ }).getAttribute('aria-describedby')).toBe('hiring-freeze-run-reason');
  });

  test('allows typing a timeline without clamping each digit and validates before running', () => {
    const onSubmit = jest.fn();
    renderWithMasking(<SpinUpTeamFormV2 recruiters={[]} hiringManagers={[]} functions={FUNCTIONS} levels={LEVELS} onSubmit={onSubmit} isRunning={false} />);
    const timeline = screen.getByLabelText('Target timeline (days)') as HTMLInputElement;
    fireEvent.change(timeline, { target: { value: '' } });
    expect(timeline.value).toBe('');
    fireEvent.change(timeline, { target: { value: '9' } });
    expect(timeline.value).toBe('9');
    fireEvent.submit(timeline.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(timeline, { target: { value: '90' } });
    fireEvent.submit(timeline.closest('form')!);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ target_days: 90, headcount: 5 }));
  });

  test('waits for the user to leave a number field before calling it out of range', () => {
    // "3" on the way to "36" is not a mistake; the error comes on blur.
    renderWithMasking(<SpinUpTeamFormV2 recruiters={[]} hiringManagers={[]} functions={FUNCTIONS} levels={LEVELS} onSubmit={jest.fn()} isRunning={false} />);
    const timeline = screen.getByLabelText('Target timeline (days)') as HTMLInputElement;
    expect(timeline.getAttribute('inputmode')).toBe('numeric');
    fireEvent.change(timeline, { target: { value: '3' } });
    expect(screen.queryByText('Enter a whole number from 30 to 180.')).toBeNull();
    fireEvent.blur(timeline);
    expect(screen.getByText('Enter a whole number from 30 to 180.')).toBeTruthy();
    fireEvent.change(timeline, { target: { value: '36' } });
    expect(screen.queryByText('Enter a whole number from 30 to 180.')).toBeNull();
  });

  test('keeps an empty freeze duration editable and rejects out-of-range values', () => {
    const onSubmit = jest.fn();
    renderWithMasking(<HiringFreezeFormV2 jobFamilies={JOB_FAMILIES} levels={LEVELS} onSubmit={onSubmit} isRunning={false} />);
    const duration = screen.getByLabelText('Freeze duration (weeks)') as HTMLInputElement;
    fireEvent.change(duration, { target: { value: '' } });
    expect(duration.value).toBe('');
    fireEvent.change(duration, { target: { value: '27' } });
    fireEvent.submit(duration.closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();
    fireEvent.change(duration, { target: { value: '12' } });
    fireEvent.submit(duration.closest('form')!);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ freeze_weeks: 12 }));
  });

  test('SpinUpTeamFormV2 gives every control an accessible name', () => {
    renderWithMasking(
      <SpinUpTeamFormV2
        recruiters={[{ recruiter_id: 'r1', name: 'Recruiter One' }]}
        hiringManagers={[{ hm_id: 'hm1', name: 'HM One' }]}
        functions={FUNCTIONS}
        levels={LEVELS}
        onSubmit={jest.fn()}
        isRunning={false}
      />
    );

    expect(screen.getByLabelText('Team size')).toBeTruthy();
    expect(screen.getByLabelText('Target timeline (days)')).toBeTruthy();
    expect(screen.getByLabelText('Function')).toBeTruthy();
    expect(screen.getByLabelText('Level')).toBeTruthy();
    expect(screen.getByLabelText('Location type')).toBeTruthy();
    expect(screen.getByLabelText('Hiring manager (optional)')).toBeTruthy();
    // Button group is named rather than labelled (it holds no form control)
    expect(
      screen.getByRole('group', { name: 'Assigned recruiters (optional)' })
    ).toBeTruthy();
  });

  test('HiringFreezeFormV2 gives every control an accessible name', () => {
    renderWithMasking(
      <HiringFreezeFormV2
        jobFamilies={JOB_FAMILIES}
        levels={LEVELS}
        onSubmit={jest.fn()}
        isRunning={false}
      />
    );

    expect(screen.getByLabelText('Freeze duration (weeks)')).toBeTruthy();
    expect(screen.getByLabelText('Candidate action')).toBeTruthy();
    expect(screen.getByLabelText('Scope')).toBeTruthy();

    // The scope filters open reqs by job family, and says so (Spin up's
    // Function, on the same page, is req.function).
    fireEvent.click(screen.getByRole('combobox', { name: 'Scope' }));
    expect(screen.queryByRole('option', { name: /function/i })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: 'Specific job family' }));
    const family = screen.getByRole('combobox', { name: 'Job family' });
    expect(family.textContent).toBe('Select job family...');
    expect(screen.getByText('Pick a job family to run.')).toBeTruthy();
  });

  test('RecruiterLeavesFormV2 gives every control an accessible name', () => {
    renderWithMasking(
      <RecruiterLeavesFormV2
        recruiters={[
          {
            recruiter_id: 'r1',
            name: 'Recruiter One',
            demand_hours: 12,
            utilization: 0.8,
            open_req_count: 3,
          },
        ]}
        onSubmit={jest.fn()}
        isRunning={false}
      />
    );

    expect(screen.getByLabelText('Departing recruiter')).toBeTruthy();
    expect(screen.getByLabelText('Departure date')).toBeTruthy();
    expect(
      screen.getByRole('radiogroup', { name: 'Reassignment strategy' })
    ).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Optimize for fit' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Balance load' })).toBeTruthy();
    // Manual assignment has no per-req UI, so it is not offered as a strategy.
    expect(screen.queryByRole('radio', { name: 'Manual assignment' })).toBeNull();
  });

  test('no form control is left without an accessible name', () => {
    const { container } = renderWithMasking(
      <HiringFreezeFormV2
        jobFamilies={JOB_FAMILIES}
        levels={LEVELS}
        onSubmit={jest.fn()}
        isRunning={false}
      />
    );
    const controls = Array.from(
      container.querySelectorAll('input, select, textarea, [role="combobox"]')
    );
    expect(controls.length).toBeGreaterThan(0);
    controls.forEach((el) => {
      const id = el.getAttribute('id');
      const hasLabel = !!(
        el.getAttribute('aria-label') ||
        el.getAttribute('aria-labelledby') ||
        (id && container.querySelector(`label[for="${id}"]`)) ||
        el.closest('label')
      );
      expect(hasLabel).toBe(true);
    });
  });
});
