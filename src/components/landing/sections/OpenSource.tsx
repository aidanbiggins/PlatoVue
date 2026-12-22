import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { LICENSE_URL, SOURCE_URL } from '../landingLabels';
import { BUTTON } from '../landingUi';

/**
 * What free means here, in the public README's own terms: the code is open
 * under the MIT license, one person made it, and nobody promises support or
 * that it is right. On the landing and on About.
 */
const TERMS = [
  { title: 'No support', text: 'One person built this for one recruiting team. Questions may go unanswered, and problems may not get fixed.' },
  { title: 'No guarantees', text: 'It can be wrong or stop working. Check the records behind a number before you make a hiring decision.' },
  { title: 'You decide what to connect', text: 'It stores personal data about candidates and employees. Check privacy laws and your company’s rules first.' },
];

export function OpenSource() {
  return (
    <section id="open-source" aria-labelledby="open-source-title" className="scroll-mt-20 py-10 md:py-14">
      <div className="lp-container">
        <div className="glass-panel rounded-2xl p-6 md:p-10">
          <div className="grid gap-4 md:grid-cols-2 md:items-end md:gap-12">
            <h2 id="open-source-title" className="m-0 text-[1.75rem] font-semibold leading-[1.1] tracking-[-0.03em] text-foreground [text-wrap:balance] md:text-[2.5rem]"><span className="block">Open source. </span>Use it at your own risk.</h2>
            <p className="m-0 text-base text-muted-foreground md:text-xl">Anyone can read, copy, and change the code for free. You can use it on this site or run your own copy.</p>
          </div>
          <ul className="m-0 mt-8 grid list-none gap-6 border-t border-border p-0 pt-6 md:grid-cols-3 md:gap-8">
            {TERMS.map(({ title, text }) => (
              <li key={title}>
                <h3 className="m-0 text-base font-semibold text-foreground">{title}</h3>
                <p className="mb-0 mt-1 text-base text-muted-foreground">{text}</p>
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-col gap-3 md:flex-row md:items-center">
            <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer" className={`${BUTTON.secondary} h-12 w-full px-6 no-underline md:w-auto`}>See the code on GitHub<ArrowUpRight className="h-4 w-4" aria-hidden="true" /></a>
            <a href={LICENSE_URL} target="_blank" rel="noopener noreferrer" className="lp-link justify-center text-sm">Read the MIT license</a>
          </div>
        </div>
      </div>
    </section>
  );
}
