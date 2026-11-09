// Local-only screenshot preview with fictional fixtures. app.js references this
// module only under import.meta.env.DEV, so production builds drop it entirely.
// Open http://127.0.0.1:5173/?preview=client|admin|caregiver|activate#<route>

const ids = {
  client: '00000000-0000-4000-8000-000000000001',
  admin: '00000000-0000-4000-8000-000000000002',
  caregiver: '00000000-0000-4000-8000-000000000003',
};

const applications = [
  {
    id: '3f6c2a1e-8b4d-4c7a-9e21-5d0b7a9c4e10', user_id: null, email: 'maria.sample@example.com', full_name: 'Maria Sample',
    city: 'Irvine', license_type: 'RN', license_number: 'RN-SAMPLE-0001', license_expires: '2028-06-30', experience_years: 7,
    hourly_rate: 62, travel_radius: 20, status: 'pending', review_note: '', created_at: '2026-11-06T17:00:00Z',
    bio: 'Fictional applicant for a design preview. Seven years of home health nursing experience, including post-discharge support and visit documentation.',
  },
  {
    id: '7a1d9e44-2c3b-4f5a-8d6e-1b2c3d4e5f60', user_id: null, email: 'devon.example@example.com', full_name: 'Devon Example',
    city: 'Costa Mesa', license_type: 'LVN', license_number: 'LVN-SAMPLE-0002', license_expires: '2027-09-15', experience_years: 4,
    hourly_rate: 48, travel_radius: 15, status: 'needs_changes', review_note: 'Please confirm the license expiration date.', created_at: '2026-11-04T19:30:00Z',
    bio: 'Fictional applicant for a design preview. Four years of experience in community and home-based care settings.',
  },
  {
    id: 'c2b8e6f1-5d4a-4e3b-9a7c-0f1e2d3c4b5a', user_id: ids.caregiver, email: 'olivia.demo@example.com', full_name: 'Olivia Demo',
    city: 'Tustin', license_type: 'RN', license_number: 'RN-SAMPLE-0003', license_expires: '2029-01-31', experience_years: 11,
    hourly_rate: 70, travel_radius: 25, status: 'approved', review_note: 'License checked with the issuing board (sample).', created_at: '2026-10-30T16:15:00Z',
    bio: 'Fictional applicant for a design preview. Eleven years of skilled nursing experience.',
  },
];

const profiles = {
  client: { user_id: ids.client, full_name: 'Jordan Sample', city: 'Irvine', role: 'client', approval: null },
  admin: { user_id: ids.admin, full_name: 'Alex Reviewer', city: '', role: 'admin', approval: null },
  caregiver: { user_id: ids.caregiver, full_name: 'Olivia Demo', city: 'Tustin', role: 'caregiver', approval: 'approved' },
};
profiles.activate = profiles.caregiver;

export function createPreviewClient(kind) {
  const access = profiles[kind];
  if (!access) return null;
  const session = { user: { id: access.user_id, email: 'preview@example.com' } };
  const ok = data => Promise.resolve({ data, error: null });
  const tables = {
    caregiver_applications: applications,
    caregiver_workspaces: [{ user_id: ids.caregiver, city: 'Tustin', hourly_rate: 70, availability: [] }],
  };
  const from = table => {
    const filters = [];
    let single = false;
    const builder = {
      select: () => builder, order: () => builder, limit: () => builder, update: () => builder,
      eq: (column, value) => { filters.push([column, value]); return builder; },
      single: () => { single = true; return builder; },
      then: (resolve, reject) => {
        const rows = (tables[table] || []).filter(row => filters.every(([c, v]) => row[c] === v));
        const result = single ? { data: rows[0] ?? null, error: rows[0] ? null : { message: 'Not found' } } : { data: rows, error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  };
  return {
    preview: true,
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      getSession: () => ok({ session }),
      signInWithPassword: () => ok({ session }),
      signOut: () => ok(null),
      updateUser: () => ok({}),
      signUp: () => ok({}),
      resetPasswordForEmail: () => ok({}),
    },
    rpc: name => ok(name === 'get_my_access' ? [access] : null),
    from,
    functions: { invoke: () => ok({ message: 'Preview only. No invitation was sent.' }) },
  };
}
