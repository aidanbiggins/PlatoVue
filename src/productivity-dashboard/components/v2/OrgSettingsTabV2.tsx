'use client';

/**
 * Organization Settings Tab V2 - Manage organization and team members
 *
 * V2 component that renders as a sub-view within SettingsTabV2.
 * Uses V2 design patterns: glass-panel, Tailwind tokens, lucide-react icons.
 */

import React, { useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import { DataTableV2, SortableHeaderV2 } from './table';
import type { DataTableColumn, SortDirection } from './table';
import { Building2, Link2, Pencil, Trash2, Users } from 'lucide-react';
import { Button, Input, Notice, Select } from '../common/controls';
import type { CandidateNameLevel } from '../../services/organizationService';
import { ConfirmDialog } from '../common/overlay/ConfirmDialog';
import { TinyLabel } from './HeadingsV2';
import { QUIET_DISABLED, SettingsRow, SettingsSaveBar, SettingsSection, SettingsSwitchRow } from './SettingsSection';
import { formatDate } from './format';
import { ClearImportedData } from './ClearImportedData';
import { EmptyStateV2 } from './EmptyStateV2';
import { InAppLink } from './common/InAppLink';
import { useFlashStatus } from './common/FlashStatus';
import { useNavigate } from 'react-router-dom';
import { boundedQuery } from '../../services/boundedQuery';
import { useAuth } from '../../../contexts/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import {
  getOrganizationMembers,
  getOrgMemberEmails,
  getOrganizationInvites,
  updateOrganization,
  createInvite,
  deleteInvite,
  updateMemberRole,
  removeMember,
  getInviteUrl,
  deleteOrganizationWithData,
  setCandidateNamesLevel,
  candidateNameLevelOf,
  listCandidateNamePermissions,
  getCandidateNamesAudit,
  getMcpShowPeopleNames,
  setMcpShowPeopleNames
} from '../../services/organizationService';
import type { CandidateNamePermissionRow, CandidateNamesAuditRow } from '../../services/organizationService';
import { OrganizationMembership, OrganizationInvite } from '../../types/auth';
import { MemberAccessEditor } from './member-access/MemberAccessEditor';
import { inviteAccess, inviteAccessColumns, isRestricted, listAccess, saveAccess, saveInviteAccess, type MemberAccess } from '../../services/memberAccessService';
import { ClearProgress } from '../../services/dbService';
import { DeleteOrgConfirmationModal } from '../common/DeleteOrgConfirmationModal';

interface MemberWithEmail extends OrganizationMembership {
  email?: string;
}

// One subtle-danger treatment for every destructive action on this tab: the
// kit button base (44px target, focus ring, transition-colors) repainted
// destructive. Applied through `cn` inside `Button`, so it replaces the
// secondary variant's background, text and border colours.
const DANGER_SUBTLE =
  'bg-destructive/10 border-destructive/30 text-destructive hover:bg-destructive/20';


// What each audit row means, in the words of the person reading it. Grants and
// revokes name their target; everything else stands alone.
const AUDIT_ACTION_LABEL: Record<CandidateNamesAuditRow['action'], string> = {
  read: 'Viewed names',
  read_denied: 'Was refused names',
  grant: 'Granted',
  revoke: 'Revoked',
  ingest_enabled: 'Turned on name ingestion',
  ingest_disabled: 'Turned off name ingestion',
  ingest: 'Imported names',
  migrate: 'Moved legacy names',
  anonymize: 'Forgot a person',
  delete: 'Cleared names',
  rotate: 'Rotated keys',
};

// A grant names its level (migration 110 writes it as the row's reason).
const grantLabel = (row: CandidateNamesAuditRow): string =>
  row.action === 'grant' && row.reason === 'initials' ? 'Granted initials only'
    : row.action === 'grant' && row.reason === 'full' ? 'Granted full names'
      : AUDIT_ACTION_LABEL[row.action] ?? row.action;

/** The audit list shows this many rows: enough to see a pattern, not a ledger. */
const AUDIT_ROW_LIMIT = 50;

/** A role as a person reads it: "Admin", "Member". */
const roleLabel = (role: string): string => role.charAt(0).toUpperCase() + role.slice(1);

interface AuditViewRow {
  id: string;
  who: string;
  what: string;
  count: string;
  countValue: number | null;
  when: string;
  at: number;
}

function auditCount(row: CandidateNamesAuditRow): { label: string; value: number | null } {
  if (row.requested != null && row.returned != null) {
    return { label: `${row.returned.toLocaleString()} of ${row.requested.toLocaleString()}`, value: row.returned };
  }
  const single = row.returned ?? row.requested;
  return single == null ? { label: '–', value: null } : { label: single.toLocaleString(), value: single };
}

type SortState = { column: string; direction: SortDirection } | null;
function sortRows<T>(rows: T[], sort: SortState, get: Record<string, (r: T) => string | number | null | undefined>): T[] {
  if (!sort || !get[sort.column]) return rows;
  const g = get[sort.column]; const dir = sort.direction === 'asc' ? 1 : -1;
  return [...rows].sort((x, y) => {
    const a = g(x); const b = g(y);
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
    return String(a).localeCompare(String(b)) * dir;
  });
}

export function OrgSettingsTabV2() {
  const { currentOrg, refreshMemberships, refreshPermissions, userRole, supabaseUser, user } = useAuth();
  const orgId = currentOrg?.id;
  const scopeRef = useRef({ orgId, active: true, request: 0 });
  if (scopeRef.current.orgId !== orgId) scopeRef.current = { orgId, active: true, request: 0 };
  const [orgName, setOrgName] = useState(currentOrg?.name ?? '');
  // The name is saved through the save bar, which says saved and failed itself.
  const [nameSaving, setNameSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [nameSaved, setNameSaved] = useState<string | null>(null);
  // The name just saved, until the membership refresh brings it back as the org's own.
  const [savedName, setSavedName] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [hasLoaded, setHasLoaded] = useState(false);
  const isMobile = useIsMobile();
  const flash = useFlashStatus();
  const [members, setMembers] = useState<MemberWithEmail[]>([]);
  const [invites, setInvites] = useState<OrganizationInvite[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memberSort, setMemberSort] = useState<SortState>(null);
  const [inviteSort, setInviteSort] = useState<SortState>(null);
  // Candidate name access (migration 080): the grants by user id, the audit
  // rows, and which switches are mid-flight. Names are an overlay on the
  // members table, so a failed load here never hides the team.
  const [namePermissions, setNamePermissions] = useState<Map<string, CandidateNamePermissionRow>>(() => new Map());
  const [auditRows, setAuditRows] = useState<CandidateNamesAuditRow[]>([]);
  const [nameAccessLoaded, setNameAccessLoaded] = useState(false);
  const [nameAccessError, setNameAccessError] = useState(false);
  // People names for AI connections (migration 113): off until an admin turns
  // it on. Unknown (null) until read; the switch moves at once and comes back
  // if the server refuses.
  const [mcpNames, setMcpNames] = useState<boolean | null>(null);
  const [mcpNamesPending, setMcpNamesPending] = useState(false);
  const [pendingNameIds, setPendingNameIds] = useState<Set<string>>(() => new Set());
  const [auditSort, setAuditSort] = useState<{ column: string; direction: SortDirection }>({ column: 'when', direction: 'desc' });
  const sortedMembers = useMemo(() => sortRows(members, memberSort, {
    email: m => m.email ?? m.user_id, role: m => m.role, created_at: m => new Date(m.created_at).getTime(),
    names: m => ({ none: 0, initials: 1, full: 2 })[candidateNameLevelOf(namePermissions.get(m.user_id)?.permission)],
  }), [members, memberSort, namePermissions]);
  const sortedInvites = useMemo(() => sortRows(invites, inviteSort, {
    email: i => i.email, role: i => i.role, expires_at: i => new Date(i.expires_at).getTime(),
  }), [invites, inviteSort]);
  const [success, setSuccess] = useState<string | null>(null);

  // Invite form state
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'admin' | 'member'>('member');
  // What a member invitee may see, chosen before the invite exists: the invite
  // is open the moment it is created (anyone signed in with that address sees
  // it), so the restriction goes in with it (migration 129). Null: full access.
  const [inviteAccessDraft, setInviteAccessDraft] = useState<MemberAccess | null>(null);
  // Which invite's access is open in the editor: the one being written, or a pending one.
  const [inviteAccessEdit, setInviteAccessEdit] = useState<{ inviteId: string | null; email: string | null } | null>(null);
  const [inviteAccessSaving, setInviteAccessSaving] = useState(false);
  const [inviteAccessError, setInviteAccessError] = useState<string | null>(null);

  const fieldId = useId();
  const orgNameId = `${fieldId}-org-name`;
  const inviteEmailId = `${fieldId}-invite-email`;
  const inviteRoleId = `${fieldId}-invite-role`;
  const inviteRoleLabelId = `${fieldId}-invite-role-label`;
  const inviteGroupLabelId = `${fieldId}-invite-label`;

  // Members and invites are governed by is_org_admin() only — the RLS policies
  // for organization_members / organization_invites have no super-admin clause,
  // so a super admin who is not an admin *of this org* cannot write them and
  // must not be shown controls that would silently fail. userRole reports
  // 'super_admin' ahead of the org role, so read the org role from memberships.
  const orgRole = useMemo(
    () => user?.memberships.find(m => m.organization_id === currentOrg?.id)?.role ?? null,
    [user?.memberships, currentOrg?.id]
  );
  const canManage = orgRole === 'admin';
  const navigate = useNavigate();
  // organizations UPDATE/DELETE do allow super admins (migration 044).
  const canEditOrg = userRole === 'super_admin' || orgRole === 'admin';
  const canDeleteOrg = canEditOrg;

  // Pending destructive actions (confirmed through ConfirmDialog, not window.confirm)
  const [pendingMemberId, setPendingMemberId] = useState<string | null>(null);
  const [pendingInviteId, setPendingInviteId] = useState<string | null>(null);

  // Delete org state
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<ClearProgress | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const scope = scopeRef.current;
    if (!orgId || scope.orgId !== orgId || !scope.active) return;
    const request = ++scope.request;
    const isCurrent = () => scopeRef.current === scope && scope.active && scope.request === request;
    setIsLoading(true);
    setLoadError(false);
    try {
      const [membersData, invitesData, emails] = await boundedQuery(Promise.all([
        getOrganizationMembers(orgId),
        getOrganizationInvites(orgId),
        getOrgMemberEmails(orgId),
      ]), 'Loading organization members');
      if (!isCurrent()) return;
      setMembers(membersData.map(member => ({ ...member, email: emails.get(member.user_id) ?? (member as MemberWithEmail).email })));
      setInvites(invitesData);
      setHasLoaded(true);
    } catch {
      if (isCurrent()) setLoadError(true);
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  }, [orgId]);

  // What each member may see (member access, migration 121): admins only.
  // A failed read leaves the column saying so, not a guess of full access.
  const [accessByUser, setAccessByUser] = useState<Map<string, MemberAccess> | null>(null);
  const [accessEdit, setAccessEdit] = useState<{ userId: string; email: string | null } | null>(null);
  const [accessSaving, setAccessSaving] = useState(false);
  const [accessError, setAccessError] = useState<string | null>(null);
  useEffect(() => {
    if (!orgId || !canManage) return;
    const scope = scopeRef.current;
    setAccessByUser(null);
    listAccess(orgId).then(
      map => { if (scopeRef.current === scope && scope.active) setAccessByUser(map); },
      () => { /* the column says access could not be read */ },
    );
  }, [orgId, canManage]);
  const handleSaveAccess = useCallback(async (access: MemberAccess) => {
    if (!orgId || !accessEdit || !supabaseUser) return;
    setAccessSaving(true);
    setAccessError(null);
    try {
      await saveAccess(orgId, accessEdit.userId, access, supabaseUser.id);
      setAccessByUser(prev => {
        const next = new Map(prev ?? []);
        if (isRestricted(access)) next.set(accessEdit.userId, access); else next.delete(accessEdit.userId);
        return next;
      });
      setSuccess(`Access saved for ${accessEdit.email ?? 'member'}. It applies the next time they open PlatoVue.`);
      setAccessEdit(null);
    } catch (err) {
      setAccessError(err instanceof Error ? err.message : 'Access could not be saved');
    } finally {
      setAccessSaving(false);
    }
  }, [orgId, accessEdit, supabaseUser]);
  /** What a restriction holds back, in words: "Restricted · 4 pages". */
  const accessSummary = (access: MemberAccess | undefined): string => {
    if (!access || !isRestricted(access)) return 'Full access';
    const parts: string[] = [];
    if (access.pages !== null) parts.push(`${access.pages.length} ${access.pages.length === 1 ? 'page' : 'pages'}`);
    if (access.lockedFilters && Object.values(access.lockedFilters).some(v => Array.isArray(v) && v.length > 0)) parts.push('fixed filters');
    if (access.hideOfferPay) parts.push('offer pay hidden');
    return parts.length > 0 ? `Restricted · ${parts.join(', ')}` : 'Restricted';
  };
  /** Save the access a pending invite gives (or the draft for the one being written). */
  const handleSaveInviteAccess = useCallback(async (access: MemberAccess) => {
    if (!inviteAccessEdit) return;
    const chosen = isRestricted(access) ? access : null;
    if (inviteAccessEdit.inviteId === null) {
      setInviteAccessDraft(chosen);
      setInviteAccessEdit(null);
      return;
    }
    const inviteId = inviteAccessEdit.inviteId;
    setInviteAccessSaving(true);
    setInviteAccessError(null);
    try {
      await saveInviteAccess(inviteId, chosen);
      setInvites(prev => prev.map(i => (i.id === inviteId ? { ...i, ...inviteAccessColumns(chosen) } : i)));
      setSuccess(`Access saved for ${inviteAccessEdit.email ?? 'the invite'}. It applies when they join.`);
      setInviteAccessEdit(null);
    } catch (err) {
      setInviteAccessError(err instanceof Error ? err.message : 'Access could not be saved');
    } finally {
      setInviteAccessSaving(false);
    }
  }, [inviteAccessEdit]);
  /** The Access cell for a pending invite: what they get when they join. */
  const inviteAccessCell = (invite: OrganizationInvite) => {
    if (invite.role === 'admin') return <span className="text-xs text-muted-foreground">Full (admin)</span>;
    const summary = accessSummary(inviteAccess(invite) ?? undefined);
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-foreground">{summary}</span>
        <Button
          variant="secondary"
          size="sm"
          icon={Pencil}
          onClick={() => { setInviteAccessError(null); setInviteAccessEdit({ inviteId: invite.id, email: invite.email }); }}
          aria-label={`Edit access for ${invite.email} when they join. Now: ${summary}`}
        >
          Edit
        </Button>
      </div>
    );
  };
  /** The Access cell: admins are never restricted; a member's reads as text with an Edit button. */
  const accessCell = (member: MemberWithEmail) => {
    if (member.role === 'admin') return <span className="text-xs text-muted-foreground">Full (admin)</span>;
    if (!accessByUser) return <span className="text-xs text-muted-foreground">Not loaded</span>;
    const summary = accessSummary(accessByUser.get(member.user_id));
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-foreground">{summary}</span>
        <Button
          variant="secondary"
          size="sm"
          icon={Pencil}
          onClick={() => { setAccessError(null); setAccessEdit({ userId: member.user_id, email: member.email ?? null }); }}
          aria-label={`Edit access for ${member.email ?? 'member'}. Now: ${summary}`}
        >
          Edit
        </Button>
      </div>
    );
  };

  useEffect(() => {
    if (!orgId || !canManage) return;
    const scope = scopeRef.current;
    setMcpNames(null);
    getMcpShowPeopleNames(orgId).then(
      value => { if (scopeRef.current === scope && scope.active) setMcpNames(value); },
      () => { /* unknown stays disabled rather than showing a guess */ },
    );
  }, [orgId, canManage]);

  // The grants and the audit are admin reads (candidate_names_audit raises
  // for anyone else), loaded beside the team rather than with it so a
  // missing migration or a slow RPC cannot blank the members list.
  const loadNameAccess = useCallback(async () => {
    const scope = scopeRef.current;
    if (!orgId || !canManage || scope.orgId !== orgId || !scope.active) return;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    setNameAccessError(false);
    try {
      const [permissionRows, audit] = await boundedQuery(Promise.all([
        listCandidateNamePermissions(orgId),
        getCandidateNamesAudit(orgId),
      ]), 'Loading candidate name access');
      if (!isCurrent()) return;
      setNamePermissions(new Map(permissionRows.map(row => [row.user_id, row])));
      setAuditRows(audit.slice(0, AUDIT_ROW_LIMIT));
      setNameAccessLoaded(true);
    } catch {
      if (isCurrent()) setNameAccessError(true);
    }
  }, [orgId, canManage]);

  useEffect(() => {
    const scope = scopeRef.current;
    scope.active = true;
    setMembers([]);
    setInvites([]);
    setHasLoaded(false);
    setLoadError(false);
    setError(null);
    setSuccess(null);
    setInviteEmail('');
    setInviteRole('member');
    setPendingMemberId(null);
    setPendingInviteId(null);
    setShowDeleteModal(false);
    setIsDeleting(false);
    setDeleteError(null);
    setDeleteProgress(null);
    setNamePermissions(new Map());
    setAuditRows([]);
    setNameAccessLoaded(false);
    setNameAccessError(false);
    setPendingNameIds(new Set());
    void loadData();
    void loadNameAccess();
    return () => { scope.active = false; };
  }, [orgId, loadData, loadNameAccess]);

  useEffect(() => { setOrgName(currentOrg?.name ?? ''); setNameError(null); setSavedName(null); }, [orgId, currentOrg?.name]);
  useEffect(() => { setNameSaved(null); }, [orgId]);
  useEffect(() => {
    if (!nameSaved) return;
    const timer = setTimeout(() => setNameSaved(null), 3000);
    return () => clearTimeout(timer);
  }, [nameSaved]);

  useEffect(() => {
    if (!success) return;
    if (isMobile) flash(success);
    const timer = setTimeout(() => setSuccess(null), 3000);
    return () => clearTimeout(timer);
  }, [success, isMobile, flash]);

  // Handlers
  const handleSaveName = async () => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    if (!currentOrg?.id || !orgName.trim()) return;

    setNameSaving(true);
    setNameError(null);
    setNameSaved(null);

    try {
      await updateOrganization(currentOrg.id, { name: orgName.trim() });
      if (!isCurrent()) return;
      await refreshMemberships();
      if (!isCurrent()) return;
      setSavedName(orgName.trim());
      setNameSaved('Organization name updated.');
    } catch (err: any) {
      if (!isCurrent()) return;
      await loadData();
      if (!isCurrent()) return;
      setNameError(err.message || 'Failed to update organization');
    } finally {
      if (isCurrent()) setNameSaving(false);
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    e.preventDefault();
    if (!currentOrg?.id || !inviteEmail.trim() || !supabaseUser?.id) return;

    setIsLoading(true);
    setError(null);

    try {
      const invite = await createInvite(
        currentOrg.id,
        { email: inviteEmail, role: inviteRole, access: inviteAccessColumns(inviteRole === 'member' ? inviteAccessDraft : null) },
        supabaseUser.id,
      );
      if (!isCurrent()) return;
      setInvites(previous => [...previous, invite]);
      setInviteEmail('');
      setInviteAccessDraft(null);
      setSuccess('Invite sent successfully');
    } catch (err: any) {
      if (!isCurrent()) return;
      setError(err.message || 'Failed to send invite');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  const handleDeleteInvite = async (inviteId: string) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    setPendingInviteId(null);

    setIsLoading(true);
    setError(null);
    try {
      // Only mutate local state once the server confirms the write. An
      // RLS-refused delete returns zero rows, which the service turns into an
      // error — the row must stay on screen.
      await deleteInvite(inviteId);
      if (!isCurrent()) return;
      setInvites(previous => previous.filter(invite => invite.id !== inviteId));
    } catch (err: any) {
      if (!isCurrent()) return;
      // Re-fetch first: loadData() clears the error banner on entry.
      await loadData();
      if (!isCurrent()) return;
      setError(err.message || 'Failed to cancel invite');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  const handleUpdateMemberRole = async (memberId: string, newRole: 'admin' | 'member') => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    setIsLoading(true);
    setError(null);
    try {
      await updateMemberRole(memberId, newRole);
      if (!isCurrent()) return;
      setMembers(previous => previous.map(member => member.id === memberId ? { ...member, role: newRole } : member));
      setSuccess('Member role updated');
    } catch (err: any) {
      if (!isCurrent()) return;
      await loadData();
      if (!isCurrent()) return;
      setError(err.message || 'Failed to update member role');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    setPendingMemberId(null);

    setIsLoading(true);
    setError(null);
    try {
      await removeMember(memberId);
      if (!isCurrent()) return;
      setMembers(previous => previous.filter(member => member.id !== memberId));
      setSuccess('Member removed');
    } catch (err: any) {
      if (!isCurrent()) return;
      await loadData();
      if (!isCurrent()) return;
      setError(err.message || 'Failed to remove member');
    } finally {
      if (isCurrent()) setIsLoading(false);
    }
  };

  // The switch moves at once and comes back if the server refuses. The
  // caller's own permissions are re-read after every change so an admin who
  // grants themselves sees names on the next screen, not the next sign-in.
  // Hidden, initials only ("J…S"), or the full name: the one level a member holds.
  const NAME_LEVEL_OPTIONS: Array<{ value: CandidateNameLevel; label: string }> = [
    { value: 'none', label: 'Hidden' },
    { value: 'initials', label: 'Initials only' },
    { value: 'full', label: 'Full names' },
  ];
  const nameLevelOf = (userId: string) => candidateNameLevelOf(namePermissions.get(userId)?.permission);
  const grantedLine = (userId: string) => {
    const row = namePermissions.get(userId);
    return row ? `${candidateNameLevelOf(row.permission) === 'initials' ? 'Initials only' : 'Full names'} · granted by ${labelOf(row.granted_by)} on ${formatDate(new Date(row.granted_at))}` : null;
  };
  const handleMcpNames = async (enabled: boolean) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    if (!orgId || !canManage || mcpNamesPending) return;
    const previous = mcpNames;
    setError(null);
    setMcpNamesPending(true);
    setMcpNames(enabled);
    try {
      await setMcpShowPeopleNames(orgId, enabled);
      if (!isCurrent()) return;
      setSuccess(enabled ? 'AI connections now see people names' : 'AI connections no longer see people names');
    } catch (err: any) {
      if (!isCurrent()) return;
      setMcpNames(previous);
      setError(err.message || 'Failed to change people names for AI connections');
    } finally {
      if (isCurrent()) setMcpNamesPending(false);
    }
  };
  const handleNameLevel = async (userId: string, level: CandidateNameLevel) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    if (!orgId || !canManage || pendingNameIds.has(userId)) return;
    const previous = namePermissions.get(userId);
    if (candidateNameLevelOf(previous?.permission) === level) return;
    setError(null);
    setPendingNameIds(current => new Set(current).add(userId));
    setNamePermissions(current => {
      const nextMap = new Map(current);
      if (level !== 'none') {
        nextMap.set(userId, {
          permission: level === 'full' ? 'candidate_names.view' : 'candidate_names.initials',
          user_id: userId,
          granted_by: supabaseUser?.id ?? '',
          granted_at: new Date().toISOString(),
        });
      } else {
        nextMap.delete(userId);
      }
      return nextMap;
    });
    try {
      await setCandidateNamesLevel(orgId, userId, level);
      if (!isCurrent()) return;
      await refreshPermissions();
      if (!isCurrent()) return;
      setSuccess(level === 'full' ? 'Candidate name access: full names' : level === 'initials' ? 'Candidate name access: initials only' : 'Candidate name access revoked');
      void loadNameAccess();
    } catch (err: any) {
      if (!isCurrent()) return;
      setNamePermissions(current => {
        const rolledBack = new Map(current);
        if (previous) rolledBack.set(userId, previous);
        else rolledBack.delete(userId);
        return rolledBack;
      });
      setError(err.message || 'Failed to change candidate name access');
    } finally {
      if (isCurrent()) {
        setPendingNameIds(current => {
          const remaining = new Set(current);
          remaining.delete(userId);
          return remaining;
        });
      }
    }
  };

  const copyInviteLink = async (token: string) => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    setError(null);
    setSuccess(null);
    try {
      await navigator.clipboard.writeText(getInviteUrl(token));
      if (!isCurrent()) return;
      setSuccess('Invite link copied to clipboard');
    } catch {
      if (!isCurrent()) return;
      setError('Your browser blocked copying. Try again after allowing clipboard access.');
    }
  };

  const handleDeleteOrg = async () => {
    const scope = scopeRef.current;
    const isCurrent = () => scopeRef.current === scope && scope.active;
    if (!currentOrg?.id) return;

    setIsDeleting(true);
    setDeleteError(null);
    setDeleteProgress(null);

    try {
      await deleteOrganizationWithData(currentOrg.id, (progress) => {
        if (isCurrent()) setDeleteProgress(progress);
      });

      if (!isCurrent()) return;
      // Org is now soft-deleted — refresh memberships so it disappears
      setShowDeleteModal(false);
      await refreshMemberships();
    } catch (err: any) {
      if (!isCurrent()) return;
      console.error('[OrgSettings] Delete org failed:', err);
      setDeleteError(err.message || 'Failed to delete organization');
    } finally {
      if (isCurrent()) setIsDeleting(false);
    }
  };

  const handleCancelDelete = () => {
    if (isDeleting) return;
    setShowDeleteModal(false);
    setDeleteError(null);
    setDeleteProgress(null);
  };

  // A person in the audit or a grant is shown by email when they are still a
  // member, else by the same shortened id the members table falls back to.
  const labelOf = useCallback((userId: string): string => {
    const member = members.find(m => m.user_id === userId);
    return member?.email ?? `${userId.slice(0, 8)}…`;
  }, [members]);

  const auditView = useMemo<AuditViewRow[]>(() => {
    const rows = auditRows.map((row): AuditViewRow => {
      const count = auditCount(row);
      const target = row.target_user_id ? labelOf(row.target_user_id) : 'a member';
      const what = row.action === 'grant' || row.action === 'revoke'
        ? `${grantLabel(row)} ${target}`
        : (AUDIT_ACTION_LABEL[row.action] ?? row.action);
      return {
        id: String(row.id),
        who: row.user_id ? labelOf(row.user_id) : 'Scheduled sync',
        what,
        count: count.label,
        countValue: count.value,
        when: new Date(row.at).toLocaleString(),
        at: new Date(row.at).getTime(),
      };
    });
    return sortRows(rows, auditSort, {
      who: r => r.who, what: r => r.what, count: r => r.countValue, when: r => r.at,
    });
  }, [auditRows, auditSort, labelOf]);

  const auditColumns: DataTableColumn<AuditViewRow>[] = [
    { key: 'who', header: 'Who', sortable: true, render: r => <span className="text-foreground">{r.who}</span> },
    { key: 'what', header: 'What', sortable: true, render: r => <span className="text-foreground">{r.what}</span> },
    { key: 'count', header: 'Names', sortable: true, align: 'right', cellClass: 'tabular-nums text-xs text-muted-foreground', render: r => r.count },
    { key: 'when', header: 'When', sortable: true, cellClass: 'text-xs text-muted-foreground', render: r => r.when },
  ];

  if (!currentOrg) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        icon={Building2}
        title="No organization selected"
        description="Please select or create an organization."
      />
    );
  }

  // One failed load, one message. The team never loaded: say so once, in the
  // Members card, with the way back. The team and the name access both
  // failed: one notice at the top retries both, and the cards stay quiet.
  // Unknown is never shown as a count of zero.
  const teamUnavailable = !hasLoaded && loadError;
  const bothFailed = teamUnavailable && canManage && nameAccessError && !nameAccessLoaded;
  const retryAll = () => { void loadData(); void loadNameAccess(); };
  const notLoaded = <p className="text-sm text-muted-foreground">Not loaded.</p>;

  // Each card is built once. A phone lays them out answer first: Invites,
  // where an admin sends one, then Members, Candidate name access, AI
  // connections, Workspace, and the Danger zone last. Wider screens keep the
  // order they have always had. The order is the markup's, so focus and a
  // screen reader follow what is on screen.
  const workspaceSection = (<>
      {/* General Settings */}
      <SettingsSection title="Workspace">
        <div className="divide-y divide-border/60">
          <SettingsRow
            label="Organization name"
            htmlFor={orgNameId}
            hint={canEditOrg ? undefined : 'Only an organization admin can rename it.'}
          >
            {/* Full width, like every other row's control: its right edge
                lines up with the card's instead of stopping short. */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id={orgNameId}
                type="text"
                className="flex-1"
                value={orgName}
                onChange={(e) => { setOrgName(e.target.value); setNameSaved(null); }}
                disabled={!canEditOrg || isLoading || nameSaving}
              />
            </div>
          </SettingsRow>
          <SettingsRow label="Slug" hint="The organization's short id in links.">
            <span className="inline-flex min-h-[44px] items-center text-sm text-foreground">{currentOrg?.slug}</span>
          </SettingsRow>
        </div>
        <SettingsSaveBar
          className="mt-5"
          dirty={canEditOrg && orgName.trim() !== (savedName ?? currentOrg?.name ?? '')}
          onSave={() => { void handleSaveName(); }}
          onDiscard={() => { setOrgName(savedName ?? currentOrg?.name ?? ''); setNameError(null); }}
          saving={nameSaving}
          blockedReason={orgName.trim() ? null : 'Enter a name for the organization.'}
          error={nameError}
          savedMessage={nameSaved}
          subject="the organization name"
        />
      </SettingsSection>
  </>);
  // A phone leaves this note out: the page's help says where those settings went.
  const countingRulesNote = (<>
      {/* The data window, timezone, interview counting and benchmark sharing
          live under Settings › Counting rules; this page keeps the workspace,
          its people and what AI connections see. Admins who used them here
          are told where they went. */}
      {canManage && (
        <Notice tone="neutral">
          The data window, timezone, interview counting and benchmark sharing now live under{' '}
          <InAppLink tone="primary" onClick={() => navigate('/settings/counting-rules')}>Counting rules</InAppLink>.
        </Notice>
      )}
  </>);
  const aiConnectionsSection = (<>
      {/* AI connections: what connected assistants see, an admin's choice. */}
      {canManage && (
        <SettingsSection title="AI connections">
          <SettingsSwitchRow
            label="Show people names to AI connections"
            hint="When on, AI assistants connected to PlatoVue see recruiter and hiring manager names instead of Recruiter N and Manager N. Candidate names are never shared."
            checked={mcpNames === true}
            onChange={enabled => { void handleMcpNames(enabled); }}
            disabled={mcpNames === null || mcpNamesPending}
          />
        </SettingsSection>
      )}
  </>);
  const membersSection = (<>
      {/* Members */}
      {/* Who a member is and what each may see are in the page's help. */}
      <SettingsSection title={`Members${hasLoaded ? ` (${members.length})` : ''}`}>
        {teamUnavailable ? (
          bothFailed ? notLoaded : (
            <Notice
              tone="danger"
              title="Team not loaded"
              action={<Button onClick={() => void loadData()} disabled={isLoading}>Retry loading team</Button>}
            >
              Members and invitations could not be loaded.
            </Notice>
          )
        ) : isMobile ? (
        /* Below md the 600px member table becomes one card per member so the
           role picker and Remove action are on screen instead of past it. */
        <ul className="space-y-2">
          {sortedMembers.map((member) => (
            <li key={member.id} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 break-all text-sm text-foreground">
                  {member.email ?? `${member.user_id.slice(0, 8)}…`}
                  {member.user_id === supabaseUser?.id && (
                    <span className="ml-2 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-info/20 text-info">You</span>
                  )}
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {formatDate(new Date(member.created_at))}
                </span>
              </div>
              {canManage && member.user_id !== supabaseUser?.id ? (
                <>
                  <span id={`${fieldId}-m-role-label-${member.id}`} className="sr-only">
                    {`Role for ${member.email ?? 'member'}`}
                  </span>
                  <Select
                    id={`${fieldId}-m-role-${member.id}`}
                    labelledBy={`${fieldId}-m-role-label-${member.id}`}
                    value={member.role}
                    onChange={(v) => handleUpdateMemberRole(member.id, v as 'admin' | 'member')}
                    disabled={isLoading}
                    options={[
                      { value: 'admin', label: 'Admin' },
                      { value: 'member', label: 'Member' },
                    ]}
                  />
                  <Button
                    variant="secondary"
                    icon={Trash2}
                    className={`${DANGER_SUBTLE} w-full`}
                    onClick={() => setPendingMemberId(member.id)}
                    disabled={isLoading}
                  >
                    Remove
                  </Button>
                </>
              ) : (
                <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${member.role === 'admin' ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>
                  {roleLabel(member.role)}
                </span>
              )}
              {canManage && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-border/50">
                  <div className="min-w-0">
                    <div className="text-sm text-foreground" aria-hidden="true">Candidate names</div>
                    <span id={`${fieldId}-m-names-label-${member.id}`} className="sr-only">Candidate names for {member.email ?? member.user_id}</span>
                    {grantedLine(member.user_id) && <div className="text-xs text-muted-foreground">{grantedLine(member.user_id)}</div>}
                  </div>
                  <Select
                    id={`${fieldId}-m-names-${member.id}`}
                    labelledBy={`${fieldId}-m-names-label-${member.id}`}
                    className="w-[150px]"
                    value={nameLevelOf(member.user_id)}
                    onChange={(v) => { void handleNameLevel(member.user_id, v as CandidateNameLevel); }}
                    disabled={pendingNameIds.has(member.user_id)}
                    options={NAME_LEVEL_OPTIONS}
                  />
                </div>
              )}
              {canManage && (
                <div className="flex items-center justify-between gap-3 pt-2 border-t border-border/50">
                  <div className="text-sm text-foreground">Access</div>
                  {accessCell(member)}
                </div>
              )}
            </li>
          ))}
          {members.length === 0 && (
            <li className="text-center text-sm text-muted-foreground">
              {hasLoaded
                ? <EmptyStateV2 size="sm" icon={Users} title="No members yet" description="People who join this organization appear here." />
                : 'Loading members…'}
            </li>
          )}
        </ul>
        ) : (
        <div className="overflow-x-auto -mx-4 px-4 md:-mx-6 md:px-6">
          <table className="w-full min-w-[600px] text-sm">
            <thead>
              <tr className="border-b border-border">
                <SortableHeaderV2 column="email" label="Member" sortColumn={memberSort?.column ?? ''} sortDirection={memberSort?.direction ?? 'desc'} onSort={(c) => setMemberSort(memberSort?.column === c ? { column: c, direction: memberSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                <SortableHeaderV2 column="role" label="Role" title="Admins can change settings and manage members. Members cannot." sortColumn={memberSort?.column ?? ''} sortDirection={memberSort?.direction ?? 'desc'} onSort={(c) => setMemberSort(memberSort?.column === c ? { column: c, direction: memberSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                <SortableHeaderV2 column="created_at" label="Joined" sortColumn={memberSort?.column ?? ''} sortDirection={memberSort?.direction ?? 'desc'} onSort={(c) => setMemberSort(memberSort?.column === c ? { column: c, direction: memberSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                {canManage && (
                  <SortableHeaderV2 column="names" label="Candidate names" title="Who sees candidate names: hidden, initials only, or full names." sortColumn={memberSort?.column ?? ''} sortDirection={memberSort?.direction ?? 'desc'} onSort={(c) => setMemberSort(memberSort?.column === c ? { column: c, direction: memberSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                )}
                {canManage && (
                  <SortableHeaderV2
                    column="access"
                    label="Access"
                    title="Which pages a member can open, any fixed filters, and whether offer pay is hidden."
                    sortable={false}
                    sortColumn={memberSort?.column ?? ''}
                    sortDirection={memberSort?.direction ?? 'desc'}
                    onSort={() => {}}
                  />
                )}
                {canManage && (
                  <SortableHeaderV2
                    column="actions"
                    label=""
                    aria-label="Actions"
                    sortable={false}
                    sortColumn={memberSort?.column ?? ''}
                    sortDirection={memberSort?.direction ?? 'desc'}
                    onSort={() => {}}
                  />
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {sortedMembers.map((member) => (
                <tr key={member.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3">
                    {member.email
                      ? <span className="text-sm text-foreground">{member.email}</span>
                      : <code className="text-xs bg-muted/50 px-1 py-0.5 rounded">{member.user_id.slice(0, 8)}…</code>}
                    {member.user_id === supabaseUser?.id && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium bg-info/20 text-info ml-2">You</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canManage && member.user_id !== supabaseUser?.id ? (
                      <>
                      <span id={`${fieldId}-role-label-${member.id}`} className="sr-only">
                        {`Role for ${member.email ?? 'member'}`}
                      </span>
                      <Select
                        id={`${fieldId}-role-${member.id}`}
                        labelledBy={`${fieldId}-role-label-${member.id}`}
                        className="w-[140px]"
                        value={member.role}
                        onChange={(v) => handleUpdateMemberRole(member.id, v as 'admin' | 'member')}
                        disabled={isLoading}
                        options={[
                          { value: 'admin', label: 'Admin' },
                          { value: 'member', label: 'Member' },
                        ]}
                      />
                      </>
                    ) : (
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${member.role === 'admin' ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>
                        {roleLabel(member.role)}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-muted-foreground">
                    {formatDate(new Date(member.created_at))}
                  </td>
                  {/* Every row, the caller's own included: an admin may grant
                      themselves, and the audit below is the check on it. */}
                  {canManage && (
                    <td className="px-4 py-3">
                      <span id={`${fieldId}-names-label-${member.id}`} className="sr-only">Candidate names for {member.email ?? member.user_id}</span>
                      <Select
                        id={`${fieldId}-names-${member.id}`}
                        labelledBy={`${fieldId}-names-label-${member.id}`}
                        className="w-[150px]"
                        value={nameLevelOf(member.user_id)}
                        onChange={(v) => { void handleNameLevel(member.user_id, v as CandidateNameLevel); }}
                        disabled={pendingNameIds.has(member.user_id)}
                        options={NAME_LEVEL_OPTIONS}
                      />
                      {grantedLine(member.user_id) && (
                        <div className="text-xs text-muted-foreground mt-1">
                          {grantedLine(member.user_id)}
                        </div>
                      )}
                    </td>
                  )}
                  {canManage && <td className="px-4 py-3">{accessCell(member)}</td>}
                  {canManage && (
                    <td className="px-4 py-3 text-right">
                      {member.user_id !== supabaseUser?.id && (
                        <Button
                          variant="secondary"
                          icon={Trash2}
                          className={DANGER_SUBTLE}
                          onClick={() => setPendingMemberId(member.id)}
                          disabled={isLoading}
                        >
                          Remove
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {members.length === 0 && (
                <tr>
                  <td colSpan={canManage ? 6 : 3} className="px-4 text-center text-sm text-muted-foreground">
                    {hasLoaded
                      ? <EmptyStateV2 size="sm" icon={Users} title="No members yet" description="People who join this organization appear here." />
                      : <span className="block py-8">Loading members…</span>}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}
      </SettingsSection>
  </>);
  const accessEditors = (<>
      {accessEdit && (
        <MemberAccessEditor
          open
          member={accessEdit}
          access={accessByUser?.get(accessEdit.userId) ?? null}
          saving={accessSaving}
          error={accessError}
          onSave={(a) => { void handleSaveAccess(a); }}
          onClose={() => setAccessEdit(null)}
        />
      )}

      {inviteAccessEdit && (
        <MemberAccessEditor
          open
          member={{ userId: inviteAccessEdit.inviteId ?? 'new-invite', email: inviteAccessEdit.email }}
          access={inviteAccessEdit.inviteId === null
            ? inviteAccessDraft
            : inviteAccess(invites.find(i => i.id === inviteAccessEdit.inviteId) ?? { role: 'member' })}
          saving={inviteAccessSaving}
          error={inviteAccessError}
          onSave={(a) => { void handleSaveInviteAccess(a); }}
          onClose={() => setInviteAccessEdit(null)}
        />
      )}
  </>);
  const nameAccessSection = (<>
      {/* Candidate name access: the last 50 audit rows. Grants are an admin
          act, and this list on the same page is the check on them (D3, D13). */}
      {canManage && (
        // What the log records is in the page's help; its columns say it here.
        <SettingsSection title="Candidate name access">
          {bothFailed ? notLoaded : (
            <>
              {nameAccessError && (
                <Notice tone="warning" role="alert" compact className="mb-3" action={<Button onClick={() => void loadNameAccess()}>Retry</Button>}>
                  {nameAccessLoaded
                    ? 'We couldn’t refresh candidate name access. The name settings and the log below may be out of date.'
                    : 'We couldn’t load candidate name access. The name settings above may be out of date.'}
                </Notice>
              )}
              {!nameAccessLoaded ? (
                !nameAccessError && <p role="status" className="text-sm text-muted-foreground">Loading candidate name access…</p>
              ) : auditView.length === 0 ? (
                !nameAccessError && (
                  <EmptyStateV2
                    size="sm"
                    title="No name access yet"
                    description="Views, grants and revokes appear here as they happen."
                  />
                )
              ) : (
                <DataTableV2
                  columns={auditColumns}
                  data={auditView}
                  keyExtractor={r => r.id}
                  noEvidence="Each row is one recorded action on the candidate name store; the log is the record, there are no rows behind it."
                  sortColumn={auditSort.column}
                  sortDirection={auditSort.direction}
                  onSort={(column, direction) => setAuditSort({ column, direction })}
                  minWidth="560px"
                  mobileCards={{ titleKey: 'what', subtitleKey: 'who', primaryKeys: ['count', 'when'] }}
                  fixedLayout={false}
                  caption="Who viewed, was refused, granted or changed candidate names, and when"
                  rowLabel={r => `${r.who}: ${r.what}`}
                />
              )}
            </>
          )}
        </SettingsSection>
      )}
  </>);
  const invitesSection = (<>
      {/* Invites */}
      <SettingsSection title={`Invites${hasLoaded ? ` (${invites.length})` : ''}`}>
        {canManage && (
          <form onSubmit={handleInvite} className="pb-5 mb-5 border-b border-border/60">
            <TinyLabel id={inviteGroupLabelId} className="mb-3">Send an invite</TinyLabel>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2" role="group" aria-labelledby={inviteGroupLabelId}>
              <div className="md:col-span-6">
                <Input
                  id={inviteEmailId}
                  type="email"
                  aria-label="Invite email address"
                  placeholder="Email address"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  required
                  disabled={isLoading}
                />
              </div>
              <div className="md:col-span-3">
                <span id={inviteRoleLabelId} className="sr-only">Invite role</span>
                <Select
                  id={inviteRoleId}
                  labelledBy={inviteRoleLabelId}
                  value={inviteRole}
                  onChange={(v) => setInviteRole(v as 'admin' | 'member')}
                  disabled={isLoading}
                  options={[
                    { value: 'member', label: 'Member' },
                    { value: 'admin', label: 'Admin' },
                  ]}
                />
              </div>
              <div className="md:col-span-3">
                <Button
                  type="submit"
                  variant="primary"
                  className={`w-full ${QUIET_DISABLED}`}
                  disabled={isLoading || !inviteEmail}
                >
                  Send invite
                </Button>
              </div>
            </div>
            {inviteRole === 'member' && (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Access when they join:</span>
                <span className="text-foreground">{accessSummary(inviteAccessDraft ?? undefined)}</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={Pencil}
                  disabled={isLoading}
                  onClick={() => { setInviteAccessError(null); setInviteAccessEdit({ inviteId: null, email: inviteEmail.trim() || null }); }}
                  aria-label={`Edit access for this invite. Now: ${accessSummary(inviteAccessDraft ?? undefined)}`}
                >
                  Edit
                </Button>
              </div>
            )}
          </form>
        )}

        {teamUnavailable ? notLoaded : invites.length === 0 ? (
          hasLoaded
            ? <EmptyStateV2 size="sm" icon={Link2} title="No pending invites" description="Invites you send show up here until they are accepted or expire." />
            : <p className="py-6 text-center text-sm text-muted-foreground">Loading invitations…</p>
        ) : (
          <>
          {/* Below md the 500px invite table becomes one card per invite so
              Copy link and Cancel are reachable without a sideways scroll. */}
          {isMobile ? (
          <ul className="space-y-2">
            {sortedInvites.map((invite) => (
              <li key={invite.id} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-2">
                <div className="min-w-0 break-all text-sm text-foreground">{invite.email}</div>
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${invite.role === 'admin' ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>
                    {roleLabel(invite.role)}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Expires {formatDate(new Date(invite.expires_at))}
                  </span>
                </div>
                {canManage && inviteAccessCell(invite)}
                {canManage && (
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="secondary"
                      icon={Link2}
                      className="w-full"
                      onClick={() => copyInviteLink(invite.token)}
                      title="Copy invite link"
                    >
                      Copy link
                    </Button>
                    <Button
                      variant="secondary"
                      className={`${DANGER_SUBTLE} w-full`}
                      onClick={() => setPendingInviteId(invite.id)}
                      disabled={isLoading}
                    >
                      Cancel
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          ) : (
          <div className="overflow-x-auto -mx-4 px-4 md:-mx-6 md:px-6">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-border">
                  <SortableHeaderV2 column="email" label="Email" sortColumn={inviteSort?.column ?? ''} sortDirection={inviteSort?.direction ?? 'desc'} onSort={(c) => setInviteSort(inviteSort?.column === c ? { column: c, direction: inviteSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                  <SortableHeaderV2 column="role" label="Role" sortColumn={inviteSort?.column ?? ''} sortDirection={inviteSort?.direction ?? 'desc'} onSort={(c) => setInviteSort(inviteSort?.column === c ? { column: c, direction: inviteSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                  <SortableHeaderV2 column="expires_at" label="Expires" sortColumn={inviteSort?.column ?? ''} sortDirection={inviteSort?.direction ?? 'desc'} onSort={(c) => setInviteSort(inviteSort?.column === c ? { column: c, direction: inviteSort.direction === 'asc' ? 'desc' : 'asc' } : { column: c, direction: 'desc' })} />
                  {canManage && (
                    <SortableHeaderV2
                      column="access"
                      label="Access"
                      title="What they can see once they join: pages, any fixed filters, and whether offer pay is hidden."
                      sortable={false}
                      sortColumn={inviteSort?.column ?? ''}
                      sortDirection={inviteSort?.direction ?? 'desc'}
                      onSort={() => {}}
                    />
                  )}
                  {canManage && (
                    <SortableHeaderV2
                      column="actions"
                      label=""
                      aria-label="Actions"
                      sortable={false}
                      sortColumn={inviteSort?.column ?? ''}
                      sortDirection={inviteSort?.direction ?? 'desc'}
                      onSort={() => {}}
                    />
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {sortedInvites.map((invite) => (
                  <tr key={invite.id} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 text-foreground">{invite.email}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${invite.role === 'admin' ? 'bg-primary/20 text-primary' : 'bg-muted text-muted-foreground'}`}>
                        {roleLabel(invite.role)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {formatDate(new Date(invite.expires_at))}
                    </td>
                    {canManage && <td className="px-4 py-3">{inviteAccessCell(invite)}</td>}
                    {/* The invite token is an admission credential: only admins,
                        who can already manage the invite, may copy the link. */}
                    {canManage && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2 whitespace-nowrap">
                          <Button
                            variant="secondary"
                            icon={Link2}
                            onClick={() => copyInviteLink(invite.token)}
                            title="Copy invite link"
                          >
                            Copy link
                          </Button>
                          <Button
                            variant="secondary"
                            className={DANGER_SUBTLE}
                            onClick={() => setPendingInviteId(invite.id)}
                            disabled={isLoading}
                          >
                            Cancel
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          </>
        )}
      </SettingsSection>
  </>);
  const dangerZone = (<>
      {/* Danger zone: the two actions that cannot be undone, side by side. */}
      {canDeleteOrg && (
        <SettingsSection tone="danger" title="Danger zone" description="These cannot be undone.">
          <div className="divide-y divide-border/60">
            <div className="pb-5">
              <ClearImportedData orgName={currentOrg?.name ?? ''} />
            </div>
            <div className="flex flex-col gap-4 pt-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Delete this organization</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Permanently delete <strong className="text-sm font-medium text-foreground">{currentOrg?.name}</strong> and all of its data.
                </p>
              </div>
              <Button
                variant="secondary"
                className={`${DANGER_SUBTLE} w-full shrink-0 sm:w-auto`}
                onClick={() => setShowDeleteModal(true)}
              >
                Delete organization
              </Button>
            </div>
          </div>
        </SettingsSection>
      )}
  </>);

  return (
    <div className="space-y-6">
      {/* Error/Success Messages. A phone says a save or a copy worked in a
          moment's flash over the tab bar, not a notice far above the card. */}
      {error && <Notice tone="danger">{error}</Notice>}
      {success && !isMobile && <Notice tone="success">{success}</Notice>}
      {bothFailed ? (
        <Notice tone="warning" role="alert" action={<Button onClick={retryAll} disabled={isLoading}>Retry loading team</Button>}>
          We couldn’t load your team, invitations or candidate name access.
        </Notice>
      ) : loadError && hasLoaded ? (
        <Notice tone="warning" role="alert" action={<Button onClick={() => void loadData()} disabled={isLoading}>Retry loading team</Button>}>
          We couldn’t refresh members and invitations. The lists below may be out of date.
        </Notice>
      ) : null}

      {isMobile ? (
        <>
          {!hasLoaded && !loadError && <p role="status" className="text-sm text-muted-foreground">Loading members and invitations…</p>}
          {invitesSection}
          {membersSection}
          {nameAccessSection}
          {aiConnectionsSection}
          {workspaceSection}
          {dangerZone}
          {accessEditors}
        </>
      ) : (
        <>
          {workspaceSection}
          {countingRulesNote}
          {aiConnectionsSection}
          {!hasLoaded && !loadError && <p role="status" className="text-sm text-muted-foreground">Loading members and invitations…</p>}
          {membersSection}
          {accessEditors}
          {nameAccessSection}
          {invitesSection}
          {dangerZone}
        </>
      )}

      {/* Remove member confirmation */}
        <ConfirmDialog
          open={!!pendingMemberId}
          title="Remove member?"
          tone="danger"
          confirmLabel="Remove member"
          onConfirm={() => { if (pendingMemberId) handleRemoveMember(pendingMemberId); }}
          onCancel={() => setPendingMemberId(null)}
        >
          <p className="text-sm text-foreground leading-relaxed">
            This person loses access to {currentOrg?.name} straight away. You can invite them again later.
          </p>
        </ConfirmDialog>

      {/* Cancel invite confirmation */}
        <ConfirmDialog
          open={!!pendingInviteId}
          title="Cancel this invite?"
          tone="danger"
          confirmLabel="Cancel invite"
          cancelLabel="Keep invite"
          onConfirm={() => { if (pendingInviteId) handleDeleteInvite(pendingInviteId); }}
          onCancel={() => setPendingInviteId(null)}
        >
          The invite link stops working. You can send a new invite to the same address.
        </ConfirmDialog>

      {/* Delete Org Confirmation Modal */}
      <DeleteOrgConfirmationModal
        isOpen={showDeleteModal}
        orgName={currentOrg?.name ?? ''}
        onConfirm={handleDeleteOrg}
        onCancel={handleCancelDelete}
        isDeleting={isDeleting}
        deleteProgress={deleteProgress}
        error={deleteError}
      />
      {/* Out of the flow, last, so it never moves the page. */}
      {isMobile && flash.node}
    </div>
  );
}

export default OrgSettingsTabV2;
