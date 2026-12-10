/**
 * NoDataPanel — what a home screen says when the workspace holds no rows:
 * the server fetch failed, an ATS is still pulling the first data, or nothing
 * has ever been loaded. Command Center and the phone home both show it, so
 * neither claims "nobody" or "0" over data that is not there.
 */
import React from 'react';
import { Button } from '../common/controls';
import { NoDataTitle } from './HeadingsV2';
import { SyncStatusStrip } from './SyncStatusStrip';
import type { AtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import type { Freshness } from '../../types';

export interface NoDataPanelProps {
  loadError?: string | null;
  atsConnected?: boolean;
  syncStatus?: AtsSyncStatus;
  onRetry?: () => void;
  retrying?: boolean;
  loadedAt?: Date | null;
  freshness?: Freshness;
  onOpenGreenhouse?: () => void;
}

export function NoDataPanel({ loadError = null, atsConnected = false, syncStatus, onRetry, retrying = false, loadedAt = null, freshness, onOpenGreenhouse }: NoDataPanelProps) {
  if (loadError) {
    return (
      <div className="max-w-[1600px] mx-auto">
        <div className="glass-panel p-8 text-center">
          <NoDataTitle>Couldn't load your data</NoDataTitle>
          <p className="text-muted-foreground mb-4">{loadError}</p>
          <Button variant="primary" onClick={onRetry} disabled={retrying || !onRetry}>
            {retrying ? 'Retrying…' : 'Try again'}
          </Button>
        </div>
      </div>
    );
  }
  if (atsConnected) {
    return (
      <div className="max-w-[1600px] mx-auto">
        <div className="glass-panel p-8 text-center">
          <NoDataTitle>{syncStatus?.inProgress ? 'Your Greenhouse data is on its way' : 'No Greenhouse data loaded yet'}</NoDataTitle>
          <p className="text-muted-foreground mb-4">
            {syncStatus?.inProgress
              ? 'PlatoVue is pulling reqs, candidates, interviews, and offers from Greenhouse. The first pass takes a few minutes for a large tenant; this page fills in as soon as reqs and candidates land.'
              : 'PlatoVue syncs with Greenhouse every 10 minutes. Refresh if a sync just finished, or start one now from Settings → Greenhouse.'}
          </p>
          {syncStatus && (
            <div className="max-w-md mx-auto text-left">
              <SyncStatusStrip sync={syncStatus} loadedAt={loadedAt} onRefresh={onRetry} refreshing={retrying} variant="panel" freshness={freshness} />
            </div>
          )}
          <div className="mt-4 flex flex-col md:flex-row gap-2 justify-center">
            <Button variant="primary" fullWidthOnMobile onClick={onRetry} disabled={retrying || !onRetry}>
              {retrying ? 'Refreshing…' : 'Refresh data'}
            </Button>
            <Button variant="secondary" fullWidthOnMobile onClick={onOpenGreenhouse}>
              Connect Greenhouse settings
            </Button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="max-w-[1600px] mx-auto">
      <div className="glass-panel p-8 text-center">
        <NoDataTitle>No data available</NoDataTitle>
        <p className="text-muted-foreground">
          Import CSV data or connect your ATS to see the Command Center dashboard.
        </p>
      </div>
    </div>
  );
}

export default NoDataPanel;
