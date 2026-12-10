import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { OrgSwitcher } from '../OrgSwitcher';
import { useAuth } from '../../../contexts/AuthContext';

jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));

beforeAll(() => {
  (global as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!Element.prototype.hasPointerCapture) {
    (Element.prototype as any).hasPointerCapture = () => false;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
  }
  (Element.prototype as any).scrollIntoView = () => {};
});

const membership = (id: string, name: string, role: 'admin' | 'member' = 'admin') => ({
  id: `m-${id}`,
  organization_id: id,
  organization: { id, name, created_at: '2026-01-01', slug: name.toLowerCase() },
  user_id: 'user-1',
  role,
  created_at: '2026-01-01',
});

const switchOrganization = jest.fn();

const setAuth = (overrides: Record<string, unknown> = {}) =>
  jest.mocked(useAuth).mockReturnValue({
    user: { id: 'user-1', email: 'a@b.com', memberships: [membership('org-1', 'Contoso'), membership('org-2', 'Birch', 'member')], currentOrgId: 'org-1', isSuperAdmin: false },
    currentOrg: { id: 'org-1', name: 'Contoso' },
    userRole: 'admin',
    switchOrganization,
    ...overrides,
  } as unknown as ReturnType<typeof useAuth>);

const trigger = () => screen.getByRole('button', { name: /Contoso/ });

describe('OrgSwitcher on the shared dropdown menu', () => {
  beforeEach(() => { jest.clearAllMocks(); setAuth(); });

  it('keeps the trigger content and opens with the keyboard', () => {
    render(<OrgSwitcher />);
    const button = trigger();
    expect(button.textContent).toContain('Contoso');
    expect(button.textContent).toContain('Admin');
    expect(button.getAttribute('aria-expanded')).toBe('false');

    fireEvent.keyDown(button, { key: 'ArrowDown' });

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(2);
  });

  it('marks the current organization as checked and switches on select', () => {
    render(<OrgSwitcher />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    const items = screen.getAllByRole('menuitemradio');
    expect(items[0].getAttribute('aria-checked')).toBe('true');
    expect(items[1].getAttribute('aria-checked')).toBe('false');
    items.forEach(item => expect(item.className).toContain('min-h-11'));

    fireEvent.click(items[1]);
    expect(switchOrganization).toHaveBeenCalledWith('org-2');
  });

  it('offers the settings and create actions to an admin', () => {
    const onOrgSettings = jest.fn();
    const onCreateOrg = jest.fn();
    render(<OrgSwitcher onOrgSettings={onOrgSettings} onCreateOrg={onCreateOrg} />);
    const button = trigger();
    fireEvent.keyDown(button, { key: 'ArrowDown' });

    fireEvent.click(screen.getByRole('menuitem', { name: 'Create new organization' }));
    expect(onCreateOrg).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(button, { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Organization settings' }));
    expect(onOrgSettings).toHaveBeenCalledTimes(1);
  });

  it('hides organization settings from a member', () => {
    setAuth({ userRole: 'member' });
    render(<OrgSwitcher onOrgSettings={jest.fn()} />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    expect(screen.queryByRole('menuitem', { name: 'Organization settings' })).toBeNull();
  });

  it('says so when the user belongs to no organization', () => {
    setAuth({ user: { id: 'user-1', email: 'a@b.com', memberships: [], currentOrgId: null, isSuperAdmin: false } });
    render(<OrgSwitcher />);
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' });

    expect(screen.getByRole('menuitem', { name: 'No organizations' }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0);
  });

  it('renders nothing without a signed-in user', () => {
    setAuth({ user: null });
    const { container } = render(<OrgSwitcher />);
    expect(container.firstChild).toBeNull();
  });
});
