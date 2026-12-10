/**
 * Loads the super-admin Organizations overview. Components go through here
 * rather than importing the service (service boundary). Only call it for a
 * super admin: each call is audited server-side.
 */

import { useEffect, useState } from 'react';
import { fetchOrganizationsOverview, type OrganizationOverviewRow } from '../services/adminOrganizationsService';

export type AdminOrganizationsLoad =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: OrganizationOverviewRow[] };

export function useAdminOrganizations(enabled: boolean): AdminOrganizationsLoad {
  const [state, setState] = useState<AdminOrganizationsLoad>({ status: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState({ status: 'loading' });
    fetchOrganizationsOverview().then(
      data => { if (live) setState({ status: 'ready', data }); },
      () => { if (live) setState({ status: 'error' }); },
    );
    return () => { live = false; };
  }, [enabled]);
  return state;
}
