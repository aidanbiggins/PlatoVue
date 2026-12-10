// guidance-08: Command Center says what its long page holds, one line per
// section, in its help drawer's "On this page"; admins with a published org
// structure also get the Funnel report, which no menu lists.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelpDrawer } from '../../common/HelpDrawer';
import { CommandCenterAlso, COMMAND_CENTER_SECTIONS, commandCenterOnThisPage } from '../commandCenterSections';

const mockAuth = { canManageMembers: true };
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
const mockStructure: { version: unknown } = { version: { payload: { nodes: [] } } };
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => mockStructure }));

const onClose = jest.fn();
const content = { whatYouSee: 'The home screen', howItWorks: 'How', whatToLookFor: [], watchOutFor: [], onThisPage: commandCenterOnThisPage(), also: (close: () => void) => <CommandCenterAlso onNavigate={close} /> };
const renderIt = () => render(
  <MemoryRouter initialEntries={['/']}>
    <Routes>
      <Route path="/" element={<HelpDrawer isOpen onClose={onClose} title="Command Center" content={content} />} />
      <Route path="/pipeline-review" element={<p>Funnel report page</p>} />
    </Routes>
  </MemoryRouter>,
);

afterEach(() => { mockAuth.canManageMembers = true; mockStructure.version = { payload: { nodes: [] } }; });

it('lists the nine sections in page order under "On this page"', () => {
  renderIt();
  expect(screen.getByText('On this page')).toBeTruthy();
  expect(COMMAND_CENTER_SECTIONS.map(s => s.name)).toEqual(['Hires', 'Offers out', 'Starts', 'Outlook', 'Actions', 'Bottlenecks & risks', 'Health', 'Pipeline funnel', 'Team capacity']);
  for (const section of COMMAND_CENTER_SECTIONS) expect(screen.getByRole('button', { name: section.name })).toBeTruthy();
  onClose.mockClear();
  fireEvent.click(screen.getByRole('button', { name: 'Funnel report' }));
  // The drawer closes first: Command Center stays mounted behind the next page on a laptop.
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Funnel report page')).toBeTruthy();
});

it('shows no Funnel report link to a member, or before a structure is published', () => {
  mockAuth.canManageMembers = false;
  const { unmount } = renderIt();
  expect(screen.queryByRole('button', { name: 'Funnel report' })).toBeNull();
  unmount();
  mockAuth.canManageMembers = true;
  mockStructure.version = null;
  renderIt();
  expect(screen.queryByRole('button', { name: 'Funnel report' })).toBeNull();
});
