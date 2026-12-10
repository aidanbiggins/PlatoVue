#!/usr/bin/env node
/**
 * Step 2 of the candidate-names rollout: move an organization's legacy
 * plaintext names into the encrypted store by looping the candidate-names
 * function's migrate_legacy action until nothing remains. Prints counts only.
 *
 * The action needs an org admin's session. Pass the admin's access token:
 *   ACCESS_TOKEN=<jwt> node scripts/migrate-candidate-names.js <organization_id>
 * (In the app, the token is the access_token inside localStorage['plato-vue-auth'].)
 */
const [, , organizationId] = process.argv;
const token = process.env.ACCESS_TOKEN;
const url = process.env.SUPABASE_URL || process.env.REACT_APP_SUPABASE_URL;
const anon = process.env.SUPABASE_ANON_KEY || process.env.REACT_APP_SUPABASE_ANON_KEY;

if (!organizationId || !token || !url || !anon) {
  console.error('usage: ACCESS_TOKEN=<admin jwt> SUPABASE_URL=... SUPABASE_ANON_KEY=... node scripts/migrate-candidate-names.js <organization_id>');
  process.exit(2);
}

async function main() {
  let total = 0;
  for (let call = 1; call <= 500; call++) {
    const res = await fetch(`${url}/functions/v1/candidate-names`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: anon, authorization: `Bearer ${token}` },
      body: JSON.stringify({ action: 'migrate_legacy', organization_id: organizationId }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.status !== 200) {
      console.error(`call ${call}: HTTP ${res.status} ${body.error || ''}`);
      process.exit(1);
    }
    total += body.migrated || 0;
    console.log(`call ${call}: migrated ${body.migrated}, unusable ${body.unusable ?? 0}, remaining ${body.remaining}${body.column_dropped ? ' (column already dropped)' : ''}`);
    if (!body.remaining) break;
  }
  console.log(`done: ${total} names moved into the protected store`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
