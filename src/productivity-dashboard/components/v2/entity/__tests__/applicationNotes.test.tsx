/**
 * One person can hold several live applications, and two roles can share a
 * title, so a list can show the same name on the same title twice. Both rows
 * are real; the notes tell them apart.
 */
import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { applicationNoteText, applicationNotes, type ApplicationNoteInput } from '../needsAMove';
import { AlsoOn, ReqNumber } from '../ApplicationNote';

const entry = (candidateId: string, reqId: string, title: string, reqNumber: string | null, atsCandidateId: string | null = null): ApplicationNoteInput =>
  ({ candidateId, atsCandidateId, reqId, title, reqNumber });

describe('applicationNotes', () => {
  it('names the req numbers and the other application when one person is on two roles with one title', () => {
    const notes = applicationNotes([
      entry('gh-app-1', 'gh-job-1', 'Senior Systems Engineer', 'JR900009', 'p1'),
      entry('gh-app-2', 'gh-job-2', 'Senior Systems Engineer', 'JR900010', 'p1'),
    ]);
    expect(notes.get('gh-app-1')).toEqual({ reqNumber: 'JR900009', alsoOn: [{ candidateId: 'gh-app-2', label: 'JR900010' }] });
    expect(notes.get('gh-app-2')).toEqual({ reqNumber: 'JR900010', alsoOn: [{ candidateId: 'gh-app-1', label: 'JR900009' }] });
    expect(applicationNoteText(notes.get('gh-app-1'))).toBe('JR900009 · also on JR900010');
  });

  it('names the other role by its title when the titles differ, and shows no req number then', () => {
    const notes = applicationNotes([
      entry('a', 'r1', 'Systems Engineer', 'JR1', 'p1'),
      entry('b', 'r2', 'Program Manager', 'JR2', 'p1'),
    ]);
    expect(notes.get('a')).toEqual({ reqNumber: null, alsoOn: [{ candidateId: 'b', label: 'Program Manager' }] });
  });

  it('shows req numbers for two different people on two roles with one title, and nothing for a lone row', () => {
    const notes = applicationNotes([
      entry('a', 'r1', 'Systems Engineer', 'JR1', 'p1'),
      entry('b', 'r2', 'Systems Engineer', 'JR2', 'p2'),
      entry('c', 'r3', 'Buyer', 'JR3', 'p3'),
    ]);
    expect(notes.get('a')).toEqual({ reqNumber: 'JR1', alsoOn: [] });
    expect(notes.get('b')).toEqual({ reqNumber: 'JR2', alsoOn: [] });
    expect(notes.has('c')).toBe(false);
  });

  it('never matches people without an ATS person id, lists an application once, and says so when a same-title role has no number', () => {
    const notes = applicationNotes([
      entry('a', 'r1', 'Systems Engineer', null, null),
      entry('a', 'r1', 'Systems Engineer', null, null),
      entry('b', 'r2', 'Analyst', null, null),
      entry('x', 'r5', 'Account Executive', null, 'p9'),
      entry('y', 'r6', 'Account Executive', null, 'p9'),
    ]);
    expect(notes.has('a')).toBe(false);
    expect(notes.get('x')).toEqual({ reqNumber: null, alsoOn: [{ candidateId: 'y', label: 'another role with this title' }] });
  });
});

describe('ReqNumber and AlsoOn', () => {
  it('print the req number and link the other application to its page', () => {
    const note = { reqNumber: 'JR900009', alsoOn: [{ candidateId: 'gh-app-2', label: 'JR900010' }] };
    render(<MemoryRouter><ReqNumber note={note} /><AlsoOn note={note} from="Recruiter" /></MemoryRouter>);
    expect(screen.getByText('JR900009')).toBeTruthy();
    // One line, cut to its cell; the whole label on hover, the label still a link.
    const line = screen.getByTitle('Also on JR900010');
    expect(line.className).toContain('whitespace-nowrap');
    expect(within(line).getByText('Also on')).toBeTruthy();
    expect(within(line).getByRole('button', { name: 'JR900010' })).toBeTruthy();
  });
  it('print nothing without a note', () => {
    const { container } = render(<MemoryRouter><ReqNumber note={undefined} /><AlsoOn note={undefined} /></MemoryRouter>);
    expect(container.textContent).toBe('');
  });
});
