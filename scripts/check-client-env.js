function findUnsafeClientVariables(environment) {
  const unsafe = Object.keys(environment).filter(name => (
    /^REACT_APP_/i.test(name) && /SERVICE_ROLE|SECRET|PRIVATE_KEY|MASTER_KEY|CANDIDATE_NAMES_KEY/i.test(name) && environment[name]
  ));
  const publicKey = environment.REACT_APP_SUPABASE_ANON_KEY || '';
  if (publicKey.startsWith('sb_secret_')) unsafe.push('REACT_APP_SUPABASE_ANON_KEY');
  try {
    const payload = JSON.parse(Buffer.from(publicKey.split('.')[1] || '', 'base64url').toString());
    if (payload.role === 'service_role') unsafe.push('REACT_APP_SUPABASE_ANON_KEY');
  } catch {}
  return [...new Set(unsafe)];
}

module.exports = { findUnsafeClientVariables };

if (require.main === module) {
  process.env.NODE_ENV = process.argv.includes('--development') ? 'development' : 'production';
  const getClientEnvironment = require('react-scripts/config/env');
  const unsafe = findUnsafeClientVariables(getClientEnvironment('').raw);
  if (unsafe.length) {
    console.error(`Client build blocked: remove private credentials from ${unsafe.join(', ')}. Browser environment variables are public; keep private credentials in server secrets.`);
    process.exitCode = 1;
  } else {
    console.log('Client environment check passed.');
  }
}
