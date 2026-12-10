// Builds Open Req Status and Leader View off the main thread (see
// services/openReqBuild.ts for why, services/openReqBuildWorkerCore.ts for
// the protocol).
//
// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { createOpenReqBuildHandler, type OpenReqBuildIn } from '../services/openReqBuildWorkerCore';

const workerScope = globalThis as unknown as Worker;
const handle = createOpenReqBuildHandler(message => workerScope.postMessage(message));

workerScope.addEventListener('message', (event: MessageEvent<OpenReqBuildIn>) => {
  if (event.data && typeof event.data === 'object') handle(event.data);
});
