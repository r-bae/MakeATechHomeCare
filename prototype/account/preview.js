// Local-only screenshot preview with fictional fixtures. app.js calls this only
// under import.meta.env.DEV, and the module has no top-level side effects, so
// production builds drop it entirely.
// Open http://127.0.0.1:5173/?preview=caregiver|lead|admin|family|activate#<route>

export function createPreviewClient(kind) {
  const fixture = buildFixture();
  const access = fixture.profiles[kind];
  if (!access) return null;
  const me = access.user_id;
  const session = { user: { id: me, email: 'preview@example.com' } };
  const ok = data => Promise.resolve({ data, error: null });
  const fail = message => Promise.resolve({ data: null, error: { message, code: 'P0001' } });
  const memberOf = fixture.members.some(m => m.user_id === me);
  const visible = table => {
    const rows = fixture.tables[table] ?? [];
    if (table === 'profiles') return access.role === 'admin' ? Object.values(fixture.profiles) : [access];
    if (table === 'emergency_alerts' && !memberOf) return rows.filter(a => a.raised_by === me);
    if (table === 'reminders') return rows.filter(r => r.user_id === me);
    if (['caregiver_applications', 'caregiver_workspaces'].includes(table)) return access.role === 'admin' ? rows : rows.filter(r => r.user_id === me);
    if (access.role === 'admin' && ['care_teams', 'team_members', 'team_invites'].includes(table)) return rows;
    return memberOf ? rows : [];
  };
  const from = table => {
    const filters = [];
    let single = false, order = null, limit = null;
    const builder = {
      select: () => builder, update: () => builder,
      eq: (c, v) => { filters.push(r => r[c] === v); return builder; },
      neq: (c, v) => { filters.push(r => r[c] !== v); return builder; },
      gte: (c, v) => { filters.push(r => r[c] >= v); return builder; },
      lt: (c, v) => { filters.push(r => r[c] < v); return builder; },
      order: (c, o = {}) => { order = [c, o.ascending !== false]; return builder; },
      limit: n => { limit = n; return builder; },
      single: () => { single = true; return builder; },
      then: (resolve, reject) => {
        let rows = visible(table).filter(r => filters.every(f => f(r)));
        if (order) rows = [...rows].sort((a, b) => String(a[order[0]] ?? '').localeCompare(String(b[order[0]] ?? '')) * (order[1] ? 1 : -1));
        if (limit) rows = rows.slice(0, limit);
        const result = single ? { data: rows[0] ?? null, error: rows[0] ? null : { message: 'Not found' } } : { data: rows, error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return builder;
  };
  const t = fixture.tables;
  const occ = id => t.task_occurrences.find(o => o.id === id);
  const now = () => new Date().toISOString();
  const rpcs = {
    get_my_access: () => ok([access]),
    get_my_teams: () => ok(memberOf ? [{ team_id: fixture.team.id, name: fixture.team.name, work_mode: fixture.team.work_mode, team_role: fixture.members.find(m => m.user_id === me).team_role, on_shift: true, can_manage: kind === 'lead' }] : []),
    get_followed_patients: () => ok(kind === 'family' ? [{ patient_id: fixture.ids.rosa, display_name: 'Rosa Example', team_id: fixture.team.id, team_name: fixture.team.name }] : []),
    claim_task: a => { Object.assign(occ(a.occurrence), { status: 'claimed', assigned_to: me }); return ok({ status: 200 }); },
    complete_task: a => { const o = occ(a.occurrence); if (o.status === 'done') return ok({ status: 409, by: 'Olivia Demo', at: o.completed_at }); Object.assign(o, { status: 'done', completed_at: a.device_time, completed_by: me, assigned_to: o.assigned_to ?? me, visit_note: a.note }); t.patients.find(p => p.id === o.patient_id).last_seen_at = a.device_time; return ok({ status: 200 }); },
    skip_task: a => { Object.assign(occ(a.occurrence), { status: 'skipped', skip_reason: a.reason }); return ok({ status: 200 }); },
    hand_off_task: a => { Object.assign(occ(a.occurrence), { status: 'due', assigned_to: null }); return ok({ status: 200 }); },
    assign_task: a => { Object.assign(occ(a.occurrence), { status: 'claimed', assigned_to: a.assignee }); return ok({ status: 200 }); },
    assign_patient_day: a => { const list = t.task_occurrences.filter(o => o.patient_id === a.patient && ['scheduled', 'due', 'claimed', 'overdue'].includes(o.status)); list.forEach(o => Object.assign(o, { assigned_to: a.assignee, status: o.status === 'overdue' ? 'overdue' : 'claimed' })); return ok(list.length); },
    add_note: a => { t.care_notes.unshift({ id: crypto.randomUUID(), team_id: fixture.team.id, patient_id: a.patient, task_id: a.task, author_id: me, author_name: access.full_name, body: a.body, pinned: a.pinned, created_at: now(), updated_at: now() }); return ok({ status: 200 }); },
    edit_note: a => { Object.assign(t.care_notes.find(n => n.id === a.note), { body: a.body, pinned: a.pinned, updated_at: now() }); return ok(null); },
    send_message: a => { t.messages.unshift({ id: crypto.randomUUID(), team_id: a.team, sender_id: me, sender_name: access.full_name, recipient_id: a.recipient, patient_id: a.patient, kind: a.kind, body: a.body, sent_at: now() }); return ok({ status: 200 }); },
    set_shift: a => { fixture.members.find(m => m.user_id === me).on_shift = a.on_shift; return ok(null); },
    update_location: () => ok(null),
    raise_alert: a => {
      const alert = { id: crypto.randomUUID(), team_id: fixture.team.id, patient_id: a.patient, raised_by: me, raised_by_name: access.full_name, kind: a.kind, details: a.details, status: 'assigned', suggested_responder: fixture.ids.olivia, responder_id: fixture.ids.olivia, responder_name: 'Olivia Demo', raised_at: now(), assigned_at: now(), ack_deadline: new Date(Date.now() + 120000).toISOString(), eta_approx: true };
      t.emergency_alerts.unshift(alert); return ok({ status: 200, alert_id: alert.id });
    },
    acknowledge_alert: a => { Object.assign(t.emergency_alerts.find(x => x.id === a.alert_id), { status: 'acknowledged', responder_id: me, responder_name: access.full_name, acknowledged_at: now(), eta_minutes: a.drive_minutes ?? 6, eta_approx: a.drive_minutes == null }); return ok(null); },
    arrive_alert: a => { Object.assign(t.emergency_alerts.find(x => x.id === a.alert_id), { status: 'on_scene', on_scene_at: now() }); return ok(null); },
    resolve_alert: a => { Object.assign(t.emergency_alerts.find(x => x.id === a.alert_id), { status: 'resolved', outcome: a.outcome, outcome_note: a.outcome_note, closed_at: now() }); return ok(null); },
    cancel_alert: a => { Object.assign(t.emergency_alerts.find(x => x.id === a.alert_id), { status: 'cancelled', cancel_reason: a.reason, closed_at: now() }); return ok(null); },
    assign_alert: a => { Object.assign(t.emergency_alerts.find(x => x.id === a.alert_id), { status: 'assigned', responder_id: a.responder, responder_name: fixture.members.find(m => m.user_id === a.responder)?.display_name, assigned_at: now() }); return ok(null); },
    mark_reminders_read: a => { t.reminders.filter(r => a.ids.includes(r.id)).forEach(r => { r.read_at = now(); }); return ok(null); },
    create_team: () => ok({ team_id: fixture.team.id, lead: 'added' }),
    invite_team_member: () => ok('invited'),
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
    rpc: (name, args) => (rpcs[name] ? rpcs[name](args ?? {}) : (name.startsWith('save_') || name.startsWith('update_') || name.startsWith('remove_') || name.startsWith('cancel_') || name === 'add_patient_follower') ? ok(fixture.ids.rosa) : fail(`Preview does not implement ${name}.`)),
    from,
    channel: () => { const channel = { on: () => channel, subscribe: () => channel }; return channel; },
    removeChannel: () => {},
    functions: { invoke: () => ok({ message: 'Preview only. No email was sent.' }) },
  };
}

function buildFixture() {
  const ids = {
    client: '00000000-0000-4000-8000-000000000001', admin: '00000000-0000-4000-8000-000000000002', olivia: '00000000-0000-4000-8000-000000000003',
    lead: '00000000-0000-4000-8000-000000000004', devon: '00000000-0000-4000-8000-000000000005',
    team: '10000000-0000-4000-8000-000000000001', rosa: '20000000-0000-4000-8000-000000000001', harold: '20000000-0000-4000-8000-000000000002', mei: '20000000-0000-4000-8000-000000000003',
  };
  const at = minutes => new Date(Date.now() + minutes * 60000).toISOString();
  const profiles = {
    family: { user_id: ids.client, full_name: 'Jordan Sample', city: 'Irvine', role: 'client', approval: null },
    admin: { user_id: ids.admin, full_name: 'Alex Reviewer', city: '', role: 'admin', approval: null },
    caregiver: { user_id: ids.olivia, full_name: 'Olivia Demo', city: 'Tustin', role: 'caregiver', approval: 'approved' },
    lead: { user_id: ids.lead, full_name: 'Lee Lead', city: 'Irvine', role: 'caregiver', approval: 'approved' },
    activate: { user_id: ids.olivia, full_name: 'Olivia Demo', city: 'Tustin', role: 'caregiver', approval: 'approved' },
  };
  const team = { id: ids.team, name: 'North Irvine Team', work_mode: 'led', default_check_in_min: 120, start_label: 'Irvine', start_lat: 33.6846, start_lng: -117.8265, created_at: at(-60 * 24 * 30) };
  const members = [
    { team_id: ids.team, user_id: ids.lead, team_role: 'lead', display_name: 'Lee Lead', on_shift: true, joined_at: at(-60 * 24 * 30) },
    { team_id: ids.team, user_id: ids.olivia, team_role: 'caregiver', display_name: 'Olivia Demo', on_shift: true, joined_at: at(-60 * 24 * 20) },
    { team_id: ids.team, user_id: ids.devon, team_role: 'caregiver', display_name: 'Devon Example', on_shift: false, joined_at: at(-60 * 24 * 10) },
  ];
  const patients = [
    { id: ids.rosa, team_id: ids.team, display_name: 'Rosa Example', address: '100 Sample Way, Irvine', phone: '(949) 555-0101', emergency_contact: 'Jordan Sample (fictional), (949) 555-0100', lat: 33.6695, lng: -117.8231, location_approx: false, check_in_interval_min: 180, general_notes: 'Fictional patient. Prefers visits announced with a knock; uses a walker.', last_seen_at: at(-50), created_at: at(-60 * 24 * 30) },
    { id: ids.harold, team_id: ids.team, display_name: 'Harold Sample', address: '22 Example Court, Tustin', phone: '(714) 555-0102', emergency_contact: 'Not recorded', lat: 33.7401, lng: -117.8236, location_approx: false, check_in_interval_min: 120, general_notes: 'Fictional patient. Hard of hearing; call before arriving.', last_seen_at: at(-150), created_at: at(-60 * 24 * 30) },
    { id: ids.mei, team_id: ids.team, display_name: 'Mei Example', address: '8 Demo Lane, Costa Mesa', phone: '', emergency_contact: 'Not recorded', lat: null, lng: null, location_approx: true, check_in_interval_min: 240, general_notes: '', last_seen_at: at(-90), created_at: at(-60 * 24 * 30) },
  ];
  const task = (id, patient, type, title, priority, windowStart, minutes, note = '') => ({ id, team_id: ids.team, patient_id: patient, type, title, priority, window_start: windowStart, window_minutes: minutes, repeat_days: [0, 1, 2, 3, 4, 5, 6], note, active: true });
  const tasks = [
    task('30000000-0000-4000-8000-000000000001', ids.rosa, 'medication', 'Morning pills', 'high', '08:00', 60, 'Fictional: with breakfast and a full glass of water.'),
    task('30000000-0000-4000-8000-000000000002', ids.rosa, 'meal', 'Lunch', 'normal', '12:00', 60),
    task('30000000-0000-4000-8000-000000000003', ids.rosa, 'medication', 'Evening pills', 'high', '18:00', 60),
    task('30000000-0000-4000-8000-000000000004', ids.harold, 'check_in', 'Blood pressure check', 'normal', '10:00', 45),
    task('30000000-0000-4000-8000-000000000005', ids.mei, 'personal_care', 'Help with bathing', 'low', '14:00', 90),
    task('30000000-0000-4000-8000-000000000006', ids.rosa, 'other', 'Evening walk', 'low', '19:00', 60),
  ];
  const o = (n, taskIndex, start, end, extra = {}) => ({ id: `40000000-0000-4000-8000-00000000000${n}`, task_id: tasks[taskIndex].id, team_id: ids.team, patient_id: tasks[taskIndex].patient_id, due_start: at(start), due_end: at(end), status: 'scheduled', assigned_to: null, ...extra });
  const occurrences = [
    o(1, 0, -240, -180, { status: 'done', assigned_to: ids.olivia, completed_by: ids.olivia, completed_at: at(-200), visit_note: 'Took pills with breakfast.' }),
    o(2, 1, -20, 40, { status: 'claimed', assigned_to: ids.olivia }),
    o(3, 2, 90, 150, { status: 'claimed', assigned_to: ids.olivia }),
    o(4, 3, -70, -25, { status: 'overdue', assigned_to: ids.olivia }),
    o(5, 4, 25, 115),
    o(6, 5, 300, 360, { status: 'claimed', assigned_to: ids.olivia }),
  ];
  const notes = [
    { id: '50000000-0000-4000-8000-000000000001', team_id: ids.team, patient_id: ids.rosa, task_id: null, author_id: ids.lead, author_name: 'Lee Lead', body: 'Fictional: the key safe code is with the lead. Never put it in chat.', pinned: true, created_at: at(-60 * 24 * 3), updated_at: at(-60 * 24 * 3) },
    { id: '50000000-0000-4000-8000-000000000002', team_id: ids.team, patient_id: ids.rosa, task_id: tasks[0].id, author_id: ids.olivia, author_name: 'Olivia Demo', body: 'Fictional: appetite good this morning.', pinned: false, created_at: at(-200), updated_at: at(-200) },
  ];
  const messages = [
    { id: '60000000-0000-4000-8000-000000000001', team_id: ids.team, sender_id: ids.lead, sender_name: 'Lee Lead', recipient_id: null, patient_id: ids.harold, kind: 'text', body: 'Harold’s daughter says he slept badly. Take it slow today.', sent_at: at(-120) },
    { id: '60000000-0000-4000-8000-000000000002', team_id: ids.team, sender_id: ids.olivia, sender_name: 'Olivia Demo', recipient_id: null, patient_id: ids.rosa, kind: 'on_my_way', body: 'On my way to Rosa, about 6 min (approx.).', sent_at: at(-30) },
  ];
  const alerts = [
    { id: '70000000-0000-4000-8000-000000000001', team_id: ids.team, patient_id: ids.rosa, raised_by: ids.client, raised_by_name: 'Jordan Sample', kind: 'fall', details: 'Fictional: slipped in the kitchen, awake and talking.', status: 'resolved', suggested_responder: ids.olivia, responder_id: ids.olivia, responder_name: 'Olivia Demo', eta_minutes: 7, eta_approx: true, outcome: 'no_injury', outcome_note: 'Helped up; no injury seen. Family informed.', raised_at: at(-60 * 26), assigned_at: at(-60 * 26 + 1), acknowledged_at: at(-60 * 26 + 2), on_scene_at: at(-60 * 26 + 9), closed_at: at(-60 * 26 + 25) },
  ];
  const reminders = [
    { id: 1, user_id: ids.olivia, team_id: ids.team, kind: 'overdue', patient_id: ids.harold, title: 'Overdue: Harold: Blood pressure check', created_at: at(-25), read_at: null },
    { id: 2, user_id: ids.olivia, team_id: ids.team, kind: 'due_soon', patient_id: ids.rosa, title: 'Rosa: Lunch', created_at: at(-30), read_at: null },
    { id: 3, user_id: ids.lead, team_id: ids.team, kind: 'overdue', patient_id: ids.harold, title: 'Overdue: Harold: Blood pressure check', created_at: at(-25), read_at: null },
  ];
  const applications = [
    { id: '3f6c2a1e-8b4d-4c7a-9e21-5d0b7a9c4e10', user_id: null, email: 'maria.sample@example.com', full_name: 'Maria Sample', city: 'Irvine', license_type: 'RN', license_number: 'RN-SAMPLE-0001', license_expires: '2028-06-30', experience_years: 7, hourly_rate: 62, travel_radius: 20, status: 'pending', review_note: '', created_at: '2026-11-06T17:00:00Z', bio: 'Fictional applicant for a design preview. Seven years of home health nursing experience.' },
    { id: 'c2b8e6f1-5d4a-4e3b-9a7c-0f1e2d3c4b5a', user_id: ids.olivia, email: 'olivia.demo@example.com', full_name: 'Olivia Demo', city: 'Tustin', license_type: 'RN', license_number: 'RN-SAMPLE-0003', license_expires: '2029-01-31', experience_years: 11, hourly_rate: 70, travel_radius: 25, status: 'approved', review_note: 'License checked with the issuing board (sample).', created_at: '2026-10-30T16:15:00Z', bio: 'Fictional applicant for a design preview. Eleven years of skilled nursing experience.' },
  ];
  return {
    ids, profiles, team, members,
    tables: {
      care_teams: [team], team_members: members, team_invites: [{ team_id: ids.team, email: 'new.caregiver@example.com', team_role: 'caregiver', created_at: at(-60) }],
      patients, care_tasks: tasks, task_occurrences: occurrences, care_notes: notes, messages, emergency_alerts: alerts, reminders,
      caregiver_locations: [{ user_id: ids.lead, lat: 33.6846, lng: -117.8265 }, { user_id: ids.olivia, lat: 33.69, lng: -117.83 }],
      patient_followers: [{ patient_id: ids.rosa, user_id: ids.client }], caregiver_applications: applications,
    },
  };
}
