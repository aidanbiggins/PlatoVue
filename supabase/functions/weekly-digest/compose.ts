// The Monday email (plan item 3, slice 5): what one member's stored draft
// says, rendered as plain text and simple HTML, plus the rules the function
// sends by. Pure: no network, no database, no Deno globals, so the test
// script loads it as it is.
//
// The draft (weekly_digests.content) is what the weekly builder stores from
// weeklyDigestFor (src/shared/weeklyDigest.ts, WeeklyDigestContent, version
// 'weekly-digest/3'). It is read field by field: only the fields named here
// are ever rendered, so a stray field never reaches an email. A draft of
// another version or shape, an item that cannot be read, or a candidate or
// application field anywhere refuses the whole draft (digestContentProblems),
// so a mismatch is never sent as a near-empty email.
//
// Links in a draft are absolute, on the app's own origin, and already carry
// ?src=weekly_email&wk=<week>. A link to any other origin refuses the draft.

/** The content version this function reads (WEEKLY_DIGEST_VERSION in src/shared/weeklyDigest.ts). */
export const DIGEST_CONTENT_VERSION = 'weekly-digest/3';
/** The tag every link out of the email carries (DIGEST_LINK_SOURCE in src/shared/weeklyDigest.ts). */
export const DIGEST_LINK_SOURCE = 'weekly_email';

/** One role that needs this member (the Open Req attention rule). */
export interface DigestRole {
  req_number: string | null;
  req_title: string;
  /** The finding Open Req Status leads with for this role. */
  signal: string | null;
  /** The median wait at the flagged step now, beside the usual one; null for any other finding. */
  wait: { stage: string; days: number; usual_days: number } | null;
  /** Weekdays with no recorded stage move, when that is the finding. */
  idle_days: number | null;
  href: string;
}

/** One of the member's open actions. */
export interface DigestAction {
  title: string;
  req_number: string | null;
  req_title: string | null;
  /** Other open actions on the same role. */
  more: number;
  /** The waiting reason. */
  reason: string | null;
  href: string;
}

/** Two readings of one count: last week and the week before; null = not known, never 0. */
export interface DigestPair { last: number | null; prior: number | null }

/** One "last week" line, with the numbers its chart draws. */
export type DigestChange = { text: string; href: string } & (
  | { key: 'hires'; weeks: Array<{ label: string; hires: number }> }
  | { key: 'offers'; live: number; high: number | null; high_weeks: number }
  | { key: 'activity'; stages: Array<DigestPair & { name: string }>; applied: DigestPair }
);

/** What compose renders: the draft read field by field. */
export interface DigestContent {
  /** The Monday of the week the email reports on (weekly_digests.week_start). */
  week_start: string;
  /** Null when Open Req Status is closed to the member (no section). */
  roles: {
    /** `owned`: the member's own roles; `scope`: they own none, so every role they can see. */
    basis: 'owned' | 'scope';
    count: number;
    open: number;
    items: DigestRole[];
    more_href: string;
    everyone: { count: number; open: number } | null;
  } | null;
  /** Null when Command Center is closed to the member (no section). */
  actions: { basis: 'owned' | 'scope'; items: DigestAction[] } | null;
  /** Weeks in a row the member cleared their actions; the line shows from 2 up. */
  streak: number | null;
  changes: DigestChange[];
}

export interface DigestEmail {
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Field names a draft must never carry, at any depth. */
const FORBIDDEN_KEY = /candidate|application|applicant/i;

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const tidy = (value: string) => value.replace(/\s+/g, ' ').trim();

/** The app's origin, or null when APP_URL is not an http(s) address. */
export function appOrigin(appUrl: string): string | null {
  try {
    const u = new URL(appUrl);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch {
    return null;
  }
}

/** A link tagged as coming from this email (src, wk), as the builder tags its own. */
export function taggedLink(appUrl: string, path: string, weekStart: string): string {
  const u = new URL(path, appUrl);
  u.searchParams.set('src', DIGEST_LINK_SOURCE);
  u.searchParams.set('wk', weekStart);
  return u.toString();
}

interface Read { content: DigestContent | null; problems: string[] }

/**
 * The draft's fields compose renders, and why it may not be sent. Problems
 * are field paths only, never values. `rowWeekStart` is the row's
 * weekly_digests.week_start, which the content's own week must match.
 */
function readDraft(raw: unknown, rowWeekStart: string | null | undefined, appUrl: string): Read {
  const problems: string[] = [];
  const walk = (value: unknown, at: string) => {
    if (Array.isArray(value)) { value.forEach((item, i) => walk(item, `${at}[${i}]`)); return; }
    if (isRecord(value)) {
      for (const [key, inner] of Object.entries(value)) {
        if (FORBIDDEN_KEY.test(key)) problems.push(`forbidden_field:${at ? `${at}.` : ''}${key}`);
        walk(inner, at ? `${at}.${key}` : key);
      }
    }
  };
  walk(raw, '');
  const bad = (at: string) => { problems.push(`unreadable:${at}`); };
  if (!isRecord(raw)) { bad('content'); return { content: null, problems }; }
  const c = raw;
  const origin = appOrigin(appUrl);
  if (!origin) bad('app_url');

  if (c.version !== DIGEST_CONTENT_VERSION) bad('version');
  const week = isRecord(c.week) && typeof c.week.start === 'string' && DATE.test(c.week.start) ? c.week.start : null;
  if (!week) bad('week.start');
  else if (week !== rowWeekStart) bad('week.start (not the row\'s week)');

  /** A required non-empty string. */
  const text = (value: unknown, at: string): string => {
    if (typeof value === 'string' && tidy(value)) return tidy(value);
    bad(at);
    return '';
  };
  /** An optional string: null, missing or empty reads as none. */
  const optional = (value: unknown, at: string): string | null => {
    if (value == null) return null;
    if (typeof value !== 'string') { bad(at); return null; }
    return tidy(value) || null;
  };
  /** An absolute link on the app's own origin; anything else refuses the draft. */
  const href = (value: unknown, at: string): string => {
    if (typeof value === 'string' && origin) {
      try {
        const u = new URL(value);
        if (u.origin === origin && !u.username && !u.password) return u.toString();
      } catch { /* refused below */ }
    }
    bad(at);
    return '';
  };
  const count = (value: unknown, at: string): number => {
    if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
    bad(at);
    return 0;
  };
  /** A count that may be unknown (null). */
  const maybeCount = (value: unknown, at: string): number | null => (value === null ? null : count(value, at));
  const pair = (value: unknown, at: string): DigestPair => {
    if (!isRecord(value)) { bad(at); return { last: null, prior: null }; }
    return { last: maybeCount(value.last, `${at}.last`), prior: maybeCount(value.prior, `${at}.prior`) };
  };
  const basis = (value: unknown, at: string): 'owned' | 'scope' => {
    if (value !== 'owned' && value !== 'scope') bad(at);
    return value === 'owned' ? 'owned' : 'scope';
  };
  const list = (value: unknown, at: string): unknown[] => {
    if (Array.isArray(value)) return value;
    bad(at);
    return [];
  };

  let roles: DigestContent['roles'] = null;
  if (c.roles != null) {
    if (!isRecord(c.roles)) bad('roles');
    else {
      const items = list(c.roles.items, 'roles.items').map((r, i): DigestRole => {
        const at = `roles.items[${i}]`;
        if (!isRecord(r)) { bad(at); return { req_number: null, req_title: '', signal: null, wait: null, idle_days: null, href: '' }; }
        let wait: DigestRole['wait'] = null;
        if (r.wait !== null) {
          if (!isRecord(r.wait)) bad(`${at}.wait`);
          else wait = { stage: text(r.wait.stage, `${at}.wait.stage`), days: count(r.wait.days, `${at}.wait.days`), usual_days: count(r.wait.usual_days, `${at}.wait.usual_days`) };
        }
        return {
          req_number: optional(r.req_number, `${at}.req_number`),
          req_title: text(r.req_title, `${at}.req_title`),
          signal: optional(r.signal, `${at}.signal`),
          wait,
          idle_days: maybeCount(r.idle_days, `${at}.idle_days`),
          href: href(r.href, `${at}.href`),
        };
      });
      const total = count(c.roles.count, 'roles.count');
      if (total < items.length) bad('roles.count');
      const open = count(c.roles.open, 'roles.open');
      if (open < total) bad('roles.open');
      let everyone: { count: number; open: number } | null = null;
      if (c.roles.everyone !== null) {
        const e = isRecord(c.roles.everyone) ? c.roles.everyone : {};
        everyone = { count: count(e.count, 'roles.everyone.count'), open: count(e.open, 'roles.everyone.open') };
        if (everyone.count > everyone.open) bad('roles.everyone');
      }
      roles = { basis: basis(c.roles.basis, 'roles.basis'), count: total, open, items, more_href: href(c.roles.more_href, 'roles.more_href'), everyone };
    }
  }

  let actions: DigestContent['actions'] = null;
  if (c.actions != null) {
    if (!isRecord(c.actions)) bad('actions');
    else {
      const items = list(c.actions.items, 'actions.items').map((r, i): DigestAction => {
        const at = `actions.items[${i}]`;
        if (!isRecord(r)) { bad(at); return { title: '', req_number: null, req_title: null, more: 0, reason: null, href: '' }; }
        return {
          title: text(r.title, `${at}.title`),
          req_number: optional(r.req_number, `${at}.req_number`),
          req_title: optional(r.req_title, `${at}.req_title`),
          more: count(r.more, `${at}.more`),
          reason: optional(r.reason, `${at}.reason`),
          href: href(r.href, `${at}.href`),
        };
      });
      actions = { basis: basis(c.actions.basis, 'actions.basis'), items };
    }
  }

  const changes: DigestChange[] = [];
  list(c.what_changed ?? [], 'what_changed').forEach((r, i) => {
    const at = `what_changed[${i}]`;
    if (!isRecord(r)) { bad(at); return; }
    if (typeof r.text !== 'string') { bad(`${at}.text`); return; }
    const line = tidy(r.text);
    const link = href(r.href, `${at}.href`);
    const chart = r.chart;
    if (!isRecord(chart)) { bad(`${at}.chart`); return; }
    let change: DigestChange;
    if (r.key === 'hires') {
      change = { key: 'hires', text: line, href: link, weeks: list(chart.weeks, `${at}.chart.weeks`).map((w, n) => {
        const wat = `${at}.chart.weeks[${n}]`;
        if (!isRecord(w)) { bad(wat); return { label: '', hires: 0 }; }
        return { label: text(w.label, `${wat}.label`), hires: count(w.hires, `${wat}.hires`) };
      }) };
    } else if (r.key === 'offers') {
      change = { key: 'offers', text: line, href: link, live: count(chart.live, `${at}.chart.live`), high: maybeCount(chart.high, `${at}.chart.high`), high_weeks: count(chart.weeks, `${at}.chart.weeks`) };
    } else if (r.key === 'activity') {
      change = { key: 'activity', text: line, href: link, applied: pair(chart.applied, `${at}.chart.applied`), stages: list(chart.stages, `${at}.chart.stages`).map((x, n) => {
        const sat = `${at}.chart.stages[${n}]`;
        return { name: isRecord(x) ? text(x.name, `${sat}.name`) : '', ...pair(x, sat) };
      }) };
    } else { bad(`${at}.key`); return; }
    // A line with nothing to say is left out; it is not a shape problem.
    if (line) changes.push(change);
  });

  let streak: number | null = null;
  if (c.streak != null) {
    if (!isRecord(c.streak)) bad('streak');
    else streak = count(c.streak.weeks, 'streak.weeks');
  }

  if (problems.length > 0 || !week) return { content: null, problems };
  return { content: { week_start: week, roles, actions, streak, changes }, problems };
}

/** Why a stored draft may not be sent: field paths only, never values. Empty = it may be sent. */
export function digestContentProblems(raw: unknown, rowWeekStart: string | null | undefined, appUrl: string): string[] {
  return readDraft(raw, rowWeekStart, appUrl).problems;
}

/** The draft's fields compose renders, or null when it may not be sent (see digestContentProblems). */
export function readDigestContent(raw: unknown, rowWeekStart: string | null | undefined, appUrl: string): DigestContent | null {
  return readDraft(raw, rowWeekStart, appUrl).content;
}

/** The streak line, only from 2 weeks up (owner, 2026-12-21). No badge, no loss message. */
export function streakLine(streak: number | null): string | null {
  return streak !== null && streak >= 2 ? `${streak} weeks in a row you cleared your actions` : null;
}

export function digestSubject(content: DigestContent): string {
  // "Needs you" is said of their own roles only.
  if (content.roles?.basis === 'owned' && content.roles.count > 0) {
    const n = content.roles.count;
    return n === 1 ? 'Your PlatoVue week: 1 of your roles needs you' : `Your PlatoVue week: ${n} of your roles need you`;
  }
  return 'Your PlatoVue week';
}

export const FOOTER = (workspace: string) => `You get this every Monday because you are a member of ${workspace} on PlatoVue.`;
/** The streak is drawn as squares up to this many; the words carry the full count. */
const STREAK_SQUARES = 12;
export const TURN_OFF_LABEL = 'Turn off this email';

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const roleName = (reqNumber: string | null, reqTitle: string | null) => [reqNumber, reqTitle].filter(Boolean).join(' ') || null;
const num = (n: number) => n.toLocaleString('en-US');
const days = (n: number) => (n === 0 ? 'under 1 day' : n === 1 ? '1 day' : `${num(n)} days`);
/** "10d waiting, 7d overdue" as the app's action rows say it, spelled out for the email. */
const spellDays = (text: string) => text.replace(/\b(\d+)d\b/g, (_, n) => (n === '1' ? '1 day' : `${n} days`));

/** "Dec 14 – Dec 20": the reported week, from its Monday. */
export function weekLabel(weekStart: string): string {
  const at = (plus: number) => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.parse(`${weekStart}T12:00:00Z`) + plus * 86_400_000));
  return `${at(0)} – ${at(6)}`;
}

/** ", 12 more than the week before"; nothing when either side is unknown. */
function versusPrior({ last, prior }: DigestPair): string {
  if (last === null || prior === null) return '';
  if (last === prior) return ', the same as the week before';
  return `, ${num(Math.abs(last - prior))} ${last > prior ? 'more' : 'fewer'} than the week before`;
}

/** Why a role is on the list, in words (the plain-text email, and the caption when there is no wait to draw). */
function roleReason(r: DigestRole): string | null {
  if (r.wait) return `${r.wait.stage}: the typical person there has waited ${days(r.wait.days)}; usually ${days(r.wait.usual_days)}`;
  if (r.idle_days !== null) return `No recorded stage move in ${r.idle_days === 1 ? '1 weekday' : `${num(r.idle_days)} weekdays`}`;
  return r.signal;
}

// ---------------------------------------------------------------------------
// Drawing. Charts are table cells with a background colour: no images, SVG or
// script, so they show in every mail app, images blocked or not. Every bar
// has its number beside it (an email has no hover), and the colour only
// separates now from before: the brand blue is now, grey is the comparison.
// ---------------------------------------------------------------------------

const INK = '#0f172a';
const SOFT = '#475569';
const NOW = '#0284c7';
const BEFORE = '#94a3b8';
const RULE = '#e2e8f0';
const BUTTON = '#0369a1';
const COLUMN_HEIGHT = 84;

const TABLE = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

/** A horizontal bar: `share` of the track, 0 draws nothing. */
function bar(share: number, color: string): string {
  const pct = share <= 0 ? 0 : Math.min(100, Math.max(1, Math.round(share * 100)));
  const fill = pct > 0 ? `<td width="${pct}%" height="12" bgcolor="${color}" style="width:${pct}%;height:12px;background:${color};border-radius:0 4px 4px 0;font-size:0;line-height:0">&nbsp;</td>` : '';
  const rest = pct < 100 ? `<td height="12" style="height:12px;font-size:0;line-height:0">&nbsp;</td>` : '';
  return `<table ${TABLE} width="100%" style="width:100%;border-left:1px solid ${BEFORE}"><tr>${fill}${rest}</tr></table>`;
}

interface BarRow { label: string; value: string; share: number; color: string; strong: boolean }
function barRows(rows: BarRow[], labelWidth: number, valueWidth: number): string {
  const cell = (r: BarRow) => `font-size:13px;line-height:18px;color:${r.strong ? INK : SOFT};${r.strong ? 'font-weight:600;' : ''}`;
  return `<table ${TABLE} width="100%" style="width:100%">${rows.map(r =>
    `<tr><td width="${labelWidth}" style="width:${labelWidth}px;padding:2px 8px 2px 0;${cell(r)}">${escapeHtml(r.label)}</td><td style="padding:2px 0">${bar(r.share, r.color)}</td><td width="${valueWidth}" align="right" style="width:${valueWidth}px;padding:2px 0 2px 8px;white-space:nowrap;${cell(r)}">${escapeHtml(r.value)}</td></tr>`).join('')}</table>`;
}

/** Hires each week as columns on one baseline, last week in blue. */
function hiresColumns(weeks: Array<{ label: string; hires: number }>): string {
  const top = Math.max(1, ...weeks.map(w => w.hires));
  const last = weeks.length - 1;
  const columns = weeks.map((w, i) => {
    const h = w.hires === 0 ? 0 : Math.max(3, Math.round((w.hires / top) * COLUMN_HEIGHT));
    const color = i === last ? NOW : BEFORE;
    const mark = h > 0 ? `<table ${TABLE} align="center" style="margin:0 auto"><tr><td width="24" height="${h}" bgcolor="${color}" style="width:24px;height:${h}px;background:${color};border-radius:4px 4px 0 0;font-size:0;line-height:0">&nbsp;</td></tr></table>` : '';
    return `<td valign="bottom" align="center" height="${COLUMN_HEIGHT + 24}" style="height:${COLUMN_HEIGHT + 24}px;vertical-align:bottom;border-bottom:1px solid ${BEFORE}"><div style="padding-bottom:4px;font-size:13px;line-height:16px;color:${i === last ? INK : SOFT};${i === last ? 'font-weight:700' : ''}">${num(w.hires)}</div>${mark}</td>`;
  }).join('');
  const labels = weeks.map((w, i) => `<td align="center" style="padding-top:6px;font-size:11px;line-height:14px;color:${i === last ? INK : SOFT};${i === last ? 'font-weight:700' : ''}">${escapeHtml(w.label).replace(' ', '<br>')}</td>`).join('');
  return `<table ${TABLE} width="100%" style="width:100%;table-layout:fixed"><tr>${columns}</tr><tr>${labels}</tr></table>
<p style="margin:6px 0 0;font-size:12px;color:${SOFT}">Hires each week, by the Monday it started</p>`;
}

const swatch = (color: string, label: string) => `<span style="display:inline-block;width:10px;height:10px;background:${color};border-radius:2px">&nbsp;</span>&nbsp;${label}`;

/** Interviews held by stage: last week over the week before, on one scale. */
function activityBars(stages: Array<DigestPair & { name: string }>): string {
  const top = Math.max(1, ...stages.flatMap(s => [s.last ?? 0, s.prior ?? 0]));
  const showPrior = stages.some(s => s.prior !== null);
  const rows = stages.flatMap((s): BarRow[] => {
    if (s.last === null) return [{ label: s.name, value: 'Not recorded', share: 0, color: NOW, strong: false }];
    return [
      { label: s.name, value: num(s.last), share: s.last / top, color: NOW, strong: true },
      ...(s.prior === null ? [] : [{ label: '', value: num(s.prior), share: s.prior / top, color: BEFORE, strong: false }]),
    ];
  });
  const legend = showPrior ? `<p style="margin:0 0 6px;font-size:12px;color:${SOFT}">${swatch(NOW, 'Last week')} &nbsp;&nbsp; ${swatch(BEFORE, 'Week before')}</p>` : '';
  return legend + barRows(rows, 124, stages.some(s => s.last === null) ? 84 : 48);
}

/**
 * The email for one member. `appUrl` is the app's address; `unsubscribeUrl`
 * is this member's own off link (it is also the List-Unsubscribe target).
 */
export function composeWeeklyDigest(content: DigestContent, ctx: { workspace: string; appUrl: string; unsubscribeUrl: string }): DigestEmail {
  // The builder's links name the workspace they were built for; the email's own
  // links repeat it, so a member of two lands in this one.
  const built = [...content.changes, ...(content.roles?.items ?? []), ...(content.actions?.items ?? [])][0];
  const org = built ? new URL(built.href).searchParams.get('workspace') : null;
  const link = (p: string) => {
    const u = new URL(taggedLink(ctx.appUrl, p, content.week_start));
    if (org) u.searchParams.set('workspace', org);
    return u.toString();
  };
  const workspace = ctx.workspace.replace(/\s+/g, ' ').trim() || 'your workspace';
  const week = weekLabel(content.week_start);
  const home = link('/');
  const footer = FOOTER(workspace);
  const text: string[] = [`PlatoVue: ${workspace}, week of ${week}`, ''];
  const blocks: string[] = [];

  const a = (href: string, label: string, style: string) => `<a href="${escapeHtml(href)}" style="${style}">${escapeHtml(label)}</a>`;
  const more = (href: string, label: string) => `<p style="margin:12px 0 0;font-size:14px">${a(href, label, `color:${BUTTON};font-weight:600;text-decoration:underline`)}</p>`;
  const h2 = (title: string) => `<h2 style="margin:0 0 12px;font-size:18px;line-height:24px;color:${INK}">${escapeHtml(title)}</h2>`;
  const itemLink = (href: string, label: string) => a(href, label, `color:${INK};font-size:15px;line-height:22px;font-weight:600;text-decoration:underline`);
  const detail = (line: string) => `<div style="font-size:14px;line-height:20px;color:${SOFT}">${escapeHtml(line)}</div>`;

  // 1. Hires: the answer first.
  for (const c of content.changes) {
    if (c.key !== 'hires') continue;
    text.push(c.text, ...(c.weeks.length > 1 ? [`Hires each week: ${c.weeks.map(w => `${w.label} ${num(w.hires)}`).join(', ')}`] : []), `  ${c.href}`, '');
    blocks.push(`${h2(c.text)}${c.weeks.length > 1 ? hiresColumns(c.weeks) : ''}${more(c.href, 'See hires in Command Center')}`);
  }

  // 2. The roles, with the wait each was flagged for beside its usual.
  if (content.roles) {
    const { basis, count: total, open, items, everyone, more_href } = content.roles;
    const own = basis === 'owned';
    const heading = own ? 'Your roles that need you' : 'Roles that need attention';
    const none = own ? 'None of your roles needs you this week.' : 'No role needs attention this week.';
    const wider = everyone ? `All the roles you can see: ${num(everyone.count)} of ${num(everyone.open)} need attention` : null;
    const widerHtml = wider ? more(link('/open-req-status'), wider) : '';
    text.push(heading);
    if (total === 0) {
      text.push(none);
      blocks.push(`${h2(heading)}${detail(none)}${widerHtml}`);
    } else {
      const share = `${num(total)} of ${own ? 'your ' : ''}${num(open)} open ${open === 1 ? 'role' : 'roles'}`;
      text.push(share);
      const top = Math.max(1, ...items.flatMap(r => (r.wait ? [r.wait.days, r.wait.usual_days] : [])));
      const itemHtml = items.map(r => {
        const name = roleName(r.req_number, r.req_title) ?? r.req_title;
        const reason = roleReason(r);
        text.push(`- ${name}${reason ? ` (${reason})` : ''}`, `  ${r.href}`);
        const picture = r.wait
          ? detail(`${r.wait.stage}: typical wait`) + barRows([
            { label: 'Now', value: days(r.wait.days), share: r.wait.days / top, color: NOW, strong: true },
            { label: 'Usual', value: days(r.wait.usual_days), share: r.wait.usual_days / top, color: BEFORE, strong: false },
          ], 44, 78)
          : reason ? detail(reason) : '';
        return `<div style="margin:16px 0 0">${itemLink(r.href, name)}${picture}</div>`;
      }).join('');
      const meter = `<table ${TABLE} width="100%" style="width:100%"><tr><td bgcolor="${RULE}" style="background:${RULE};border-radius:4px"><table ${TABLE} width="${Math.max(1, Math.round((total / open) * 100))}%" style="width:${Math.max(1, Math.round((total / open) * 100))}%"><tr><td height="8" bgcolor="${NOW}" style="height:8px;background:${NOW};border-radius:4px;font-size:0;line-height:0">&nbsp;</td></tr></table></td></tr></table>`;
      const rest = total - items.length;
      if (rest > 0) text.push(`- ${num(rest)} more on Open req status`, `  ${more_href}`);
      blocks.push(`${h2(heading)}<p style="margin:-6px 0 6px;font-size:14px;color:${SOFT}">${escapeHtml(share)}</p>${meter}${itemHtml}${rest > 0 ? more(more_href, `${num(rest)} more on Open req status`) : ''}${widerHtml}`);
    }
    if (wider) text.push(wider);
    text.push('');
  }

  // 3. The member's own actions, and the streak as filled squares.
  if (content.actions) {
    const { items } = content.actions;
    const title = content.actions.basis === 'owned' ? 'Your actions' : 'Open actions';
    text.push(title);
    if (items.length === 0) text.push('No open actions this week.');
    const itemHtml = items.map((x, i) => {
      const said = [roleName(x.req_number, x.req_title), x.reason ? spellDays(x.reason) : null].filter(Boolean).join(': ');
      const line = [said, x.more > 0 ? `${num(x.more)} more on this role` : null].filter(Boolean).join('. ');
      text.push(`- ${x.title}${line ? ` (${line})` : ''}`, `  ${x.href}`);
      return `<div style="margin:${i === 0 ? 0 : 12}px 0 0">${itemLink(x.href, x.title)}${line ? detail(line) : ''}</div>`;
    }).join('');
    const streak = streakLine(content.streak);
    if (streak) text.push(streak);
    const squares = Array.from({ length: Math.min(content.streak ?? 0, STREAK_SQUARES) }, () => `<span style="display:inline-block;width:12px;height:12px;line-height:12px;vertical-align:middle;margin-right:3px;background:${NOW};border-radius:3px">&nbsp;</span>`).join('');
    blocks.push(`${h2(title)}${items.length === 0 ? detail('No open actions this week.') : itemHtml}${streak ? `<p style="margin:16px 0 0;font-size:14px;color:${INK}">${squares}&nbsp; ${escapeHtml(streak)}</p>` : ''}`);
    text.push('');
  }

  // 4. Interviews held, and 5. offers out.
  for (const c of content.changes) {
    if (c.key === 'activity') {
      const title = 'Interviews held last week';
      const applied = c.applied.last === null ? null : `${num(c.applied.last)} ${c.applied.last === 1 ? 'application' : 'applications'} received${versusPrior(c.applied)}.`;
      text.push(title, ...c.stages.map(s => `- ${s.name}: ${s.last === null ? 'not recorded' : `${num(s.last)}${versusPrior(s)}`}`), ...(applied ? [applied] : []), `  ${c.href}`, '');
      blocks.push(`${h2(title)}${activityBars(c.stages)}${applied ? `<p style="margin:10px 0 0;font-size:14px;color:${INK}">${escapeHtml(applied)}</p>` : ''}${more(c.href, 'See the funnel in Overview')}`);
    } else if (c.key === 'offers') {
      const title = c.live === 1 ? '1 offer out now' : `${num(c.live)} offers out now`;
      text.push(c.text, `  ${c.href}`, '');
      const top = Math.max(1, c.live, c.high ?? 0);
      blocks.push(`${h2(title)}${c.high === null ? '' : barRows([
        { label: 'Now', value: num(c.live), share: c.live / top, color: NOW, strong: true },
        { label: `Highest in ${c.high_weeks} weeks`, value: num(c.high), share: c.high / top, color: BEFORE, strong: false },
      ], 148, 40)}${more(c.href, 'See offers')}`);
    }
  }

  text.push(`Open PlatoVue: ${home}`, '', footer, `${TURN_OFF_LABEL}: ${ctx.unsubscribeUrl}`);

  // The mark is the app's own icon at a fixed address (the same for every
  // reader, so it tells us nothing); the name is text, so the header holds
  // with images blocked.
  const logo = new URL('/favicon-192.png', ctx.appUrl).toString();
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK}">
<table ${TABLE} width="100%" bgcolor="#f1f5f9" style="width:100%;background:#f1f5f9"><tr><td align="center" style="padding:24px 12px">
<table ${TABLE} width="100%" bgcolor="#ffffff" style="width:100%;max-width:560px;background:#ffffff;border-radius:12px;text-align:left">
<tr><td style="padding:20px 24px;border-bottom:1px solid ${RULE}"><table ${TABLE} width="100%" style="width:100%"><tr>
<td width="44" style="width:44px"><img src="${escapeHtml(logo)}" width="32" height="32" alt="" style="display:block;border:0;width:32px;height:32px"></td>
<td style="font-size:20px;line-height:24px;font-weight:700;color:${INK}">PlatoVue</td>
<td align="right" style="font-size:13px;line-height:18px;color:${SOFT}">${escapeHtml(workspace)}<br>${escapeHtml(week)}</td>
</tr></table></td></tr>
${blocks.map(b => `<tr><td style="padding:24px;border-bottom:1px solid ${RULE}">${b}</td></tr>`).join('\n')}
<tr><td style="padding:24px"><a href="${escapeHtml(home)}" style="display:inline-block;background:${BUTTON};color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 18px;border-radius:8px">Open PlatoVue</a>
<p style="margin:20px 0 0;font-size:13px;line-height:19px;color:${SOFT}">${escapeHtml(footer)} <a href="${escapeHtml(ctx.unsubscribeUrl)}" style="color:${SOFT}">${TURN_OFF_LABEL}</a></p></td></tr>
</table></td></tr></table></body></html>`;

  return {
    subject: digestSubject(content).replace(/\s+/g, ' ').trim(),
    text: text.join('\n'),
    html,
    headers: {
      'List-Unsubscribe': `<${ctx.unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
}

/** What test_to_self sends when the member has no draft for the week: made-up roles, no real data. */
export function sampleDigestContent(weekStart: string, appUrl: string): DigestContent {
  const link = (p: string) => taggedLink(appUrl, p, weekStart);
  return {
    week_start: weekStart,
    roles: {
      basis: 'owned',
      count: 2,
      open: 9,
      more_href: link('/open-req-status'),
      everyone: { count: 6, open: 31 },
      items: [
        { req_number: null, req_title: 'Sample role: Account Executive', signal: 'Onsite running long', wait: { stage: 'Onsite', days: 24, usual_days: 9 }, idle_days: null, href: link('/open-req-status') },
        { req_number: null, req_title: 'Sample role: Data Engineer', signal: 'Recruiter screen running long', wait: { stage: 'Recruiter screen', days: 11, usual_days: 4 }, idle_days: null, href: link('/open-req-status') },
      ],
    },
    actions: { basis: 'owned', items: [{ title: 'Sample action: give interview feedback', more: 1, req_number: null, req_title: 'Sample role: Data Engineer', reason: '3d waiting, 1d overdue', href: link('/command-center') }] },
    streak: 2,
    changes: [
      { key: 'hires', text: 'Sample: 3 hires last week, 1 more than the week before.', href: link('/command-center'), weeks: [2, 1, 4, 3, 0, 5, 2, 3].map((hires, i) => ({ label: weekLabel(new Date(Date.parse(`${weekStart}T12:00:00Z`) - (7 - i) * 7 * 86_400_000).toISOString().slice(0, 10)).split(' – ')[0], hires })) },
      { key: 'offers', text: 'Sample: offers out: 4 live now, below the 26-week high of 7.', href: link('/diagnose/offers'), live: 4, high: 7, high_weeks: 26 },
      { key: 'activity', text: 'Sample activity', href: link('/diagnose/overview'), applied: { last: 85, prior: 72 }, stages: [{ name: 'Recruiter screens', last: 12, prior: 15 }, { name: 'HM screens', last: 6, prior: 4 }, { name: 'Onsites', last: 4, prior: 4 }] },
    ],
  };
}

// ---------------------------------------------------------------------------
// The off link: no sign-in, so the link itself proves who it is for.
// token = base64url("<user>|<org>|<base64url(HMAC-SHA256(secret, "<user>|<org>"))>")
// ---------------------------------------------------------------------------

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromBase64Url = (text: string): string | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    return atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  } catch {
    return null;
  }
};

async function sign(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))));
}

export async function unsubscribeToken(secret: string, userId: string, organizationId: string): Promise<string> {
  const message = `${userId}|${organizationId}`;
  return toBase64Url(new TextEncoder().encode(`${message}|${await sign(secret, message)}`));
}

/** Who a token is for, or null when it is garbled or was not signed with this secret. */
export async function verifyUnsubscribeToken(secret: string, token: string | null): Promise<{ userId: string; organizationId: string } | null> {
  if (!secret || !token || token.length > 512) return null;
  const decoded = fromBase64Url(token);
  if (decoded === null) return null;
  const parts = decoded.split('|');
  if (parts.length !== 3) return null;
  const [userId, organizationId, given] = parts;
  if (!UUID.test(userId) || !UUID.test(organizationId)) return null;
  const expected = await sign(secret, `${userId}|${organizationId}`);
  if (expected.length !== given.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0 ? { userId, organizationId } : null;
}

export function unsubscribeUrl(supabaseUrl: string, token: string): string {
  return `${supabaseUrl.replace(/\/+$/, '')}/functions/v1/weekly-digest?unsubscribe=${encodeURIComponent(token)}`;
}

export const UNSUBSCRIBED_PAGE = (workspace: string) =>
  `You will not get the Monday email from ${workspace.replace(/\s+/g, ' ').trim() || 'your workspace'} any more. You can turn it back on in PlatoVue under Settings.`;
export const BAD_LINK_PAGE = 'This link is not valid. You can turn the Monday email off in PlatoVue under Settings.';
export const UNSUBSCRIBE_FAILED_PAGE = 'Your choice could not be saved just now. Try the link again in a minute, or turn the Monday email off in PlatoVue under Settings.';

// ---------------------------------------------------------------------------
// When a draft goes out. A draft's week_start is the Monday of the week it
// reports on (lastCompleteWeek, as the builder cuts it); it goes out from
// 07:00 on the Monday after that week, organization time, and only during
// that following week. Weeks run Monday to Sunday on the organization's
// calendar dates.
// ---------------------------------------------------------------------------

export const SEND_HOUR = 7;

/** A usable IANA zone, or UTC (as orgTimezone does when none is set). */
export function safeTimezone(tz: unknown): string {
  if (typeof tz !== 'string' || !tz) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** The organization's calendar date, weekday (1 = Monday … 7 = Sunday) and hour at `now`. */
export function orgClock(now: Date, tz: string): { date: string; weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: safeTimezone(tz), year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(get('weekday')) + 1;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, weekday, hour: Number(get('hour')) % 24 };
}

/** The Monday of the organization's current week (YYYY-MM-DD), counted in calendar days. */
export function currentWeekStart(now: Date, tz: string): string {
  const { date, weekday } = orgClock(now, tz);
  const [y, m, d] = date.split('-').map(Number);
  const monday = new Date(Date.UTC(y, m - 1, d - (weekday - 1)));
  return monday.toISOString().slice(0, 10);
}

/** The Monday of the week the organization's emails report on this week: the last complete week (calendar days). */
export function reportWeekStart(now: Date, tz: string): string {
  const [y, m, d] = currentWeekStart(now, tz).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 7)).toISOString().slice(0, 10);
}

/** Whether a draft reporting on `weekStart` may go out at `now`: that week ended, and this Monday 07:00 has passed. */
export function sendDue(weekStart: string, now: Date, tz: string): 'due' | 'not_this_week' | 'not_yet' {
  if (weekStart !== reportWeekStart(now, tz)) return 'not_this_week';
  const { weekday, hour } = orgClock(now, tz);
  return weekday > 1 || hour >= SEND_HOUR ? 'due' : 'not_yet';
}

/**
 * DIGEST_FIRST_WEEK: the Monday (YYYY-MM-DD) of the first week that may be
 * reported on, so sends can be switched on ahead of the first Monday. Unset =
 * no limit. A value that is not a real Monday is 'invalid', and nothing sends.
 */
export function parseFirstWeek(value: string | undefined | null): string | null | 'invalid' {
  const day = (value ?? '').trim();
  if (!day) return null;
  const at = new Date(`${day}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day || at.getUTCDay() !== 1) return 'invalid';
  return day;
}

/** DIGEST_ALLOWLIST: comma-separated user ids. Unset or empty = no limit. */
export function parseAllowlist(value: string | undefined | null): Set<string> | null {
  const ids = (value ?? '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  return ids.length > 0 ? new Set(ids) : null;
}
