/**
 * Sections shared by the interviewer load views and the drill drawer:
 * this week's over-budget interviewers and the fragile panels. Each line is
 * a button when the caller can open the rows behind it; a person's or a
 * role's name in it opens that page instead (the button lies under the line,
 * so a name is never a button inside a button). In the drawer, `onLeave`
 * closes it as a name opens its page.
 */
import React, { useContext } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { LabelTitle } from '../HeadingsV2';
import { OverlayEntityLink } from '../OverlayEntityLink';
import { PERSON_LINE_ATTR, ReportingLinesOn, personLineProps } from '../common/personLine';
import type { InterviewerLoadConfig, InterviewerLoadReport, OverBudgetAlert, PanelFragility } from '../../../services/interviewerLoadService';

type Mask = (v: string, k: 'name') => string;
const one = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const hrs = (n: number) => (n === 0 ? '0h' : `${one(n)}h`);

const ROW_BUTTON = 'w-full text-left rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors';
/** The row's button, under the line's text: the whole line opens the rows, a name in it opens its page. */
const UNDER_BUTTON = `${ROW_BUTTON} absolute inset-0`;
/** A name stays clickable over the row button beneath it. */
const NAME = 'pointer-events-auto';

export function OverBudgetSection({ report, mask, onPick, onLeave }: { report: InterviewerLoadReport; mask: Mask; onPick?: (alert: OverBudgetAlert) => void; /** In a drawer: closes it as a name opens its page. */ onLeave?: () => void }) {
  return (
    <section>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50 flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-muted-foreground" aria-hidden="true" />Over budget this week ({report.overBudget.length})</LabelTitle>
      {report.overBudget.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody is booked past their weekly budget this week.</p>
      ) : (
        <ul className="space-y-2">
          {report.overBudget.map(a => {
            const body = (
              <>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className={`text-sm font-medium text-foreground ${NAME}`}><OverlayEntityLink kind="interviewer" id={a.interviewerId} from="Interviewers" onLeave={onLeave}>{mask(a.name, 'name')}</OverlayEntityLink></span>
                  <span className="tabular-nums text-destructive">{hrs(a.bookedHours)} booked · budget {hrs(a.budgetHours)}</span>
                  {onPick && <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto self-center" aria-hidden="true" />}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {a.alternates.length === 0 ? 'No one else is active on the kits booked this week.' : (
                    <>Route to: {a.alternates.map((x, i) => (
                      <React.Fragment key={x.interviewerId}>
                        {i > 0 && ' · '}
                        <span className={NAME}><OverlayEntityLink kind="interviewer" id={x.interviewerId} from="Interviewers" onLeave={onLeave}>{mask(x.name, 'name')}</OverlayEntityLink></span>
                        {` (${hrs(x.bookedHours)} booked · ${x.sharedKits.join(', ')})`}
                      </React.Fragment>
                    ))}</>
                  )}
                </div>
              </>
            );
            return (
              <li key={a.interviewerId} className="glass-panel relative text-sm">
                {onPick ? (
                  <>
                    <button type="button" className={UNDER_BUTTON} onClick={() => onPick(a)} aria-label={`${mask(a.name, 'name')}: interviews booked this week`} />
                    <div className="pointer-events-none relative min-h-[44px] p-3">{body}</div>
                  </>
                ) : <div className="p-3">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * What the empty list means. A reassurance is true only when a kit was
 * judged: with none measured the sentence says why, never "every kit is fine".
 * `measured` is the open reqs with a kit on record (report.fragility.length);
 * `unnamed` is the interviews in range that name no interviewer.
 */
export function fragilityEmptyText(minActive: number, measured: number, unnamed: number): string {
  if (measured > 0) return `No open req has a kit with fewer than ${minActive} active interviewers.`;
  if (unnamed > 0) return 'No interviewer is named on any kit, so panels cannot be judged.';
  return 'No open req has an interview kit on record in the range, so panels cannot be judged.';
}

/** `config` sets how many active interviewers a kit needs (kitActiveMinInterviews), as the report counted it. */
export function FragilitySection({ fragile, measured, unnamed = 0, config, mask, onPick, onLeave }: { fragile: PanelFragility[]; /** Open reqs whose kits were judged (fragile or not). */ measured: number; /** Interviews in range with no interviewer recorded. */ unnamed?: number; config: Pick<InterviewerLoadConfig, 'kitActiveMinInterviews'>; mask: Mask; onPick?: (panel: PanelFragility) => void; /** In a drawer: closes it as a role opens its page. */ onLeave?: () => void }) {
  const minActive = config.kitActiveMinInterviews;
  // A kit's names carry the reporting line; a marked name sits over the row
  // button so the pointer reaches it, an unmarked one leaves the row's click alone.
  const lines = useContext(ReportingLinesOn);
  const kitName = (n: string, f: PanelFragility) => {
    const line = lines ? personLineProps(lines.idsForName(n), true) : {};
    // Over the row button, a marked name takes the pointer, so its click opens the row as the button would.
    return line[PERSON_LINE_ATTR] ? <span className={onPick ? NAME : undefined} onClick={onPick ? () => onPick(f) : undefined} {...line}>{mask(n, 'name')}</span> : mask(n, 'name');
  };
  return (
    <section>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">Fragile panels ({fragile.length})</LabelTitle>
      {fragile.length === 0 ? <p className="text-sm text-muted-foreground">{fragilityEmptyText(minActive, measured, unnamed)}</p> : (
        <ul className="divide-y divide-border/50">
          {fragile.map(f => {
            const body = (
              <>
                <div className="flex items-center gap-2">
                  <span className={`min-w-0 text-sm text-foreground font-medium ${NAME}`}><OverlayEntityLink kind="role" id={f.reqId} from="Interviewers" onLeave={onLeave}><span className="block min-w-0 truncate">{f.reqTitle}</span></OverlayEntityLink></span>
                  {onPick && <ChevronRight className="w-4 h-4 text-muted-foreground ml-auto shrink-0" aria-hidden="true" />}
                </div>
                <div className="text-xs text-muted-foreground">
                  {f.kits.filter(k => k.activeInterviewers < minActive).map((k, kitIndex) => (
                    <React.Fragment key={`${k.kit}-${kitIndex}`}>
                      {kitIndex > 0 ? ' · ' : ''}{`${k.kit}: ${k.activeInterviewers} active`}
                      {k.names.length > 0 && <>{' ('}{k.names.map((n, nameIndex) => <React.Fragment key={`${n}-${nameIndex}`}>{nameIndex > 0 ? ', ' : ''}{kitName(n, f)}</React.Fragment>)}{')'}</>}
                    </React.Fragment>
                  ))}
                </div>
              </>
            );
            return (
              <li key={f.reqId} className="relative text-sm">
                {onPick ? (
                  <>
                    <button type="button" className={UNDER_BUTTON} onClick={() => onPick(f)} aria-label={`${f.reqTitle}: interviews on this req`} />
                    <div className="pointer-events-none relative min-h-[44px] px-1 py-2">{body}</div>
                  </>
                ) : <div className="py-2">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
