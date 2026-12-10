// The desktop sidebar starts as the icon rail below lg (1024 px), leaving the
// page room, and full from lg up. A toggle the person made is remembered.

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { SidebarProvider, initialSidebarOpen, useSidebar } from '../sidebar';

jest.mock('../../../hooks/use-mobile', () => ({ useIsMobile: () => false }));

const originalWidth = window.innerWidth;

function setWidth(width: number) {
  (window as any).innerWidth = width;
}

function clearCookie() {
  document.cookie = 'sidebar:state=; path=/; max-age=0';
}

function Probe() {
  const { state, toggleSidebar } = useSidebar();
  return <button type="button" onClick={toggleSidebar}>{state}</button>;
}

afterEach(() => {
  setWidth(originalWidth);
  clearCookie();
});

it('starts folded to the icon rail below 1024 px', () => {
  setWidth(1000);
  expect(initialSidebarOpen()).toBe(false);
  render(<SidebarProvider defaultOpen={initialSidebarOpen}><Probe /></SidebarProvider>);
  expect(screen.getByRole('button').textContent).toBe('collapsed');
});

it('starts full from 1024 px up', () => {
  setWidth(1024);
  expect(initialSidebarOpen()).toBe(true);
});

it('remembers an explicit toggle over the width', () => {
  setWidth(1000);
  render(<SidebarProvider defaultOpen={initialSidebarOpen}><Probe /></SidebarProvider>);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('button').textContent).toBe('expanded');
  expect(initialSidebarOpen()).toBe(true);

  setWidth(1440);
  document.cookie = 'sidebar:state=false; path=/';
  expect(initialSidebarOpen()).toBe(false);
});
