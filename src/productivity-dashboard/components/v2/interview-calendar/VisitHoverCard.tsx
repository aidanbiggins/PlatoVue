/**
 * The hover card on a calendar block (week board) or bar (day view): the same
 * details screen readers read as lines (visitDetailLines), laid out in
 * sections with room between them, so the eye finds when, who, the votes
 * and what needs a look without reading every line (owner, 2026-10-21:
 * "give the sections a little air"). Labels say a thing once: a reason the
 * visit needs a look is amber with an eye, with no heading repeating it.
 */
import React from 'react';
import { Eye } from 'lucide-react';
import { recommendationClass, type VisitDetailParts } from './calendarFormat';
import { PersonName } from './calendarPersonLinks';

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <span className="block border-t border-border/60 pt-2">
      {title && <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{title}</span>}
      {children}
    </span>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <span className="grid grid-cols-[5.25rem_1fr] gap-x-2">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 text-foreground">{children}</span>
    </span>
  );
}

/** `lead`: a slot in a run of several leads with its own time and name (the day view's bars). */
export function VisitHoverCard({ parts: d, lead }: { parts: VisitDetailParts; lead?: string }) {
  const sameScheduler = d.scheduledBy !== null && d.scheduledBy === d.recruiter;
  const people = d.panel.length > 0 || d.panelMissing || d.recruiter || d.scheduledBy;
  return (
    <span className="block w-[18rem] max-w-full space-y-2 text-xs leading-snug">
      <span className="block">
        {lead && <span className="mb-1 block text-foreground">{lead}</span>}
        <span className="block font-semibold tabular-nums text-foreground">{d.when}</span>
        <span className="block text-muted-foreground">{d.what}</span>
        {d.recordedNote && <span className="mt-0.5 block text-muted-foreground">{d.recordedNote}</span>}
        {d.hostedNote && <span className="mt-0.5 block text-muted-foreground">{d.hostedNote}{/* caption-ok: state, which slots expect no scorecard */}</span>}
        {d.outcome && <span className="mt-0.5 block text-muted-foreground">{d.outcome}</span>}
      </span>
      {people && (
        <Section>
          <span className="block space-y-1">
            {d.panel.length > 0 ? (
              <Row label="Panel">
                {/* Each comma rides with the name before it, so a line never starts with one. */}
                {d.panel.map((p, i) => (
                  <React.Fragment key={p.id}>
                    <span className="whitespace-nowrap"><PersonName id={p.id} name={p.name} kind="interviewer" />{i < d.panel.length - 1 ? ',' : ''}</span>
                    {i < d.panel.length - 1 ? ' ' : ''}
                  </React.Fragment>
                ))}
              </Row>
            ) : d.panelMissing ? <Row label="Panel">No interviewer recorded</Row> : null}
            {d.recruiter && <Row label="Recruiter"><PersonName id={d.recruiterId} name={d.recruiter} kind="recruiter" />{sameScheduler ? <span className="text-muted-foreground"> · scheduled it</span> : null}</Row>}
            {d.scheduledBy && !sameScheduler && <Row label="Scheduled by"><PersonName id={d.scheduledById} name={d.scheduledBy} kind="recruiter" /></Row>}
            {d.rescheduled > 0 && <Row label="Moved">Rescheduled {d.rescheduled}×</Row>}
          </span>
        </Section>
      )}
      {d.votes.length > 0 && (
        <Section title="Scorecards">
          <span className="block space-y-0.5">
            {d.votes.map(v => (
              <span key={v.id} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-foreground"><PersonName id={v.id} name={v.name} kind="interviewer" /></span>
                <span className={`shrink-0 font-semibold ${recommendationClass(v.recommendation)}`}>{v.label}</span>
              </span>
            ))}
          </span>
        </Section>
      )}
      {d.needsALook.length > 0 && (
        // The amber and the eye say it; no heading repeats it (owner, 2026-10-21).
        <Section>
          <span className="block space-y-0.5">
            {d.needsALook.map(r => (
              <span key={r} className="flex items-start gap-1.5 text-warning">
                <Eye className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{r}</span>
              </span>
            ))}
          </span>
        </Section>
      )}
    </span>
  );
}
