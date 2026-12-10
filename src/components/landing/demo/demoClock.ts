/**
 * The clock every demo on the page reads: the moment the page opened, set
 * once by the page shell and shared, so frames that mount minutes apart (as
 * the visitor scrolls) still show one moment. Tests pin it. Kept apart from
 * the demos so the shell can provide it without loading any of the app.
 */
import { createContext } from 'react';

export const DemoTodayContext = createContext<Date | null>(null);

/** Half-hour slots: the example data's clock moves in these (see demoModel's demoNow). */
export const halfHourOf = (at: Date) => Math.floor(at.getTime() / 1800000);
