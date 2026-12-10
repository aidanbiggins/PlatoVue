// The email org-created-notify sends each platform super admin when a new
// organization is created. Org name, time, creator and a link only; no
// candidate data.

export interface NewOrg {
  name: string;
  created_at: string;
  created_by_email: string | null;
  slug: string | null;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const pacific = (iso: string) =>
  new Date(iso).toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZone: 'America/Los_Angeles', timeZoneName: 'short',
  });

export function composeEmail(org: NewOrg, appUrl: string): { subject: string; text: string; html: string } {
  const subject = `New organization on PlatoVue: ${org.name}`;
  const link = `${appUrl.replace(/\/+$/, '')}/organizations`;
  const when = pacific(org.created_at);
  const by = org.created_by_email ?? 'not recorded';
  const lines = [
    `A new organization was just created on PlatoVue.`,
    '',
    `Name: ${org.name}`,
    `Created: ${when}`,
    `Created by: ${by}`,
    '',
    `It has no data yet. See every organization here: ${link}`,
  ];
  const text = lines.join('\n');
  const row = (k: string, v: string) =>
    `<tr><td style="padding:4px 16px 4px 0;color:#6b7280">${k}</td><td style="padding:4px 0">${escapeHtml(v)}</td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
<p style="margin:0 0 16px;font-size:16px">A new organization was just created on PlatoVue.</p>
<table style="font-size:15px;border-collapse:collapse;margin:0 0 16px">${row('Name', org.name)}${row('Created', when)}${row('Created by', by)}</table>
<p style="margin:0;font-size:15px">It has no data yet. <a href="${escapeHtml(link)}" style="color:#2563eb">See every organization</a>.</p>
</div></body></html>`;
  return { subject, text, html };
}
