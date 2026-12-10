// The pieces every page of one thing shares: its "what to do" panels, the
// rows they list, and the Back rule. The scoped brief they read is
// hooks/useEntityBrief; the link to a thing's page is common/EntityLink.
export { NeedsAMovePanel, type NeedsAMovePanelProps } from './NeedsAMovePanel';
export { CloseToOfferPanel, type CloseToOfferPanelProps } from './CloseToOfferPanel';
export { CountButton } from './CountButton';
export {
  needsAMoveRows, needsAMoveReason, waitWords, closeToOfferItems, NEEDS_A_MOVE_GROUPS, NEEDS_A_MOVE_GROUP_ORDER,
  ENTITY_LIST_PAGE_SIZE, ENTITY_PHONE_FIRST_ROWS, ENTITY_PHONE_STEP,
  type NeedsAMoveRow, type NeedsAMoveGroup, type NeedsAMoveOwner,
} from './needsAMove';
export { entityBackTarget, type EntityPageFrom } from './entityBack';
export { EntityBack, EntityLoading, EntityNoAccess, EntityNotFound, EntityPagePlaceholder, EntityPageShell, reqInLock } from './EntityPageShell';
export type { BriefInput } from './briefInput';
