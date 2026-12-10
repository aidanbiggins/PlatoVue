/**
 * ReqNumberText — a req's own number as plain text. A req with no number
 * reads 'No req number', muted, with its internal id in the tooltip, never
 * the raw id itself.
 */

import React from 'react';
import type { Requisition } from '../../types/entities';
import { NO_REQ_NUMBER, ownReqNumber, rowReqNumber } from '../../services/reqDisplay';
import { GreenhouseReqLink } from './GreenhouseReqLink';

export function ReqNumberText({ req, className = '' }: { req: Pick<Requisition, 'req_id' | 'req_number'>; className?: string }) {
  const number = ownReqNumber(req);
  if (number) return className ? <span className={className}>{number}</span> : <>{number}</>;
  return <span className={`text-muted-foreground ${className}`} title={req.req_id}>{NO_REQ_NUMBER}</span>;
}

/** The same for a row that carries its display id already (Leader View rows and snapshots). */
export function RowReqNumberText({ row, className = '' }: { row: { reqId: string; reqNumber: string | null }; className?: string }) {
  const number = rowReqNumber(row);
  if (number) return className ? <span className={className}>{number}</span> : <>{number}</>;
  return <span className={`text-muted-foreground ${className}`} title={row.reqId}>{NO_REQ_NUMBER}</span>;
}

/** The same label as the Greenhouse link (the link only for a synced req). */
export function ReqNumberLink({ req, className = '' }: { req: Pick<Requisition, 'req_id' | 'req_number'>; className?: string }) {
  const number = ownReqNumber(req);
  return <GreenhouseReqLink reqId={req.req_id} reqNumber={req.req_number} label={number ?? NO_REQ_NUMBER} title={number ? undefined : req.req_id} className={`${number ? '' : 'text-muted-foreground'} ${className}`} />;
}

export default ReqNumberText;
