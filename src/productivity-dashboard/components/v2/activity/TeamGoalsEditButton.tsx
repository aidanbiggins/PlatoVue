/**
 * "Edit goals": organization admins see the button, which opens the
 * editor; members see a note that an admin sets the goals. Demo goals are
 * saved in this browser only, so anyone may edit those. Nothing renders
 * while goals cannot be read at all (no workspace).
 */
import React, { useState } from 'react';
import { Pencil } from 'lucide-react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useTeamGoals } from '../../../hooks/useTeamGoals';
import { Button, InfoTip } from '../../common/controls';
import { TeamGoalsModal, type GoalPerson } from './TeamGoalsModal';

/**
 * Who may open the goals editor: 'edit' (an admin, or demo goals saved in
 * this browser), 'note' (a member: an admin sets the goals) or null (goals
 * cannot be read at all). The button and a phone's ⋯ item read one rule.
 */
export function useGoalsEditAccess(): 'edit' | 'note' | null {
  const { userRole } = useAuth();
  const { status, local } = useTeamGoals();
  if (status === 'unavailable') return null;
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  return isAdmin || local ? 'edit' : 'note';
}

export function TeamGoalsEditButton({ people, nameOf }: { people: GoalPerson[]; nameOf: (userId: string) => string }) {
  const access = useGoalsEditAccess();
  const [open, setOpen] = useState(false);
  // Mounted on the first click and kept, so it can animate out.
  const [mounted, setMounted] = useState(false);

  if (access === null) return null;
  if (access === 'note') {
    return <InfoTip content="Goals are set per person by an admin; the team goal is their sum." label="Who sets goals" />;
  }

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        icon={Pencil}
        onClick={() => { setMounted(true); setOpen(true); }}
      >
        Edit goals
      </Button>
      {mounted && <TeamGoalsModal open={open} people={people} nameOf={nameOf} onClose={() => setOpen(false)} />}
    </>
  );
}
