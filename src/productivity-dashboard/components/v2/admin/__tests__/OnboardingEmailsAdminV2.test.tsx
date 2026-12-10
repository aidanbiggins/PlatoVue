/**
 * The onboarding emails editor: loads both emails, previews edits with the
 * workspace name filled in, mirrors the server's rules, saves through the RPC
 * wrapper with the typed fields, and sends a test to the admin's own address.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { OnboardingEmailsAdminV2 } from '../OnboardingEmailsAdminV2';
import { OrganizationsInternalV2 } from '../OrganizationsInternalV2';

jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ userRole: 'super_admin' }),
}));

const mockFetch = jest.fn();
const mockSave = jest.fn();
const mockTest = jest.fn();
jest.mock('../../../../services/onboardingEmailTemplatesService', () => ({
  fetchOnboardingEmailTemplates: (...a: any[]) => mockFetch(...a),
  saveOnboardingEmailTemplate: (...a: any[]) => mockSave(...a),
  sendOnboardingEmailTest: (...a: any[]) => mockTest(...a),
}));
const mockOrgs = jest.fn();
jest.mock('../../../../services/adminOrganizationsService', () => ({
  fetchOrganizationsOverview: (...a: any[]) => mockOrgs(...a),
}));

const row = (over: Record<string, unknown>) => ({
  kind: 'welcome', subject: 'Your PlatoVue workspace is ready',
  body: 'Your PlatoVue workspace "{workspace}" is ready.\n\nThere are three ways to start:\n\n1. One\n2. Two',
  button_label: 'Open PlatoVue', footer: 'You are getting this because you created a PlatoVue workspace.',
  reply_to: null, updated_at: '2026-10-17T00:00:00Z', updated_by: null, ...over,
});
const ROWS = [
  row({}),
  row({ kind: 'nudge', subject: 'Still empty', body: 'Your workspace "{workspace}" has no data yet.', footer: 'Only reminder.' }),
];

const welcome = () => within(screen.getByTestId('onboarding-email-welcome'));
const nudge = () => within(screen.getByTestId('onboarding-email-nudge'));

beforeEach(() => {
  mockFetch.mockReset().mockResolvedValue(ROWS);
  mockSave.mockReset();
  mockTest.mockReset();
  mockOrgs.mockReset().mockResolvedValue([]);
});

it('loads both emails with when each is sent, and a preview with the workspace name filled in', async () => {
  render(<OnboardingEmailsAdminV2 />);
  expect(await screen.findByText('Welcome email')).toBeTruthy();
  expect(screen.getByText('Reminder email')).toBeTruthy();
  expect(screen.getByText('Sent when someone creates a workspace.')).toBeTruthy();
  expect(screen.getByText('Sent once, 48 hours after a workspace is created, only if it still has no data.')).toBeTruthy();
  expect((welcome().getByLabelText('Subject') as HTMLInputElement).value).toBe('Your PlatoVue workspace is ready');
  expect((welcome().getByLabelText('Message') as HTMLTextAreaElement).value).toContain('"{workspace}"');
  const preview = within(welcome().getByTestId('email-preview'));
  expect(preview.getByText('Your PlatoVue workspace "Your workspace" is ready.')).toBeTruthy();
  expect(preview.getByText('Open PlatoVue')).toBeTruthy();
  expect(screen.queryByRole('region', { name: /Unsaved changes/ })).toBeNull();
});

it('updates the preview as you type, with paragraphs split on blank lines', async () => {
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Welcome email');
  fireEvent.change(welcome().getByLabelText('Message'), { target: { value: 'Hello {workspace}\nsecond line\n\nNew paragraph' } });
  const preview = within(welcome().getByTestId('email-preview'));
  expect(preview.getByText(/Hello Your workspace/).textContent).toBe('Hello Your workspace\nsecond line');
  expect(preview.getByText('New paragraph')).toBeTruthy();
  expect(screen.getByRole('region', { name: 'Unsaved changes to the welcome email' })).toBeTruthy();
});

it('says why it cannot save: empty fields, a stray brace, a bad reply-to address', async () => {
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Welcome email');
  fireEvent.change(welcome().getByLabelText('Subject'), { target: { value: '   ' } });
  expect(welcome().getAllByText('Enter a subject.').length).toBeGreaterThan(0);
  fireEvent.change(welcome().getByLabelText('Subject'), { target: { value: 'Hi {name}' } });
  expect(welcome().getAllByText('Only {workspace} can go in braces. Remove any other { or }.').length).toBeGreaterThan(0);
  fireEvent.change(welcome().getByLabelText('Subject'), { target: { value: 'Hi {workspace}' } });
  fireEvent.change(welcome().getByLabelText('Button label'), { target: { value: 'x'.repeat(41) } });
  expect(welcome().getAllByText(/button label can be up to 40/).length).toBeGreaterThan(0);
  fireEvent.change(welcome().getByLabelText('Button label'), { target: { value: 'Go' } });
  fireEvent.change(welcome().getByLabelText('Reply-to (optional)'), { target: { value: 'not an email' } });
  expect(welcome().getAllByText('Enter one email address, or leave this empty.').length).toBeGreaterThan(0);
  expect((welcome().getByRole('button', { name: 'Save changes' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(welcome().getByRole('button', { name: 'Save changes' }));
  expect(mockSave).not.toHaveBeenCalled();
});

it('saves the typed fields for that email only, then shows it saved and the bar goes away', async () => {
  mockSave.mockImplementation(async (kind: string, draft: any) => row({ kind, subject: draft.subject, body: draft.body, button_label: draft.button_label, footer: draft.footer, reply_to: draft.reply_to || null }));
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Reminder email');
  fireEvent.change(nudge().getByLabelText('Subject'), { target: { value: 'Still empty, {workspace}' } });
  fireEvent.change(nudge().getByLabelText('Reply-to (optional)'), { target: { value: 'help@platovue.com' } });
  fireEvent.click(nudge().getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
  expect(mockSave).toHaveBeenCalledWith('nudge', {
    subject: 'Still empty, {workspace}',
    body: 'Your workspace "{workspace}" has no data yet.',
    button_label: 'Open PlatoVue',
    footer: 'Only reminder.',
    reply_to: 'help@platovue.com',
  });
  expect(await screen.findByText('Reminder email saved')).toBeTruthy();
  expect(screen.queryByRole('region', { name: /Unsaved changes/ })).toBeNull();
  expect((welcome().getByLabelText('Subject') as HTMLInputElement).value).toBe('Your PlatoVue workspace is ready');
});

it('keeps the draft and says so when the server refuses the save', async () => {
  mockSave.mockRejectedValue(new Error('The subject must be 1 to 150 characters'));
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Welcome email');
  fireEvent.change(welcome().getByLabelText('Subject'), { target: { value: 'New subject' } });
  fireEvent.click(welcome().getByRole('button', { name: 'Save changes' }));
  expect(await welcome().findByText('The subject must be 1 to 150 characters')).toBeTruthy();
  expect((welcome().getByLabelText('Subject') as HTMLInputElement).value).toBe('New subject');
});

it('sends a test to the admin themselves, and says where it went', async () => {
  mockTest.mockResolvedValue(undefined);
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Welcome email');
  fireEvent.click(welcome().getByRole('button', { name: 'Send me a test' }));
  await waitFor(() => expect(mockTest).toHaveBeenCalledWith('welcome'));
  expect(await welcome().findByText('Sent to your email.')).toBeTruthy();
});

it('shows the error when the test cannot be sent, and holds the test while there are unsaved edits', async () => {
  mockTest.mockRejectedValue(new Error('Email sending is not set up on the server.'));
  render(<OnboardingEmailsAdminV2 />);
  await screen.findByText('Welcome email');
  fireEvent.click(welcome().getByRole('button', { name: 'Send me a test' }));
  expect(await welcome().findByText('Email sending is not set up on the server.')).toBeTruthy();
  fireEvent.change(welcome().getByLabelText('Footer'), { target: { value: 'Changed' } });
  expect((welcome().getByRole('button', { name: 'Send me a test' }) as HTMLButtonElement).disabled).toBe(true);
  expect(welcome().getByText('Save your changes first. A test sends the saved wording.')).toBeTruthy();
});

it('says so when the wording cannot be loaded', async () => {
  mockFetch.mockRejectedValue(new Error('boom'));
  render(<OnboardingEmailsAdminV2 />);
  expect(await screen.findByText(/couldn.t load the onboarding emails/)).toBeTruthy();
});

it('is one switch away on the Organizations page', async () => {
  render(<OrganizationsInternalV2 />);
  fireEvent.click(await screen.findByRole('button', { name: 'Onboarding emails' }));
  expect(await screen.findByText('Welcome email')).toBeTruthy();
  expect(mockFetch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Organizations' }));
  expect(await screen.findByText('No organizations yet')).toBeTruthy();
});
