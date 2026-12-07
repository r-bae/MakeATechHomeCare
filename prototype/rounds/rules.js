// Pure Care Rounds rules shared by the UI and the unit tests (U-09 to U-17).
// The database enforces the same rules in supabase/migrations/*_care_rounds.sql;
// these copies let the app order rounds and work offline without a round trip.

export const TZ = 'America/Los_Angeles';
export const AVERAGE_MPH = 25;
export const ACK_TIMEOUT_MS = 2 * 60 * 1000;
export const DUE_SOON_MS = 2 * 60 * 60 * 1000;
export const OPEN_STATUSES = ['scheduled', 'due', 'claimed', 'overdue'];
export const CLOSED_STATUSES = ['done', 'skipped', 'missed'];
export const PRIORITY_RANK = { high: 0, normal: 1, low: 2 };
export const TASK_TYPES = { medication: 'Medication', meal: 'Meal', personal_care: 'Personal care', check_in: 'Check-in', other: 'Other' };
export const ALERT_KINDS = { fall: 'Fall', breathing: 'Trouble breathing', pain: 'Severe pain', other: 'Other emergency' };
export const ALERT_OUTCOMES = { no_injury: 'No injury', minor_injury: 'Minor injury', sent_to_er: 'Sent to ER', false_alarm: 'False alarm', other: 'Other' };
export const WORK_MODES = {
  solo: { label: 'Solo', summary: 'One caregiver owns every task.' },
  shared: { label: 'Shared', summary: 'Anyone on shift claims open tasks.' },
  led: { label: 'Led', summary: 'A lead assigns patients and tasks.' },
};

// Figure 3.7.1: task occurrence states.
export const OCCURRENCE_TRANSITIONS = {
  scheduled: ['due', 'claimed'],
  due: ['claimed', 'done', 'overdue'],
  claimed: ['due', 'scheduled', 'done', 'skipped', 'overdue'],
  overdue: ['claimed', 'done', 'skipped', 'missed'],
  done: [], skipped: [], missed: [],
};
export const canTransition = (from, to) => OCCURRENCE_TRANSITIONS[from]?.includes(to) ?? false;

// Figure 3.7.2: emergency alert states.
export const ALERT_TRANSITIONS = {
  raised: ['assigned', 'cancelled', 'escalated'],
  assigned: ['assigned', 'acknowledged', 'escalated', 'cancelled'],
  escalated: ['acknowledged', 'resolved'],
  acknowledged: ['on_scene'],
  on_scene: ['resolved'],
  resolved: [], cancelled: [],
};
export const canAlertTransition = (from, to) => ALERT_TRANSITIONS[from]?.includes(to) ?? false;
export const OPEN_ALERT_STATUSES = ['raised', 'assigned', 'acknowledged', 'on_scene', 'escalated'];

// ---------------------------------------------------------------------------
// Pacific time without a date library (NFR-17).
// ---------------------------------------------------------------------------
const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
function pacificParts(ms) {
  const parts = Object.fromEntries(partsFormatter.formatToParts(new Date(ms)).map(p => [p.type, p.value]));
  return { year: +parts.year, month: +parts.month, day: +parts.day, hour: +parts.hour, minute: +parts.minute, second: +parts.second };
}
/** Minutes to add to UTC to get Pacific wall time (-480 standard, -420 daylight). */
export function pacificOffsetMinutes(ms) {
  const p = pacificParts(ms);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000) / 60000);
}
/** Converts a Pacific wall-clock date ('YYYY-MM-DD') and time ('HH:MM') to UTC milliseconds. */
export function pacificToUtc(date, time) {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y, m - 1, d, hh, mm);
  let utc = wall - pacificOffsetMinutes(wall) * 60000;
  const corrected = wall - pacificOffsetMinutes(utc) * 60000;
  if (corrected !== utc) utc = corrected;
  return utc;
}
export function pacificDate(ms) {
  const p = pacificParts(ms);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
export const weekday = date => { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const timeFormatter = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit' });
const dayFormatter = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', month: 'short', day: 'numeric' });
export const formatTime = value => timeFormatter.format(new Date(value));
export const formatDay = value => dayFormatter.format(new Date(value));
export const minutesBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 60000);

/**
 * U-11: the occurrences a recurring task produces, in Pacific wall time.
 * Used for the 7-day preview while editing; the server generates the real ones.
 */
export function previewOccurrences(task, fromDate, days = 7) {
  const result = [];
  const time = String(task.window_start).slice(0, 5);
  for (let i = 0; i < days; i += 1) {
    const date = addDays(fromDate, i);
    if (!task.repeat_days.map(Number).includes(weekday(date))) continue;
    const start = pacificToUtc(date, time);
    result.push({ date, due_start: new Date(start).toISOString(), due_end: new Date(start + task.window_minutes * 60000).toISOString() });
  }
  return result;
}

export function validateTask(input) {
  const errors = [];
  const title = String(input.title ?? '').trim();
  if (title.length < 1 || title.length > 120) errors.push('Give the task a short name.');
  if (!TASK_TYPES[input.type]) errors.push('Choose a task type.');
  const minutes = Number(input.window_minutes);
  if (!Number.isInteger(minutes) || minutes < 15 || minutes > 240) errors.push('A time window must be between 15 minutes and 4 hours.');
  if (!/^\d{2}:\d{2}$/.test(String(input.window_start ?? '').slice(0, 5))) errors.push('Choose a start time.');
  const days = (input.repeat_days ?? []).map(Number).filter(d => d >= 0 && d <= 6);
  if (!days.length) errors.push('Choose at least one day.');
  const priority = input.priority || (input.type === 'medication' ? 'high' : 'normal');
  if (!(priority in PRIORITY_RANK)) errors.push('Choose a priority.');
  return { errors, value: { ...input, title, window_minutes: minutes, repeat_days: [...new Set(days)].sort(), priority } };
}

// ---------------------------------------------------------------------------
// Distance (UC-34). Straight-line at an average 25 mph, always labelled approx.
// ---------------------------------------------------------------------------
export const CITY_CENTROIDS = {
  Irvine: { lat: 33.6846, lng: -117.8265 },
  'Costa Mesa': { lat: 33.6411, lng: -117.9187 },
  'Newport Beach': { lat: 33.6189, lng: -117.9298 },
  'Santa Ana': { lat: 33.7455, lng: -117.8677 },
  Tustin: { lat: 33.7458, lng: -117.8262 },
};
export function haversineMiles(a, b) {
  const rad = x => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(h));
}
export function straightLineMinutes(a, b) {
  if (!validPoint(a) || !validPoint(b)) return null;
  return Math.ceil((haversineMiles(a, b) / AVERAGE_MPH) * 60);
}
export const validPoint = p => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
/** The best known point for a patient: saved coordinates, else the city centre (approximate). */
export function patientPoint(patient) {
  if (patient && Number.isFinite(patient.lat) && Number.isFinite(patient.lng)) {
    return { lat: patient.lat, lng: patient.lng, approx: !!patient.location_approx };
  }
  const city = Object.keys(CITY_CENTROIDS).find(name => String(patient?.address ?? '').toLowerCase().includes(name.toLowerCase()));
  return city ? { ...CITY_CENTROIDS[city], approx: true } : null;
}
export function mapsLink(patient) {
  const point = patientPoint(patient);
  const query = patient?.address?.trim() || (point ? `${point.lat},${point.lng}` : '');
  return query ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(query)}` : null;
}

// ---------------------------------------------------------------------------
// Status as of "now" (the server sweep runs once a minute; the app does not wait).
// ---------------------------------------------------------------------------
export function effectiveStatus(occ, now) {
  const t = +new Date(now);
  if (CLOSED_STATUSES.includes(occ.status)) return occ.status;
  if (t >= +new Date(occ.due_end)) return 'overdue';
  if (occ.status === 'scheduled' && t >= +new Date(occ.due_start)) return 'due';
  return occ.status;
}
export function occurrenceOverlaps(occ, start, end) {
  return Date.parse(occ.due_start) < Date.parse(end) && Date.parse(occ.due_end) > Date.parse(start);
}
/** U-10: completed tasks and being on scene reset the clock; skips do not. */
export function checkInState(patient, now) {
  const base = patient.last_seen_at || patient.created_at;
  if (!base) return { dueAt: null, overdue: false, minutesOver: 0 };
  const dueAt = +new Date(base) + (patient.check_in_interval_min ?? 120) * 60000;
  const over = Math.floor((+new Date(now) - dueAt) / 60000);
  return { dueAt: new Date(dueAt).toISOString(), overdue: over >= 0, minutesOver: Math.max(0, over) };
}
export function lastSeenAfter(patient, event) {
  if (event.type === 'skip') return patient.last_seen_at;
  const at = event.at;
  return !patient.last_seen_at || new Date(at) > new Date(patient.last_seen_at) ? at : patient.last_seen_at;
}

// ---------------------------------------------------------------------------
// Work-mode rules (UC-30, UC-37, U-17)
// ---------------------------------------------------------------------------
export const canAddMember = (mode, currentCount) => mode !== 'solo' || currentCount < 1;
export const canHandOff = mode => mode !== 'solo';
export const managesTeam = (team, isAdmin = false) => isAdmin || team?.team_role === 'lead' || team?.work_mode === 'solo';
/** Mirrors private.may_take(): Led caregivers claim only work opening within 30 minutes. */
export function canClaim({ mode, isManager, occ, now }) {
  if (CLOSED_STATUSES.includes(occ.status)) return false;
  if (mode !== 'led' || isManager) return true;
  return +new Date(occ.due_start) <= +new Date(now) + 30 * 60000;
}
/** Which open occurrences belong on this person's rounds. */
export function visibleToMe({ occ, me, mode, isManager, now }) {
  if (!OPEN_STATUSES.includes(occ.status)) return false;
  if (occ.assigned_to === me) return true;
  if (occ.assigned_to) return false;
  return mode === 'solo' || mode === 'shared' || canClaim({ mode, isManager, occ, now });
}

// ---------------------------------------------------------------------------
// U-09: rounds ordering (PriorityPolicy).
//   1 overdue tasks, most overdue first
//   2 overdue check-ins
//   3 windows open now: High, Normal, Low, then earliest end
//   4 due within two hours, earliest first
// One stop per patient; ties go to the shorter drive; each stop states why.
// ---------------------------------------------------------------------------
export function classify(occ, task, now) {
  const t = +new Date(now), start = +new Date(occ.due_start), end = +new Date(occ.due_end);
  const status = effectiveStatus(occ, now);
  const title = task?.title ?? 'Task';
  if (status === 'overdue') {
    const late = Math.max(1, Math.round((t - end) / 60000));
    return { tier: 1, key: -late, reason: `Overdue by ${late} min: ${title}` };
  }
  if (t >= start) {
    const rank = PRIORITY_RANK[task?.priority] ?? 1;
    const label = ['High priority', 'Window open', 'Low priority'][rank];
    return { tier: 3, key: rank * 1e13 + end, reason: `${label}: ${title}, ends ${formatTime(end)}` };
  }
  if (start - t <= DUE_SOON_MS) return { tier: 4, key: start, reason: `Due at ${formatTime(start)}: ${title}` };
  return { tier: 5, key: start, reason: `Later at ${formatTime(start)}: ${title}` };
}

export function buildRounds({ patients, tasks, occurrences, me, mode, isManager = false, now, origin = null }) {
  const taskById = new Map(tasks.map(t => [t.id, t]));
  const stops = new Map();
  const stopFor = patient => {
    if (!stops.has(patient.id)) {
      const point = patientPoint(patient);
      stops.set(patient.id, { patient, items: [], tier: 9, key: Infinity, reason: '', driveMinutes: straightLineMinutes(origin, point), approx: true });
    }
    return stops.get(patient.id);
  };
  const patientById = new Map(patients.map(p => [p.id, p]));
  for (const occ of occurrences) {
    const patient = patientById.get(occ.patient_id);
    if (!patient || !visibleToMe({ occ, me, mode, isManager, now })) continue;
    const view = { ...occ, status: effectiveStatus(occ, now), task: taskById.get(occ.task_id), ...classify(occ, taskById.get(occ.task_id), now) };
    const stop = stopFor(patient);
    stop.items.push(view);
    if (view.tier < stop.tier || (view.tier === stop.tier && view.key < stop.key)) Object.assign(stop, { tier: view.tier, key: view.key, reason: view.reason });
  }
  for (const patient of patients) {
    const check = checkInState(patient, now);
    if (!check.overdue) continue;
    const stop = stopFor(patient);
    const key = +new Date(check.dueAt);
    if (stop.tier > 2 || (stop.tier === 2 && key < stop.key)) Object.assign(stop, { tier: 2, key, reason: `Check-in overdue by ${check.minutesOver} min` });
  }
  const ordered = [...stops.values()].sort((a, b) =>
    a.tier - b.tier || a.key - b.key || (a.driveMinutes ?? Infinity) - (b.driveMinutes ?? Infinity) || a.patient.display_name.localeCompare(b.patient.display_name));
  for (const stop of ordered) stop.items.sort((a, b) => a.tier - b.tier || a.key - b.key);
  return { now: ordered.filter(s => s.tier <= 4), later: ordered.filter(s => s.tier > 4) };
}

// ---------------------------------------------------------------------------
// U-14 / U-16: emergency dispatch.
// ---------------------------------------------------------------------------
/** On shift, not already responding to another open alert, nearest first, then least work. */
export function chooseResponder({ members, locations = [], patient, alerts = [], tried = [], workload = {}, alertId = null }) {
  const target = patientPoint(patient);
  const busy = new Set(alerts.filter(a => a.id !== alertId && ['assigned', 'acknowledged', 'on_scene'].includes(a.status)).map(a => a.responder_id));
  const where = new Map(locations.map(l => [l.user_id, l]));
  return members
    .filter(m => m.on_shift && !tried.includes(m.user_id) && !busy.has(m.user_id))
    .map(m => ({ member: m, minutes: straightLineMinutes(where.get(m.user_id), target) }))
    .sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity) || (workload[a.member.user_id] ?? 0) - (workload[b.member.user_id] ?? 0)
      || String(a.member.joined_at ?? '').localeCompare(String(b.member.joined_at ?? '')))
    .map(x => ({ ...x.member, driveMinutes: x.minutes }))[0] ?? null;
}
/** What the minute sweep does next with an alert. */
export function nextAlertStep(alert, candidate, now) {
  const t = +new Date(now);
  if (alert.status === 'raised' && alert.lead_deadline && t >= +new Date(alert.lead_deadline)) return candidate ? { action: 'assign', to: candidate } : { action: 'escalate' };
  if (alert.status === 'assigned' && alert.ack_deadline && t >= +new Date(alert.ack_deadline)) return candidate ? { action: 'assign', to: candidate } : { action: 'escalate' };
  return { action: 'wait' };
}
/** The raiser is told help is coming only once someone accepted. */
export function raiserMessage(alert) {
  if (alert.status === 'escalated') return { tone: 'danger', text: 'No caregiver has accepted yet. Call 911 now.' };
  if (['acknowledged', 'on_scene'].includes(alert.status)) {
    const eta = alert.eta_minutes != null ? ` About ${alert.eta_minutes} min${alert.eta_approx ? ' (approx.)' : ''}.` : '';
    return { tone: 'ok', text: alert.status === 'on_scene' ? `${alert.responder_name} is with the patient.` : `Help is on the way: ${alert.responder_name}.${eta}` };
  }
  if (alert.status === 'resolved') return { tone: 'ok', text: 'Resolved.' };
  if (alert.status === 'cancelled') return { tone: 'muted', text: 'Cancelled.' };
  return { tone: 'warn', text: 'Finding the nearest caregiver. If anyone is in danger, call 911.' };
}

// ---------------------------------------------------------------------------
// U-12 / U-15: offline queue. Each operation carries a client id so a replay
// is applied once; the server keeps the first completion and returns 409 after.
// ---------------------------------------------------------------------------
export function acceptDeviceTime(device, server) {
  const d = +new Date(device), s = +new Date(server);
  if (!Number.isFinite(d) || d > s + 2 * 60000 || d < s - 12 * 3600000) return new Date(s).toISOString();
  return new Date(Math.min(d, s)).toISOString();
}
export function enqueue(queue, op) {
  return queue.some(q => q.client_op_id === op.client_op_id) ? queue : [...queue, op];
}
/** Optimistically applies queued operations to cached rows so the UI reflects offline work. */
export function applyPending(snapshot, queue, me) {
  const occurrences = snapshot.occurrences.map(o => ({ ...o }));
  const patients = snapshot.patients.map(p => ({ ...p }));
  const notes = [...(snapshot.notes ?? [])];
  const messages = [...(snapshot.messages ?? [])];
  const byId = new Map(occurrences.map(o => [o.id, o]));
  for (const op of queue) {
    const occ = byId.get(op.args.occurrence);
    if (op.kind === 'complete' && occ && !CLOSED_STATUSES.includes(occ.status)) {
      Object.assign(occ, { status: 'done', completed_at: op.args.device_time, completed_by: me, assigned_to: occ.assigned_to ?? me, pending: true });
      const patient = patients.find(p => p.id === occ.patient_id);
      if (patient) patient.last_seen_at = lastSeenAfter(patient, { type: 'complete', at: op.args.device_time });
    } else if (op.kind === 'skip' && occ && !CLOSED_STATUSES.includes(occ.status)) {
      Object.assign(occ, { status: 'skipped', skip_reason: op.args.reason, pending: true });
    } else if (op.kind === 'claim' && occ && !occ.assigned_to) {
      Object.assign(occ, { status: 'claimed', assigned_to: me, pending: true });
    } else if (op.kind === 'handoff' && occ && occ.assigned_to === me) {
      Object.assign(occ, { status: 'due', assigned_to: null, pending: true });
    } else if (op.kind === 'note' && patients.some(patient => patient.id === op.args.patient)) {
      notes.unshift({ id: op.client_op_id, patient_id: op.args.patient, task_id: op.args.task, body: op.args.body, pinned: op.args.pinned, author_id: me, author_name: 'You', created_at: op.created_at, pending: true });
    } else if (op.kind === 'message' && op.args.team === snapshot.team?.id) {
      messages.push({ id: op.client_op_id, team_id: op.args.team, sender_id: me, sender_name: 'You', recipient_id: op.args.recipient, patient_id: op.args.patient, kind: op.args.kind, body: op.args.body, sent_at: op.created_at, pending: true });
    }
  }
  return { ...snapshot, occurrences, patients, notes, messages };
}

/** Reminder text: patient first name and task only, never notes or addresses. */
export const firstName = name => String(name ?? '').trim().split(/\s+/)[0] || 'Patient';
export const reminderTitle = (patientName, taskTitle) => `${firstName(patientName)}: ${taskTitle}`;
export const isUuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ''));
