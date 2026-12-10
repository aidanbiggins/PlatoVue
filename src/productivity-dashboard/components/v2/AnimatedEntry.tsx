import React, { ReactNode } from 'react';
import { useInView } from 'components/landing/hooks/useScrollAnimations';

type DashAnimation = 'fade-up' | 'fade-in' | 'scale-up';

interface AnimatedEntryProps {
  children: ReactNode;
  className?: string;
  animation?: DashAnimation;
  delay?: number;
  as?: React.ElementType;
}

/** Wraps a section with a scroll-triggered entrance animation. */
export function AnimatedEntry({
  children,
  className = '',
  animation = 'fade-up',
  delay = 0,
  as: Component = 'div',
}: AnimatedEntryProps) {
  const [ref, isInView] = useInView<HTMLElement>({ threshold: 0.05, rootMargin: '0px' });
  const cls = `dash-${animation} ${isInView ? 'in-view' : ''} ${className}`;
  const style = delay > 0 ? { transitionDelay: `${delay}ms` } : undefined;

  return (
    <Component ref={ref as React.RefObject<any>} className={cls} style={style}>
      {children}
    </Component>
  );
}

interface AnimatedCardRowProps {
  children: ReactNode;
  className?: string;
  animation?: DashAnimation;
  staggerMs?: number;
}

/** Wraps a row of cards with staggered entrance animations. */
export function AnimatedCardRow({
  children,
  className = '',
  animation = 'fade-up',
  staggerMs = 60,
}: AnimatedCardRowProps) {
  const [ref, isInView] = useInView<HTMLElement>({ threshold: 0.05, rootMargin: '0px' });
  const animCls = `dash-${animation}`;

  return (
    <div ref={ref as React.RefObject<HTMLDivElement>} className={className}>
      {React.Children.map(children, (child, i) => (
        <div
          className={`${animCls} ${isInView ? 'in-view' : ''}`}
          style={{ transitionDelay: `${i * staggerMs}ms` }}
        >
          {child}
        </div>
      ))}
    </div>
  );
}
