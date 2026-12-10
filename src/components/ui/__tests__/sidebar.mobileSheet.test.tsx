// The phone's More sheet belongs to the phone layout: rotating to a width that
// shows the desktop rail, and back, must not reopen it by itself.

import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { SidebarProvider, useSidebar } from '../sidebar';

let mockIsMobile = true;
const mockListeners = new Set<() => void>();
jest.mock('../../../hooks/use-mobile', () => {
  const ReactActual = jest.requireActual('react');
  return {
    useIsMobile: () => {
      const [, force] = ReactActual.useReducer((n: number) => n + 1, 0);
      ReactActual.useEffect(() => {
        mockListeners.add(force);
        return () => { mockListeners.delete(force); };
      }, []);
      return mockIsMobile;
    },
  };
});

function Probe() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <>
      <button type="button" onClick={() => setOpenMobile(true)}>More</button>
      <span data-testid="state">{openMobile ? 'open' : 'closed'}</span>
    </>
  );
}

function rotate(mobile: boolean) {
  act(() => {
    mockIsMobile = mobile;
    mockListeners.forEach(fn => fn());
  });
}

it('closes the phone sheet when the layout switches, so it does not come back after rotating', () => {
  mockIsMobile = true;
  render(<SidebarProvider><Probe /></SidebarProvider>);
  fireEvent.click(screen.getByText('More'));
  expect(screen.getByTestId('state').textContent).toBe('open');
  rotate(false);
  rotate(true);
  expect(screen.getByTestId('state').textContent).toBe('closed');
});
