import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRounds, checkInState, lastSeenAfter, previewOccurrences, pacificToUtc, canTransition, canAlertTransition,
  chooseResponder, nextAlertStep, raiserMessage, acceptDeviceTime, enqueue, applyPending, canClaim, canAddMember,
  canHandOff, managesTeam, straightLineMinutes, patientPoint, validateTask, effectiveStatus, reminderTitle,
  occurrenceOverlaps,
} from '../prototype/rounds/rules.js';
import { createStore, createSync } from '../prototype/rounds/store.js';

const now = '2026-12-07T20:00:00.000Z'; // 12:00 PM Pacific
const at = minutes => new Date(Date.parse(now) + minutes * 60000).toISOString();
const patient = (id, name, extra = {}) => ({ id, display_name: name, address: '', lat: 33.68, lng: -117.82, check_in_interval_min: 120, last_seen_at: at(-10), ...extra });
const task = (id, priority = 'normal', title = id) => ({ id, priority, title });
const occ = (id, patient_id, task_id, start, end, extra = {}) => ({ id, patient_id, task_id, due_start: at(start), due_end: at(end), status: 'scheduled', assigned_to: null, ...extra });

test('a visit that starts before midnight remains in the next day until its window ends', () => {
  const start = '2026-12-07T08:00:00.000Z';
  const end = '2026-12-08T08:00:00.000Z';
  const overnight = { due_start: '2026-12-07T07:30:00+00:00', due_end: '2026-12-07T09:30:00+00:00' };
  assert.equal(occurrenceOverlaps(overnight, start, end), true);
  assert.equal(occurrenceOverlaps({ ...overnight, due_end: '2026-12-07T08:00:00+00:00' }, start, end), false);
  assert.equal(occurrenceOverlaps({ due_start: '2026-12-08T08:00:00+00:00', due_end: '2026-12-08T09:00:00+00:00' }, start, end), false);
});

test('U-09 rounds put overdue tasks first, most overdue first', () => {
  const patients = [patient('a', 'Ana A'), patient('b', 'Ben B'), patient('c', 'Cy C')];
  const tasks = [task('t1'), task('t2'), task('t3', 'high')];
  const occurrences = [
    occ('1', 'a', 't1', -60, -10, { status: 'overdue' }),
    occ('2', 'b', 't2', -90, -40, { status: 'overdue' }),
    occ('3', 'c', 't3', -5, 30, { status: 'due' }),
  ];
  const { now: stops } = buildRounds({ patients, tasks, occurrences, me: 'me', mode: 'shared', now });
  assert.deepEqual(stops.map(s => s.patient.id), ['b', 'a', 'c']);
  assert.match(stops[0].reason, /Overdue by 40 min/);
});

test('U-09 open windows sort High, Normal, Low, then earliest end; due-soon follows', () => {
  const patients = [patient('a', 'Ana'), patient('b', 'Ben'), patient('c', 'Cy'), patient('d', 'Di')];
  const tasks = [task('low', 'low'), task('norm', 'normal'), task('high', 'high'), task('soon', 'high')];
  const occurrences = [
    occ('1', 'a', 'low', -5, 10), occ('2', 'b', 'norm', -5, 60), occ('3', 'c', 'high', -5, 90), occ('4', 'd', 'soon', 30, 60),
  ];
  const { now: stops } = buildRounds({ patients, tasks, occurrences, me: 'me', mode: 'shared', now });
  assert.deepEqual(stops.map(s => s.patient.id), ['c', 'b', 'a', 'd']);
  assert.match(stops[3].reason, /^Due at/);
});

test('U-09 one stop per patient, check-in overdue is tier 2, ties go to the shorter drive', () => {
  const patients = [
    patient('far', 'Far Away', { lat: 33.75, lng: -117.87, last_seen_at: at(-200) }),
    patient('near', 'Near By', { lat: 33.681, lng: -117.821, last_seen_at: at(-200) }),
    patient('multi', 'Multi Task'),
  ];
  const occurrences = [occ('1', 'multi', 't', -5, 30), occ('2', 'multi', 't', 20, 50)];
  const result = buildRounds({ patients, tasks: [task('t')], occurrences, me: 'me', mode: 'shared', now, origin: { lat: 33.68, lng: -117.82 } });
  assert.deepEqual(result.now.map(s => s.patient.id), ['near', 'far', 'multi']);
  assert.equal(result.now[2].items.length, 2);
  assert.match(result.now[0].reason, /Check-in overdue by 80 min/);
});

test('U-09 Led caregivers see their own work and unassigned work opening within 30 minutes', () => {
  const patients = [patient('a', 'Ana')];
  const occurrences = [
    occ('mine', 'a', 't', 200, 230, { status: 'claimed', assigned_to: 'me' }),
    occ('other', 'a', 't', -5, 30, { status: 'claimed', assigned_to: 'someone' }),
    occ('soon', 'a', 't', 20, 50), occ('later', 'a', 't', 300, 330),
  ];
  const { now: stops, later } = buildRounds({ patients, tasks: [task('t')], occurrences, me: 'me', mode: 'led', now });
  assert.deepEqual([...stops, ...later].flatMap(s => s.items.map(i => i.id)).sort(), ['mine', 'soon']);
});

test('U-10 completion and on-scene reset the check-in clock; skip does not', () => {
  const p = patient('a', 'Ana', { last_seen_at: at(-150) });
  assert.equal(checkInState(p, now).overdue, true);
  assert.equal(checkInState(p, now).minutesOver, 30);
  assert.equal(lastSeenAfter(p, { type: 'skip', at: now }), p.last_seen_at);
  assert.equal(lastSeenAfter(p, { type: 'complete', at: now }), now);
  assert.equal(lastSeenAfter(p, { type: 'on_scene', at: now }), now);
  assert.equal(checkInState({ ...p, last_seen_at: now }, now).overdue, false);
});

test('U-11 recurring tasks keep Pacific wall time across both DST changes', () => {
  const t = { window_start: '08:00', window_minutes: 60, repeat_days: [0, 1, 2, 3, 4, 5, 6] };
  assert.deepEqual(previewOccurrences(t, '2026-03-07', 3).map(o => o.due_start),
    ['2026-03-07T16:00:00.000Z', '2026-03-08T15:00:00.000Z', '2026-03-09T15:00:00.000Z']);
  assert.deepEqual(previewOccurrences(t, '2026-10-31', 2).map(o => o.due_start),
    ['2026-10-31T15:00:00.000Z', '2026-11-01T16:00:00.000Z']);
  assert.equal(new Date(pacificToUtc('2026-11-01', '01:30')).toISOString(), '2026-11-01T08:30:00.000Z');
  assert.equal(previewOccurrences({ ...t, repeat_days: [1, 3] }, '2026-12-06', 7).length, 2);
});

test('U-11 task validation enforces 15–240 minute windows and High for medication', () => {
  assert.ok(validateTask({ title: 'Pills', type: 'medication', window_start: '08:00', window_minutes: 10, repeat_days: [1] }).errors.length);
  const ok = validateTask({ title: 'Pills', type: 'medication', window_start: '08:00', window_minutes: '30', repeat_days: ['1', '1'] });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value.priority, 'high');
  assert.deepEqual(ok.value.repeat_days, [1]);
});

test('U-13 occurrence and alert transitions follow Figures 3.7.1 and 3.7.2', () => {
  assert.ok(canTransition('due', 'done'));
  assert.ok(canTransition('claimed', 'scheduled'));
  assert.ok(canTransition('overdue', 'missed'));
  assert.ok(!canTransition('scheduled', 'done'));
  assert.ok(!canTransition('done', 'claimed'));
  assert.ok(!canTransition('due', 'skipped'));
  assert.ok(canAlertTransition('escalated', 'acknowledged'));
  assert.ok(!canAlertTransition('acknowledged', 'cancelled'));
  assert.ok(!canAlertTransition('resolved', 'on_scene'));
  assert.equal(effectiveStatus(occ('x', 'a', 't', -60, -1, { status: 'claimed' }), now), 'overdue');
});

test('U-14 responder: on shift, not busy, nearest, then least work', () => {
  const members = [
    { user_id: 'lead', on_shift: true }, { user_id: 'near', on_shift: true }, { user_id: 'far', on_shift: true },
    { user_id: 'off', on_shift: false }, { user_id: 'busy', on_shift: true },
  ];
  const locations = [
    { user_id: 'near', lat: 33.681, lng: -117.821 }, { user_id: 'far', lat: 33.75, lng: -117.9 },
    { user_id: 'off', lat: 33.68, lng: -117.82 }, { user_id: 'busy', lat: 33.68, lng: -117.82 },
  ];
  const alerts = [{ id: 'x', status: 'acknowledged', responder_id: 'busy' }];
  const p = patient('a', 'Ana');
  assert.equal(chooseResponder({ members, locations, patient: p, alerts }).user_id, 'near');
  assert.equal(chooseResponder({ members, locations, patient: p, alerts, tried: ['near'] }).user_id, 'far');
  assert.equal(chooseResponder({ members, locations, patient: p, alerts, tried: ['near', 'far'] }).user_id, 'lead');
  assert.equal(chooseResponder({ members, locations, patient: p, alerts, tried: ['near', 'far', 'lead'] }), null);
  const tie = [{ user_id: 'x', on_shift: true }, { user_id: 'y', on_shift: true }];
  assert.equal(chooseResponder({ members: tie, patient: p, workload: { x: 3, y: 1 } }).user_id, 'y');
});

test('U-16 two-minute acknowledgement timeout, then next caregiver or escalation', () => {
  const assigned = { status: 'assigned', ack_deadline: at(2) };
  assert.equal(nextAlertStep(assigned, { user_id: 'n' }, at(1)).action, 'wait');
  assert.deepEqual(nextAlertStep(assigned, { user_id: 'n' }, at(2)), { action: 'assign', to: { user_id: 'n' } });
  assert.equal(nextAlertStep(assigned, null, at(3)).action, 'escalate');
  assert.equal(nextAlertStep({ status: 'raised', lead_deadline: at(2) }, { user_id: 'n' }, at(2)).action, 'assign');
  assert.match(raiserMessage({ status: 'assigned' }).text, /call 911/i);
  assert.doesNotMatch(raiserMessage({ status: 'assigned' }).text, /on the way/);
  assert.match(raiserMessage({ status: 'acknowledged', responder_name: 'Cara', eta_minutes: 6, eta_approx: true }).text, /on the way.*approx/);
  assert.match(raiserMessage({ status: 'escalated' }).text, /Call 911/);
});

test('U-12 / U-15 offline queue applies each operation once and shows it immediately', () => {
  const op = { client_op_id: 'op-1', kind: 'complete', created_at: at(-1), args: { occurrence: '1', device_time: at(-1) } };
  let queue = enqueue([], op);
  queue = enqueue(queue, { ...op });
  assert.equal(queue.length, 1);
  const snapshot = { occurrences: [occ('1', 'a', 't', -5, 30, { status: 'due' })], patients: [patient('a', 'Ana', { last_seen_at: at(-100) })] };
  const view = applyPending(snapshot, queue, 'me');
  assert.equal(view.occurrences[0].status, 'done');
  assert.equal(view.patients[0].last_seen_at, at(-1));
  assert.equal(snapshot.occurrences[0].status, 'due', 'cache is not mutated');
  const skipped = applyPending(snapshot, [{ client_op_id: 's', kind: 'skip', args: { occurrence: '1', reason: 'Asleep' } }], 'me');
  assert.equal(skipped.patients[0].last_seen_at, at(-100), 'skip keeps the clock');
});

test('U-15 device time is trusted only if not in the future and within 12 hours', () => {
  assert.equal(acceptDeviceTime(at(-30), now), at(-30));
  assert.equal(acceptDeviceTime(at(60), now), now);
  assert.equal(acceptDeviceTime(at(-13 * 60), now), now);
  assert.equal(acceptDeviceTime('not a date', now), now);
});

test('a failed browser storage write rejects a queued change', () => {
  const storage = {
    getItem: () => null,
    setItem() { throw new DOMException('Storage quota exceeded', 'QuotaExceededError'); },
  };
  const sync = createSync({ store: createStore(storage), userId: 'me' });
  assert.throws(() => sync.add('complete', { occurrence: '1' }), /could not save.*device/i);
  assert.deepEqual(sync.pending(), []);
});

test('pending notes and chat only appear in their own team workspace', () => {
  const snapshot = { team: { id: 'a' }, occurrences: [], patients: [patient('a-patient', 'Ana')] };
  const queue = [
    { client_op_id: 'a-msg', kind: 'message', args: { team: 'a', body: 'Own team' } },
    { client_op_id: 'b-msg', kind: 'message', args: { team: 'b', body: 'Other team' } },
    { client_op_id: 'a-note', kind: 'note', args: { patient: 'a-patient', body: 'Own patient' } },
    { client_op_id: 'b-note', kind: 'note', args: { patient: 'b-patient', body: 'Other patient' } },
  ];
  const view = applyPending(snapshot, queue, 'me');
  assert.deepEqual(view.messages.map(message => message.id), ['a-msg']);
  assert.deepEqual(view.notes.map(note => note.id), ['a-note']);
});

test('U-17 work modes: Solo has one caregiver and no hand-off; Led restricts claiming', () => {
  assert.equal(canAddMember('solo', 0), true);
  assert.equal(canAddMember('solo', 1), false);
  assert.equal(canAddMember('shared', 5), true);
  assert.equal(canHandOff('solo'), false);
  assert.equal(managesTeam({ work_mode: 'solo', team_role: 'caregiver' }), true);
  assert.equal(managesTeam({ work_mode: 'led', team_role: 'caregiver' }), false);
  const later = occ('1', 'a', 't', 120, 150);
  assert.equal(canClaim({ mode: 'led', isManager: false, occ: later, now }), false);
  assert.equal(canClaim({ mode: 'led', isManager: true, occ: later, now }), true);
  assert.equal(canClaim({ mode: 'shared', isManager: false, occ: later, now }), true);
});

test('UC-34 straight-line estimate at 25 mph and city-centre fallback', () => {
  assert.equal(straightLineMinutes({ lat: 33.6846, lng: -117.8265 }, { lat: 33.7458, lng: -117.8262 }), 11);
  assert.equal(straightLineMinutes(null, { lat: 1, lng: 1 }), null);
  assert.deepEqual(patientPoint({ address: '12 Elm St, Tustin CA' }), { lat: 33.7458, lng: -117.8262, approx: true });
  assert.equal(patientPoint({ address: 'Somewhere else' }), null);
});

test('UC-36 reminder text carries first name and task only', () => {
  assert.equal(reminderTitle('Rosa Example', 'Evening pills'), 'Rosa: Evening pills');
});
