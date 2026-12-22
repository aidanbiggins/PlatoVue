'use client';

import React, { useEffect, useRef, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useAuth } from '../../../contexts/AuthContext';
import { cn } from '../../../lib/utils';
import { PageTitle, SectionTitle } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { Segmented, Select } from '../common/controls';
import { useIsMobile } from '../../hooks/useIsMobile';
import { IconButton } from '../common/overlay/IconButton';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
// The Settings articles alone, not the whole help index (which reads the
// sidebar and the routes): a page's help opens in a sheet over the page.
import { SETTINGS_ARTICLES } from '../../help/guides/settings';
import type { HelpArticle } from '../../help/types';
import { MEMBER_SETTINGS_IDS, settingsConnectorState, settingsConnectorStatus, settingsEntry, settingsGroupsFor } from './settingsNav';
import type { SettingsConnectorState, SettingsSubView } from './settingsNav';

// V2 Settings sub-components
import { SlaSettingsTabV2 } from './SlaSettingsTabV2';
import { OpenReqThresholdSettings } from './OpenReqThresholdSettings';
import { AiSettingsTabV2 } from './AiSettingsTabV2';
import { OrgSettingsTabV2 } from './OrgSettingsTabV2';
import { CSVUpload } from '../CSVUpload';
import { PipelineBenchmarksTab } from './PipelineBenchmarksTab';
import { PrivacyPolicyTab, PRIVACY_POLICY_UPDATED } from './PrivacyPolicyTab';
import { StageMappingSettingsV2 } from './StageMappingSettingsV2';
import { StatusMappingSettingsV2 } from './StatusMappingSettingsV2';
import { ColumnMappingSettingsV2 } from './ColumnMappingSettingsV2';
import { DataMaskingSettingsV2 } from './DataMaskingSettingsV2';
import { PilotAnalyticsV2 } from './PilotAnalyticsV2';
import { GreenhouseIntegrationSettings } from './GreenhouseIntegrationSettings';
import { JuiceboxIntegrationSettings } from './JuiceboxIntegrationSettings';
import { InterviewRecordingsSettings } from './InterviewRecordingsSettings';
import { GreenhouseLinkHostSetting } from './GreenhouseLinkHostSetting';
import { OrgStructureSettings } from './OrgStructureSettings';
import { ConnectedAppsSettings } from './ConnectedAppsSettings';
import { CountingRulesSettings } from './CountingRulesSettings';
import { InterviewStepsSettings } from './interview-steps/InterviewStepsSettings';
import { WeeklyEmailSetting } from './WeeklyEmailSetting';

export type { SettingsConnectorState, SettingsSubView } from './settingsNav';

interface SettingsTabV2Props {
  defaultSubView?: SettingsSubView;
  onSubViewChange?: (subView: SettingsSubView) => void;
  /** Read once by the shell; the rail says Connected / Not connected beside Greenhouse and Juicebox. */
  connectors?: SettingsConnectorState;
}

const NO_CONNECTORS: SettingsConnectorState = { greenhouse: null, juicebox: null };

/** A settings page's Help article ('settings-' plus its id). */
const settingsArticle = (id: SettingsSubView): HelpArticle | undefined => SETTINGS_ARTICLES.find(article => article.id === `settings-${id}`);

/**
 * The "?" beside the page's heading: the page's Help article in a sheet over
 * the page, so nothing unsaved on the page is lost. The article's text only;
 * its links lead off the page, so they stay in Help. What the page is for
 * (settingsNav's description) is the article's first paragraph, not a line
 * on the page.
 */
function SettingsHelpSheet({ article, open, onClose }: { article: HelpArticle; open: boolean; onClose: () => void }) {
  return (
    <GlassDrawer open={open} onClose={onClose} title={article.title} subtitle="Help" description={article.summary}>
      <div className="space-y-6" data-testid="settings-help-article">
        {article.sections.map((section, i) => (
          <section key={i} className="space-y-2">
            {section.heading && <h3 className="text-sm font-semibold text-foreground">{section.heading}</h3>}
            {section.paragraphs?.map((paragraph, j) => (
              <p key={j} className="text-sm leading-relaxed text-foreground">{paragraph}</p>
            ))}
            {section.bullets && section.bullets.length > 0 && (
              <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-foreground">
                {section.bullets.map((bullet, j) => <li key={j}>{bullet}</li>)}
              </ul>
            )}
          </section>
        ))}
      </div>
    </GlassDrawer>
  );
}

export function SettingsTabV2({ defaultSubView = 'data-import', onSubViewChange, connectors = NO_CONNECTORS }: SettingsTabV2Props) {
  const [activeSubView, setActiveSubView] = useState<SettingsSubView>(defaultSubView);
  const { state, importCSVs, updateConfig, dataCapabilities } = useDashboard();
  const { canManageMembers, currentOrg } = useAuth();
  const headingRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const guide = settingsEntry(activeSubView);
  // The view builds in the way the report pages do: each top-level panel
  // rises in turn. The content remounts per view (keyed below), so a fresh
  // set of panels gets fresh delays every time a view opens.
  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    const panels = Array.from(root.querySelectorAll<HTMLElement>('.glass-panel'))
      .filter(panel => !panel.parentElement?.closest('.glass-panel'));
    panels.forEach((panel, index) => {
      panel.classList.add('settings-rise');
      panel.style.animationDelay = `${Math.min(index, 8) * 70}ms`;
    });
  }, [activeSubView]);
  // One rail beside the content (a picker below lg; on a phone the shell's
  // Settings strip): every group and every setting in it is visible at once.
  // A member sees only the groups that hold something they may open.
  const groups = settingsGroupsFor(!!canManageMembers, dataCapabilities?.interviews ?? true);
  const items = groups.flatMap(group => group.items);
  const phone = useIsMobile();
  // "?" beside the page's heading opens its Help article in a sheet.
  const [helpOpen, setHelpOpen] = useState(false);
  useEffect(() => { setHelpOpen(false); }, [activeSubView, phone]);
  // A member on an admin page reads "Admins manage these settings", not its help.
  const helpArticle = canManageMembers || MEMBER_SETTINGS_IDS.has(activeSubView) ? settingsArticle(activeSubView) : undefined;
  // The connectors' state beside their names, once known. Unknown says nothing.
  const connectorState = (id: SettingsSubView): boolean | null => settingsConnectorState(id, connectors);
  const statusSuffix = (id: SettingsSubView): string | null => settingsConnectorStatus(id, connectors);
  const openView = (next: SettingsSubView) => {
    setActiveSubView(next);
    onSubViewChange?.(next);
    const heading = headingRef.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    // A rail click from far down a long page lands on the new page's top.
    const top = heading.getBoundingClientRect().top;
    if (top < 0) window.scrollTo({ top: window.scrollY + top - 96 });
  };

  // Keep internal state in sync with URL-driven parent (deep-link/back-forward support).
  useEffect(() => {
    setActiveSubView(defaultSubView);
  }, [defaultSubView]);

  const renderContent = () => {
    // Members use the tool; admins configure it. A member who lands on an
    // admin view (deep link, stale bookmark) gets told so, not a form whose
    // save would be refused by the server.
    if (!canManageMembers && !MEMBER_SETTINGS_IDS.has(activeSubView)) {
      return (
        <EmptyStateV2
          className="glass-panel px-6"
          role="status"
          title="Admins manage these settings"
          description="Imports, mappings, thresholds, AI and organization settings are set once for everyone by an organization admin. Ask an admin if something here needs to change."
        />
      );
    }
    switch (activeSubView) {
      case 'org-structure':
        return <OrgStructureSettings key={currentOrg?.id || 'no-workspace'} />;
      case 'sla-settings':
        return <div className="space-y-6"><SlaSettingsTabV2 configuredPolicies={state.dataStore.config.slaPolicies}
          onSave={slaPolicies => updateConfig({ ...state.dataStore.config, slaPolicies })} />
          <OpenReqThresholdSettings key={currentOrg?.id || 'no-workspace'} configured={state.dataStore.config.openReqThresholds} onSave={openReqThresholds => updateConfig({ ...state.dataStore.config, openReqThresholds })} />
        </div>;
      case 'pipeline-benchmarks':
        return <PipelineBenchmarksTab />;
      case 'ai-settings':
        return <AiSettingsTabV2 />;
      case 'org-settings':
        return <OrgSettingsTabV2 />;
      case 'privacy':
        return <PrivacyPolicyTab />;
      case 'stage-mapping':
        return <StageMappingSettingsV2 key={currentOrg?.id || 'local'} />;
      case 'status-mapping':
        return <StatusMappingSettingsV2 />;
      case 'column-mapping':
        return <ColumnMappingSettingsV2 onOpenImport={() => openView('data-import')} />;
      case 'data-masking':
        return <DataMaskingSettingsV2 />;
      case 'pilot-analytics':
        return <PilotAnalyticsV2 />;
      case 'connected-apps':
        return <ConnectedAppsSettings key={currentOrg?.id || 'no-workspace'} />;
      case 'counting-rules':
        return <CountingRulesSettings key={currentOrg?.id || 'no-workspace'} />;
      case 'interview-steps':
        return <InterviewStepsSettings />;
      case 'weekly-email':
        return <WeeklyEmailSetting key={currentOrg?.id || 'no-workspace'} />;
      case 'juicebox-integration':
        return <JuiceboxIntegrationSettings key={currentOrg?.id || 'no-workspace'} />;
      case 'interview-recordings-integration':
        return <InterviewRecordingsSettings key={currentOrg?.id || 'no-workspace'} />;
      case 'greenhouse-integration':
        return (
          <div className="space-y-6">
            <GreenhouseIntegrationSettings />
            <GreenhouseLinkHostSetting />
          </div>
        );
      case 'data-import':
      default:
        return (
          <CSVUpload
            onUpload={importCSVs}
            isLoading={state.isLoading}
            variant="settings"
            onOpenSettings={openView}
            greenhouseConnected={connectors.greenhouse}
          />
        );
    }
  };

  return (
    <div className="max-w-[1600px] mx-auto">
      {/* On a phone the title is for screen readers only, so the header takes no room. */}
      <header className="md:mb-6 lg:mb-8">
        {/* On a phone the app bar already says Settings: the title is for
            screen readers there, as SubViewHeader does on every page. */}
        <PageTitle className="max-md:sr-only">Settings</PageTitle>
      </header>

      <div className="lg:grid lg:grid-cols-[13.5rem_minmax(0,1fr)] lg:items-start lg:gap-10">
        {/* The rail: every group and every setting at once, from lg up. */}
        <nav aria-label="Settings" className="hidden lg:block lg:sticky lg:top-20">
          <div className="space-y-6">
            {groups.map(group => (
              <div key={group.id}>
                <p id={`settings-group-${group.id}`} className="px-3 pb-1.5 text-xs font-medium text-muted-foreground">
                  {group.label}
                </p>
                <ul aria-labelledby={`settings-group-${group.id}`} className="space-y-0.5">
                  {group.items.map(item => {
                    const active = item.id === activeSubView;
                    const Icon = item.icon;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => openView(item.id)}
                          className={cn(
                            'flex w-full min-h-[44px] md:min-h-9 items-center gap-2.5 rounded-lg px-3 text-left text-sm transition-colors',
                            'outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                            active
                              ? 'bg-muted text-sm font-medium text-foreground'
                              : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
                          )}
                        >
                          <Icon className={cn('h-4 w-4 shrink-0', active ? 'text-foreground' : 'text-muted-foreground')} aria-hidden="true" />
                          <span className={statusSuffix(item.id) ? 'shrink-0' : 'truncate'}>{item.label}</span>
                          {statusSuffix(item.id) && (
                            <>
                              {/* A dot, not words, so the connector's name is never cut: filled when connected, an outline when not. */}
                              <span
                                aria-hidden="true"
                                title={statusSuffix(item.id) ?? undefined}
                                className={cn('ml-auto h-2 w-2 shrink-0 rounded-full', connectorState(item.id) ? 'bg-success' : 'border border-muted-foreground bg-transparent')}
                              />
                              <span className="sr-only">{statusSuffix(item.id)}</span>
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        {/* Below lg the rail folds into one picker: a pill pair when there
            are only a couple of pages, a grouped list otherwise. A phone has
            neither: the shell's Settings strip and its "All N" list under
            the app bar move between settings pages there. */}
        {!phone && <div className="mb-6 lg:hidden">
          {items.length <= 4 ? (
            <Segmented
              ariaLabel="Settings page"
              options={items.map(item => ({ value: item.id, label: item.label, icon: item.icon }))}
              value={activeSubView}
              onChange={openView}
            />
          ) : (
            <>
              <span id="settings-page-picker-label" className="sr-only">Settings page</span>
              <Select
                id="settings-page-picker"
                labelledBy="settings-page-picker-label"
                value={activeSubView}
                onChange={value => openView(value as SettingsSubView)}
                options={groups.flatMap(group => group.items.map(item => ({ value: item.id, label: statusSuffix(item.id) ? `${item.label} · ${statusSuffix(item.id)}` : item.label, group: group.label })))}
                searchable={false}
              />
            </>
          )}
        </div>}

        <div className="min-w-0 max-w-5xl">
          <div ref={headingRef} tabIndex={-1} className={`${helpArticle || activeSubView === 'privacy' ? 'mb-3 md:mb-6' : 'mb-0 lg:mb-6'} outline-none lg:border-b lg:border-border/60 lg:pb-5`}>
            {/* The page's heading and its "?", nothing else: what the page is
                for is the first paragraph of its help. Below lg the picker
                above (on a phone the app bar and the strip) already names the
                page, so the heading stays for screen readers and focus only,
                and the "?" sits at the right, as SubViewHeader's does on a phone. */}
            <div className="flex items-center gap-1">
              <SectionTitle className="max-lg:sr-only">{guide.title}</SectionTitle>
              {helpArticle && (
                <IconButton aria-label="Show help" onClick={() => setHelpOpen(true)} className="-my-2.5 shrink-0 max-lg:-mr-2 max-lg:ml-auto">
                  <HelpCircle className="h-4 w-4" aria-hidden="true" />
                </IconButton>
              )}
            </div>
            {/* A legal document carries its date. */}
            {activeSubView === 'privacy' && (
              <p className="lg:mt-1 text-sm text-muted-foreground">Last updated {PRIVACY_POLICY_UPDATED}.</p>
            )}
          </div>
          <div key={activeSubView} ref={contentRef} data-settings-content>
            {renderContent()}
          </div>
          {helpArticle && <SettingsHelpSheet article={helpArticle} open={helpOpen} onClose={() => setHelpOpen(false)} />}
        </div>
      </div>
    </div>
  );
}

export default SettingsTabV2;
