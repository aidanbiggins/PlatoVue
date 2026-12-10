// A shared panel's count as a control: the number in the foreground and a
// chevron, opening every row the panel counted. A panel with nothing to count
// shows no button.
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { Button } from '../../common/controls';

export function CountButton({ count, label, onClick }: { count: number; label: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="gap-0.5 tabular-nums text-foreground" aria-label={label} onClick={onClick}>
      {count.toLocaleString()}
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </Button>
  );
}
