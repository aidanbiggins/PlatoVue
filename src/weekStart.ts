/**
 * Weeks run Monday to Sunday everywhere a week is bucketed or labelled —
 * hires per week, weekly funnel activity, "last 3 full weeks", exec packs:
 * the business closes its week on Sunday night. Imported first by the app
 * entry and by the Jest setup, so every date-fns week helper agrees.
 */
import { setDefaultOptions } from 'date-fns';

setDefaultOptions({ weekStartsOn: 1 });
