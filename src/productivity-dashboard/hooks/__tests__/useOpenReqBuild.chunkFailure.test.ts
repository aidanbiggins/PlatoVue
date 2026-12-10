/**
 * After a deploy the worker client's file can be gone from under an open
 * tab. The build then runs on the main thread: the page fills in as before
 * and the document is never reloaded, since this also runs on a sync while
 * the user is reading.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { useOpenReqStatusBuild } from '../useOpenReqBuild';
import { buildOpenReqStatus } from '../../services/openReqBuild';

jest.mock('../../services/openReqBuildClient', () => { throw Object.assign(new Error('Loading chunk 8123 failed.'), { name: 'ChunkLoadError' }); });
jest.mock('../../services/openReqBuild', () => ({ buildOpenReqStatus: jest.fn() }));

const originalEnvironment = process.env.NODE_ENV;
const originalLocation = window.location;
let reload: jest.Mock;
beforeEach(() => {
  Object.assign(process.env, { NODE_ENV: 'production' });
  reload = jest.fn();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, reload } });
});
afterEach(() => {
  Object.assign(process.env, { NODE_ENV: originalEnvironment });
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

it('builds on the main thread when the worker client cannot load, without reloading the page', async () => {
  const built = { inventory: [], pipelineEvidence: {} };
  (buildOpenReqStatus as jest.Mock).mockReturnValue(built);
  const rows = { requisitions: [{ req_id: 'R1' } as any], candidates: [], events: [], users: [] };
  const { result } = renderHook(() => useOpenReqStatusBuild(rows, {} as any, new Date(2026, 10, 16), 'scope'));
  await waitFor(() => expect(result.current.build).toBe(built));
  expect(reload).not.toHaveBeenCalled();
});
