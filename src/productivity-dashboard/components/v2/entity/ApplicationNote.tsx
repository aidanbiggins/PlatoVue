// The two small lines that tell look-alike rows apart (see applicationNotes):
// a role's req number when another listed role has its title, and the same
// person's other applications in the list, each opening its own page.
import React from 'react';
import { EntityLink } from '../common/EntityLink';
import type { ApplicationNote } from './needsAMove';

export function ReqNumber({ note }: { note: ApplicationNote | undefined }) {
  if (!note?.reqNumber) return null;
  return <span className="block text-xs tabular-nums text-muted-foreground">{note.reqNumber}</span>;
}

/** One line per other application, cut to the cell's width (the whole label on hover); the label opens its page and not the row. */
export function AlsoOn({ note, from }: { note: ApplicationNote | undefined; from?: string }) {
  if (!note?.alsoOn.length) return null;
  return (
    <>
      {note.alsoOn.map(other => (
        <span key={other.candidateId} className="flex min-w-0 items-center gap-1 whitespace-nowrap text-xs text-muted-foreground" title={`Also on ${other.label}`}>
          <span className="shrink-0">Also on{/* caption-ok: a fact, the same person's other application */}</span>
          <EntityLink kind="candidate" id={other.candidateId} from={from} className="min-w-0"><span className="block min-w-0 truncate">{other.label}</span></EntityLink>
        </span>
      ))}
    </>
  );
}
