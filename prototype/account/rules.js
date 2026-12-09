const approvalBlocksRounds = access => ['rejected', 'needs_changes', 'suspended'].includes(access?.approval);

export function accessDecision(route, access) {
  const section = route.split('/')[0];
  if (!['client', 'caregiver', 'admin', 'rounds'].includes(section)) return 'allow';
  if (!access) return 'signin';
  if (section === 'admin') return access.role === 'admin' ? 'allow' : 'forbidden';
  if (section === 'caregiver') return access.role === 'caregiver' && access.approval === 'approved' ? 'allow' : 'forbidden';
  // Care team membership and prior approval decisions are enforced by the database.
  if (section === 'rounds') return access.role === 'admin' || approvalBlocksRounds(access) ? 'forbidden' : 'allow';
  return access.role === 'admin' ? 'forbidden' : 'allow';
}

/** Where an account lands after sign-in. */
export function homeFor(access, onTeam) {
  if (access?.role === 'admin') return 'admin';
  if (approvalBlocksRounds(access)) return 'client';
  if (onTeam || (access?.role === 'caregiver' && access.approval === 'approved')) return 'rounds';
  return 'client';
}

export function validateApplication(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid application.');
  const text = (name, min, max) => {
    if (typeof input[name] !== 'string') throw new Error(`Please complete ${name.replaceAll('_', ' ')}.`);
    const value = input[name].trim();
    if (value.length < min || value.length > max) throw new Error(`Please check ${name.replaceAll('_', ' ')}.`);
    return value;
  };
  const number = (name, min, max, integer = false) => {
    if (input[name] === '' || input[name] == null) throw new Error(`Please complete ${name.replaceAll('_', ' ')}.`);
    const value = Number(input[name]);
    if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) throw new Error(`Please check ${name.replaceAll('_', ' ')}.`);
    return value;
  };
  const email = text('email', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid email address.');
  const license_type = text('license_type', 2, 3);
  if (!['RN', 'LVN'].includes(license_type)) throw new Error('Choose RN or LVN.');
  const license_expires = text('license_expires', 10, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(license_expires) || !Number.isFinite(Date.parse(license_expires)) || new Date(license_expires).toISOString().slice(0,10) !== license_expires) throw new Error('Enter a valid license expiration date.');
  return {full_name:text('full_name',2,120),email,city:text('city',2,120),license_type,license_number:text('license_number',2,80),license_expires,experience_years:number('experience_years',0,80,true),hourly_rate:number('hourly_rate',1,1000),travel_radius:number('travel_radius',1,100,true),bio:text('bio',20,4000)};
}

export function validChallenge(result, expectedHosts) {
  return result?.success === true && result.action === 'caregiver_application' && expectedHosts.includes(result.hostname);
}

// Supabase appends the session in the fragment, then the app chooses the next screen.
export function authEmailRedirect(siteUrl) {
  return new URL('/', siteUrl).href;
}

export function authCallbackState(hash) {
  const params=new URLSearchParams(hash.replace(/^#/,''));
  return {expired:params.has('error')||params.has('error_code'),credentialFlow:hash==='#set-password'||['recovery','invite'].includes(params.get('type'))};
}
