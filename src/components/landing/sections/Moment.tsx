import React from 'react';
import { DemoFrame, type FrameHeight } from '../DemoFrame';

interface MomentProps {
  id: string;
  title: string;
  body: string;
  /** The screen's name, as the sidebar names it. */
  frame: string;
  height: FrameHeight;
  Demo: React.LazyExoticComponent<React.ComponentType>;
  /** The section a keyboard user skips to past this example. */
  skipTo: string;
}

/**
 * One moment: the heading on the left and its one sentence beside it on a
 * wide screen (under it on a phone), then the screen itself at full width.
 */
export function Moment({ id, title, body, frame, height, Demo, skipTo }: MomentProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="py-10 md:py-20">
      <div className="lp-container">
        <div className="grid gap-4 md:grid-cols-2 md:items-end md:gap-12">
          <h2 id={`${id}-title`} className="m-0 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.03em] text-foreground [text-wrap:balance] md:text-[2.5rem]">{title}</h2>
          <p className="m-0 text-base text-muted-foreground md:text-xl">{body}</p>
        </div>
        <div className="mt-6 md:mt-10">
          <DemoFrame title={frame} height={height} Demo={Demo} testId={`frame-${id}`} skipTo={skipTo} />
        </div>
      </div>
    </section>
  );
}
