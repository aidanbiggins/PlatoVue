/**
 * A person on the phone's People and Today lists: the row still opens what
 * they owe (the nudge drawer); their name opens their page, by the role they
 * were listed under: a hiring manager's page, a recruiter's, or an
 * interviewer's view. The name is never a button inside the row's button.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { PersonRow, personPage } from '../phoneParts';
import { hiringManagerPath, interviewerPath, recruiterPath } from '../../../../routes/entityPaths';
import type { PhonePerson } from '../../../../services/phoneBriefService';

const person = (o: Partial<PhonePerson>): PhonePerson => ({ key: 'k', ids: ['gh-hm-2'], roles: ['HM'], waiting: [], waitingAfterYes: 0, scorecards: [], oldestDays: 5, ...o });

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;

describe('the page a person opens', () => {
  it('follows the role they were first listed under, with that id', () => {
    expect(personPage(person({}))).toEqual({ kind: 'hm', id: 'gh-hm-2' });
    expect(personPage(person({ ids: ['gh-recruiter-1', 'gh-hm-1'], roles: ['RECRUITER', 'HM'] }))).toEqual({ kind: 'recruiter', id: 'gh-recruiter-1' });
    expect(personPage(person({ ids: ['gh-hm-9'], roles: ['INTERVIEWER'] }))).toEqual({ kind: 'interviewer', id: 'gh-hm-9' });
    expect(personPage(person({ ids: [], roles: [] }))).toBeNull();
  });
});

describe('a person row', () => {
  const show = (p: PhonePerson, onOpen = jest.fn()) => {
    render(
      <MemoryRouter initialEntries={['/?screen=people']}>
        <ul><PersonRow person={p} name="Harper Manager" onOpen={onOpen} from="People" /></ul>
        <Where />
      </MemoryRouter>,
    );
    return onOpen;
  };

  it('the row opens the nudge; the name opens the hiring manager\'s page', () => {
    const onOpen = show(person({}));
    fireEvent.click(screen.getByRole('button', { name: /^Harper Manager: / }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Harper Manager' }));
    expect(where()).toBe(hiringManagerPath('gh-hm-2'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(document.querySelector('button button')).toBeNull();
  });

  it('a recruiter opens the recruiter page, an interviewer their view', () => {
    show(person({ ids: ['gh-recruiter-1'], roles: ['RECRUITER'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Harper Manager' }));
    expect(where()).toBe(recruiterPath('gh-recruiter-1'));
  });

  it('an interviewer opens their Interviewer view', () => {
    show(person({ ids: ['gh-hm-9'], roles: ['INTERVIEWER'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Harper Manager' }));
    expect(where()).toBe(interviewerPath('gh-hm-9'));
  });

  // jsdom does not hit-test, so the classes stand in: a clipping box around the
  // name would cut its 44px target to the 20px line, and a tap-catching box
  // around plain text would take taps meant for the row.
  const between = (from: HTMLElement) => {
    const row = from.closest('li')!;
    const boxes: HTMLElement[] = [];
    for (let el = from.parentElement; el && el !== row; el = el.parentElement) boxes.push(el);
    return boxes;
  };

  it('nothing around the name clips its 44px target; the name cuts off inside the link', () => {
    show(person({}));
    const name = screen.getByRole('button', { name: 'Harper Manager' });
    for (const box of between(name)) expect(box.className).not.toMatch(/(^|\s)(truncate|overflow-hidden)(\s|$)/);
    expect(within(name).getByText('Harper Manager').className).toContain('truncate');
  });

  it('a name with no page takes no tap of its own: the row\'s button gets it', () => {
    show(person({ ids: ['gh-hm-unknown'] }));
    for (const box of [screen.getByText('Harper Manager'), ...between(screen.getByText('Harper Manager'))]) {
      expect(box.className).not.toMatch(/(^|\s)pointer-events-auto(\s|$)/);
    }
  });

  it('a placeholder id stays text; the row still opens', () => {
    const onOpen = show(person({ ids: ['gh-hm-unknown'] }));
    expect(screen.queryByRole('button', { name: 'Harper Manager' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Harper Manager: / }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});
