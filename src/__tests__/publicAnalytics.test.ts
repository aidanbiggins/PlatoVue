import { publicPageEvent } from '../publicAnalytics';

const view = (url: string) => ({ type: 'pageview' as const, url });

describe('publicPageEvent', () => {
  it('counts the public pages and sign-in, keeping the sign-up mode and campaign tags', () => {
    expect(publicPageEvent(view('https://www.platovue.com/'))?.url).toBe('https://www.platovue.com/');
    expect(publicPageEvent(view('https://www.platovue.com/about/'))?.url).toBe('https://www.platovue.com/about');
    expect(publicPageEvent(view('https://www.platovue.com/login?mode=signup&utm_source=greenhouse&ref=x#top'))?.url)
      .toBe('https://www.platovue.com/login?mode=signup&utm_source=greenhouse');
  });

  it('drops every app page, whatever it carries', () => {
    for (const path of ['/invite/abc123', '/command-center', '/open-req-status/req-42', '/share/token', '/settings/org', '/diagnose/recruiter?recruiter=u1']) {
      expect(publicPageEvent(view(`https://www.platovue.com${path}`))).toBeNull();
    }
  });

  it('drops query parameters that are not campaign tags or the sign-in mode', () => {
    expect(publicPageEvent(view('https://app.platovue.com/?code=oauth-code&state=s&email=a@b.com'))?.url).toBe('https://app.platovue.com/');
  });

  it('drops an address it cannot read', () => {
    expect(publicPageEvent(view('not a url'))).toBeNull();
  });
});
