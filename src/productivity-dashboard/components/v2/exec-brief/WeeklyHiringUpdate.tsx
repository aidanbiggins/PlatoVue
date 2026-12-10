/**
 * WeeklyHiringUpdate
 *
 * The hiring update a TA leader forwards to their boss: what closed last
 * month, what closed last week, the roles filled, the work behind them, and
 * how many offers are live.
 *
 * This is the in-app wrapper: it applies privacy mode, builds the plain-text
 * copy, and owns the header actions. The rendering itself lives in
 * `WeeklyHiringUpdateView`, which reads no context — the public
 * `/share/:token` page renders the same view from a stored snapshot.
 *
 * The pack never carries a new hire's name. When this account may see
 * candidate names, the wrapper resolves them for the hires on screen and
 * passes them to the view as a separate prop; the copied text, the .txt and
 * the .xlsx never include one.
 *
 * Everything on screen comes from `buildWeeklyHiringUpdate`. The panel adds
 * no arithmetic of its own — it renders the pack and hands the same content
 * over as plain text for an email.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet } from 'lucide-react';
import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useCandidateNames } from '../../../hooks/useCandidateNames';
import { Button, Notice } from '../../common/controls';
import { WeeklyHiringUpdateView } from './WeeklyHiringUpdateView';
import { ShareReportButton } from './ShareReportButton';
import {
  formatWeeklyHiringUpdateText,
  type RoleFilledRow,
  type WeeklyHiringUpdatePack,
} from '../../../services/weeklyHiringUpdateService';
import {
  buildWeeklyReportPack,
  type WeeklyReportPackInputs,
} from '../../../services/weeklyReportPackService';

/** Everything `buildWeeklyReportPack` needs except privacy mode, which the panel supplies. */
export type WeeklyReportPackSources = Omit<WeeklyReportPackInputs, 'maskName'>;

interface WeeklyHiringUpdateProps {
  pack: WeeklyHiringUpdatePack;
  orgName?: string;
  /**
   * Source data for the three-sheet report pack (the Greenhouse exports this
   * replaces). Omit it and the workbook button is not offered — the panel
   * never guesses at data it was not given.
   */
  reportSources?: WeeklyReportPackSources | null;
  /** Opens last week's Juicebox rows behind the outreach line. */
  onOutreachEvidence?: () => void;
  /** Closes the brief dialog as a role's title opens the role page. */
  onLeave?: () => void;
}

export function WeeklyHiringUpdate({ pack, orgName, reportSources, onOutreachEvidence, onLeave }: WeeklyHiringUpdateProps) {
  const { mask, isMasked } = useMask();
  const [copied, setCopied] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);

  /**
   * The three Greenhouse exports the leader used to forward by hand, as one
   * workbook. Built on click, not on render: the pack walks every candidate
   * and req. Names go through the same `mask` the screen uses. A null cell is
   * written blank — never a zero, never a placeholder date.
   */
  const handleDownloadReportPack = useCallback(() => {
    if (!reportSources) return;
    setPackBusy(true);
    setPackError(null);
    try {
      const reportPack = buildWeeklyReportPack({
        ...reportSources,
        maskName: isMasked ? (value: string) => mask(value, 'name') : undefined,
      });
      const wb = XLSX.utils.book_new();
      for (const sheet of reportPack.sheets) {
        const ws = XLSX.utils.aoa_to_sheet([sheet.columns, ...sheet.rows], { cellDates: true, dateNF: 'yyyy-mm-dd' });
        if (sheet.columnWidths) ws['!cols'] = sheet.columnWidths.map(width => ({ wch: width }));
        XLSX.utils.book_append_sheet(wb, ws, sheet.name);
      }
      const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellDates: true });
      const asOf = reportPack.meta.asOf;
      const stamp = `${asOf.getFullYear()}-${String(asOf.getMonth() + 1).padStart(2, '0')}-${String(asOf.getDate()).padStart(2, '0')}`;
      saveAs(
        new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `platovue-weekly-report-pack-${stamp}.xlsx`
      );
    } catch {
      setPackError('The report pack could not be downloaded. Your data is unchanged. Try again, or narrow the filters for a smaller workbook.');
    } finally {
      setPackBusy(false);
    }
  }, [reportSources, isMasked, mask]);

  // New-hire names: resolved on screen for this account only, never from the
  // pack. Accounts without the permission never ask; the view gets the prop
  // only when the store answered, so it renders the column only then.
  const hireIds = useMemo(() => pack.rolesFilled.rows.map((r) => r.candidateId), [pack.rolesFilled.rows]);
  const { names: resolvedNames, status: namesStatus } = useCandidateNames(hireIds);
  const newHireNames = useMemo<Map<string, string> | undefined>(() => {
    if (namesStatus !== 'ok' || resolvedNames.size === 0) return undefined;
    const out = new Map<string, string>();
    for (const [id, name] of resolvedNames) out.set(id, mask(name, 'name'));
    return out;
  }, [namesStatus, resolvedNames, mask]);

  // Roles filled names the hiring manager and recruiter, so privacy mode has
  // to mask them before the panel and the plain text ever see them.
  const maskedPack = useMemo<WeeklyHiringUpdatePack>(() => {
    if (!isMasked) return pack;
    const maskRow = (row: RoleFilledRow): RoleFilledRow => ({
      ...row,
      hiringManagerName: row.hiringManagerName ? mask(row.hiringManagerName, 'name') : null,
      recruiterName: row.recruiterName ? mask(row.recruiterName, 'name') : null,
    });
    return {
      ...pack,
      rolesFilled: {
        ...pack.rolesFilled,
        rows: pack.rolesFilled.rows.map(maskRow),
        groups: pack.rolesFilled.groups.map((g) => ({ ...g, rows: g.rows.map(maskRow) })),
      },
    };
  }, [pack, isMasked, mask]);

  const plainText = useMemo(() => formatWeeklyHiringUpdateText(maskedPack, orgName), [maskedPack, orgName]);

  const handleCopy = useCallback(async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(plainText);
      } else {
        const area = document.createElement('textarea');
        area.value = plainText;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy hiring update:', err);
    }
  }, [plainText]);

  const handleDownload = useCallback(() => {
    const blob = new Blob([plainText], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hiring-update-${maskedPack.window.lastWeekStart.toISOString().split('T')[0]}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [plainText, maskedPack.window.lastWeekStart]);

  return (
    <>
      {packError && <Notice tone="danger" role="alert" compact className="mb-3">{packError}</Notice>}
      <WeeklyHiringUpdateView
        pack={maskedPack}
        names={newHireNames}
        onOutreachClick={onOutreachEvidence}
        onLeave={onLeave}
        // The brief dialog's own title already says "Weekly hiring update".
        hideTitle
        actions={
          <div className="flex flex-col md:flex-row md:flex-wrap md:justify-end gap-2 w-full md:w-auto [&>button]:whitespace-nowrap">
            <Button
              variant="primary"
              icon={copied ? Check : Copy}
              onClick={handleCopy}
              fullWidthOnMobile
            >
              {copied ? 'Copied' : 'Copy as text'}
            </Button>
            <Button icon={Download} onClick={handleDownload} fullWidthOnMobile>
              Download
            </Button>
            {reportSources && (
              <Button icon={FileSpreadsheet} onClick={handleDownloadReportPack} loading={packBusy} fullWidthOnMobile>
                Download report pack (.xlsx)
              </Button>
            )}
            <ShareReportButton pack={pack} orgName={orgName} maskNames={isMasked} />
          </div>
        }
      />
    </>
  );
}

export default WeeklyHiringUpdate;
