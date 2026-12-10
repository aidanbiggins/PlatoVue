import { firstRunScreen } from '../firstRunScreen';

const base = {
  hasData: false,
  hasAtsIntegration: false,
  syncConnected: false,
  hasOrg: true,
  initialLoadSettled: true,
  onSettings: false,
};

describe('firstRunScreen', () => {
  it('drops a fresh org with nothing connected into the uploader', () => {
    expect(firstRunScreen(base)).toBe('uploader');
  });

  it('lets a fresh org reach Settings to connect Greenhouse', () => {
    expect(firstRunScreen({ ...base, onSettings: true })).toBeNull();
  });

  it('keeps someone with no organization on the uploader, whose first step is creating one', () => {
    expect(firstRunScreen({ ...base, hasOrg: false, onSettings: true })).toBe('uploader');
  });

  it('shows the first-sync progress for a connected org with no rows yet, except on Settings', () => {
    const connected = { ...base, hasAtsIntegration: true, syncConnected: true };
    expect(firstRunScreen(connected)).toBe('greenhouse-sync');
    expect(firstRunScreen({ ...connected, onSettings: true })).toBeNull();
  });

  it('keeps the shell for a connected org before its first pull starts or its first load settles', () => {
    expect(firstRunScreen({ ...base, hasAtsIntegration: true })).toBeNull();
    expect(firstRunScreen({ ...base, hasAtsIntegration: true, syncConnected: true, initialLoadSettled: false })).toBeNull();
    expect(firstRunScreen({ ...base, hasAtsIntegration: true, syncConnected: true, hasOrg: false })).toBeNull();
  });

  it('never covers an org that has data', () => {
    expect(firstRunScreen({ ...base, hasData: true })).toBeNull();
    expect(firstRunScreen({ ...base, hasData: true, hasAtsIntegration: true, syncConnected: true })).toBeNull();
  });
});
