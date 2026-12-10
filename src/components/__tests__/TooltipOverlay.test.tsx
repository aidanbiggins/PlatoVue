import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip';
import { GlassDrawer } from '../../productivity-dashboard/components/common/overlay/GlassDrawer';
import { GlassModal } from '../../productivity-dashboard/components/common/overlay/GlassModal';

const originalResizeObserver = global.ResizeObserver;
beforeEach(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => { global.ResizeObserver = originalResizeObserver; });

it('keeps a glass tooltip above stacked panels even with an obsolete caller z-index', async () => {
  render(<Tooltip open><TooltipTrigger>Definition</TooltipTrigger><TooltipContent style={{ zIndex: 1 }}>A useful definition</TooltipContent></Tooltip>);
  render(<GlassDrawer title="Evidence" onClose={() => {}}>Evidence</GlassDrawer>);
  render(<GlassModal title="Details" onClose={() => {}}>Details</GlassModal>);
  await waitFor(() => expect(document.querySelector('[data-slot="tooltip-content"]')).toBeTruthy());
  const tooltip = document.querySelector('[data-slot="tooltip-content"]') as HTMLElement;
  const modal = document.querySelector('[data-testid="glass-modal"]')!.parentElement as HTMLElement;
  expect(Number(tooltip.style.zIndex)).toBeGreaterThan(Number(modal.style.zIndex));
  expect(tooltip.className).toContain('glass-popover');
  expect(tooltip.className).toContain('motion-reduce:animate-none');
});
