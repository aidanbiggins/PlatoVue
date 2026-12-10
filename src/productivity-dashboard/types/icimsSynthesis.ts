import type { Event, Requisition, User } from './entities';

export interface IcimsSynthesisImportContext {
  requisitions: Requisition[];
  users: User[];
  existingEvents: Event[];
  snapshotCount: number;
  unmappedColumns: string[];
  unmappedStatuses?: string[];
}
