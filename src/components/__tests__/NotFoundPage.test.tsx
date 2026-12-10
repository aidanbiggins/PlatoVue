import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { NotFoundPage } from '../NotFoundPage';
import { SidebarMenuSubButton } from '../ui/sidebar';

it('offers a clear recovery route for an unavailable page', () => {
  render(<MemoryRouter><NotFoundPage /></MemoryRouter>);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('back on track');
  expect(screen.getByRole('link', { name: 'Go to home' }).getAttribute('href')).toBe('/');
});

it('renders sub-navigation as a native keyboard-accessible control', () => {
  render(<SidebarMenuSubButton>Overview</SidebarMenuSubButton>);
  const control = screen.getByRole('button', { name: 'Overview' });
  expect(control.getAttribute('type')).toBe('button');
  expect(control.tabIndex).toBe(0);
});
