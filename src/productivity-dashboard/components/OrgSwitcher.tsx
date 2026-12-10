// Organization Switcher Component
// Dropdown in header for switching between organizations

import React, { useState } from 'react';
import { Building2, ChevronDown, Plus, Settings } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { GlassModal, Button, Badge, INPUT, FIELD_LABEL } from './common';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from '../../components/ui/dropdown-menu';

interface OrgSwitcherProps {
  onCreateOrg?: () => void;
  onOrgSettings?: () => void;
}

export function OrgSwitcher({ onCreateOrg, onOrgSettings }: OrgSwitcherProps) {
  const { user, currentOrg, switchOrganization, userRole } = useAuth();

  if (!user) return null;

  const memberships = user.memberships || [];
  const canManageOrg = Boolean(currentOrg) && (userRole === 'admin' || userRole === 'super_admin');

  const roleLabel = userRole === 'super_admin' ? 'Super admin' : userRole === 'admin' ? 'Admin' : 'Member';

  // One overlay stack: the switcher is a shared DropdownMenu, which already
  // carries the glass surface, 150ms motion, keyboard navigation, Escape and
  // focus return. No local open state, no click-away layer, no positioning.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex items-center gap-2 min-h-[44px] px-3 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none">
        <Building2 className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="max-w-[200px] overflow-hidden text-ellipsis whitespace-nowrap">
          {currentOrg?.name || 'Select organization'}
        </span>
        {userRole && (
          <Badge tone={userRole === 'super_admin' ? 'destructive' : userRole === 'admin' ? 'info' : 'neutral'}>
            {roleLabel}
          </Badge>
        )}
        <ChevronDown className="w-4 h-4 shrink-0" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-[250px]">
        {memberships.length === 0 ? (
          <DropdownMenuItem className="min-h-11 text-muted-foreground" disabled>
            No organizations
          </DropdownMenuItem>
        ) : (
          <DropdownMenuRadioGroup
            value={currentOrg?.id ?? ''}
            onValueChange={switchOrganization}
            aria-label="Switch organization"
          >
            {memberships.map((membership) => (
              <DropdownMenuRadioItem
                key={membership.organization_id}
                value={membership.organization_id}
                className="min-h-11 justify-between"
              >
                <span>{membership.organization.name}</span>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-micro font-medium bg-muted text-muted-foreground">
                  {membership.role}
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}

        {memberships.length > 0 && ((onOrgSettings && canManageOrg) || onCreateOrg) && <DropdownMenuSeparator />}

        {onOrgSettings && canManageOrg && (
          <DropdownMenuItem className="min-h-11" onSelect={() => onOrgSettings()}>
            <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
            Organization settings
          </DropdownMenuItem>
        )}

        {onCreateOrg && (
          <DropdownMenuItem className="min-h-11" onSelect={() => onCreateOrg()}>
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            Create new organization
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Create Organization Modal Component
interface CreateOrgModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
}

export function CreateOrgModal({ isOpen, onClose, onCreate }: CreateOrgModalProps) {
  const [name, setName] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Organization name is required');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      await onCreate(name.trim());
      setName('');
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to create organization');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <GlassModal
      open={isOpen}
      title="Create new organization"
      size="sm"
      onClose={isLoading ? () => {} : onClose}
      hideClose={isLoading}
      footer={
        <>
          <Button onClick={onClose} disabled={isLoading} fullWidthOnMobile>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={(e) => handleSubmit(e as unknown as React.FormEvent)}
            loading={isLoading}
            disabled={!name.trim()}
            fullWidthOnMobile
          >
            Create organization
          </Button>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {error && (
          <div role="alert" className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm text-destructive">
            {error}
          </div>
        )}
        <div>
          <label htmlFor="orgName" className={`${FIELD_LABEL} mb-1`}>Organization name</label>
          <input
            type="text"
            className={INPUT}
            id="orgName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme Corporation"
            autoFocus
            disabled={isLoading}
          />
          <p className="mt-1 text-xs text-muted-foreground">
            This is the name every member sees.
          </p>
        </div>
      </form>
    </GlassModal>
  );
}
