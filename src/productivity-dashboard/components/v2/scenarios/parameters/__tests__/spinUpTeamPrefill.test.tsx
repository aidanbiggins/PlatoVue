/**
 * Spin up a team's Function and Level from a link (Hiring blueprint's "Model
 * a team of these"). A value the list holds shows in the field and runs; one
 * it does not hold leaves the field empty and says so under it, and Run waits
 * for a pick. What runs is always what the field shows.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SpinUpTeamFormV2 } from '../SpinUpTeamFormV2';

jest.mock('../../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));

const FUNCTIONS = [{ value: 'Design', openReqCount: 0 }, { value: 'Engineering', openReqCount: 2 }];
const LEVELS = [{ value: 'L4', openReqCount: 1 }, { value: 'Senior', openReqCount: 2 }];

function renderForm(props: { defaultFunction?: string; defaultLevel?: string } = {}) {
  const onSubmit = jest.fn();
  render(<SpinUpTeamFormV2 recruiters={[]} hiringManagers={[]} functions={FUNCTIONS} levels={LEVELS} onSubmit={onSubmit} isRunning={false} {...props} />);
  const field = (name: string) => screen.getByRole('combobox', { name });
  const run = () => screen.getByRole('button', { name: /Run scenario/ }) as HTMLButtonElement;
  return { onSubmit, field, run };
}

describe('Spin up a team: function and level from a link', () => {
  test('a function and level on the list show in their fields and are what runs', () => {
    const { onSubmit, field, run } = renderForm({ defaultFunction: 'Engineering', defaultLevel: 'Senior' });
    expect(field('Function').textContent).toBe('Engineering');
    expect(field('Level').textContent).toBe('Senior');
    expect(screen.queryByText(/No req in your data has/)).toBeNull();
    fireEvent.click(run());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      role_profile: expect.objectContaining({ function: 'Engineering', level: 'Senior' }),
    }));
  });

  test('a function the list does not hold leaves the field empty, says so, and waits for a pick', () => {
    const { onSubmit, field, run } = renderForm({ defaultFunction: 'Backend', defaultLevel: 'Senior' });
    expect(field('Function').textContent).toBe('Select function...');
    expect(screen.getByText('No req in your data has the function "Backend". Pick one from the list.')).toBeTruthy();
    // The note is the field's description, so a screen reader hears it too.
    expect(field('Function').getAttribute('aria-describedby')).toBeTruthy();
    expect(run().disabled).toBe(true);
    expect(screen.getByText('Pick a function to run.')).toBeTruthy();
    fireEvent.submit(run().closest('form')!);
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(field('Function'));
    expect(screen.queryByRole('option', { name: /Backend/ })).toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /Engineering/ }));
    expect(field('Function').textContent).toBe('Engineering');
    expect(screen.queryByText(/No req in your data has/)).toBeNull();
    fireEvent.click(run());
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      role_profile: expect.objectContaining({ function: 'Engineering', level: 'Senior' }),
    }));
  });

  test('a level the list does not hold is handled the same way', () => {
    const { field, run } = renderForm({ defaultFunction: 'Engineering', defaultLevel: 'Staff' });
    expect(field('Level').textContent).toBe('Select level...');
    expect(screen.getByText('No req in your data has the level "Staff". Pick one from the list.')).toBeTruthy();
    expect(run().disabled).toBe(true);
    expect(screen.getByText('Pick a level to run.')).toBeTruthy();
  });

  test('a function with no level (any level on the blueprint) leaves the level to pick, not the first one', () => {
    const { field, run } = renderForm({ defaultFunction: 'Engineering' });
    expect(field('Function').textContent).toBe('Engineering');
    expect(field('Level').textContent).toBe('Select level...');
    expect(screen.queryByText(/No req in your data has/)).toBeNull();
    expect(screen.getByText('Pick a level to run.')).toBeTruthy();
    expect(run().disabled).toBe(true);
  });

  test('a link value the list gains later (data still arriving) shows and runs once the list holds it', () => {
    const onSubmit = jest.fn();
    const props = { recruiters: [], hiringManagers: [], levels: LEVELS, onSubmit, isRunning: false, defaultFunction: 'Product', defaultLevel: 'Senior' };
    const { rerender } = render(<SpinUpTeamFormV2 {...props} functions={FUNCTIONS} />);
    expect(screen.getByRole('combobox', { name: 'Function' }).textContent).toBe('Select function...');
    expect(screen.getByText('No req in your data has the function "Product". Pick one from the list.')).toBeTruthy();

    rerender(<SpinUpTeamFormV2 {...props} functions={[...FUNCTIONS, { value: 'Product', openReqCount: 1 }]} />);
    expect(screen.getByRole('combobox', { name: 'Function' }).textContent).toBe('Product');
    expect(screen.queryByText(/No req in your data has/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Run scenario/ }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      role_profile: expect.objectContaining({ function: 'Product', level: 'Senior' }),
    }));
  });

  test('with no link, the fields start on the first function and level', () => {
    const { field, run } = renderForm();
    expect(field('Function').textContent).toBe('Design');
    expect(field('Level').textContent).toBe('L4');
    expect(run().disabled).toBe(false);
  });
});
