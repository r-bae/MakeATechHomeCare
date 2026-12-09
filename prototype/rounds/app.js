// Care Rounds workspace (UC-30 to UC-39). Every write goes through a
// security-definer RPC; reads are limited by team-scoped row-level security.
import * as R from './rules.js';
import { createStore, createSync, isNetworkFailure } from './store.js';

const mapboxToken = import.meta.env.VITE_MAPBOX_TOKEN;
const esc = (value = '') => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const attr = esc;
// A name like "note#abc" gives the control name "note" and the unique id "r-note-abc".
const ids = name => { const [base, suffix] = name.split('#'); return { base, id: `r-${base}${suffix ? `-${suffix}` : ''}` }; };
const input = (name, label, type = 'text', value = '', extra = '') => { const { base, id } = ids(name);
  return `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${base}" type="${type}" value="${attr(value ?? '')}" ${extra}></div>`; };
const area = (name, label, value = '', extra = '') => { const { base, id } = ids(name);
  return `<div class="field"><label for="${id}">${label}</label><textarea id="${id}" name="${base}" ${extra}>${esc(value ?? '')}</textarea></div>`; };
const select = (name, label, options, value, extra = '') => { const { base, id } = ids(name);
  return `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${base}" ${extra}>${options.map(([v, l]) => `<option value="${attr(v)}"${String(v) === String(value ?? '') ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>`; };
const hidden = (name, value) => `<input type="hidden" name="${name}" value="${attr(value ?? '')}">`;
const button = (label, cls = '') => `<button class="btn ${cls}" type="submit">${label}</button>`;
const pill = (status, label = status.replace('_', ' ')) => `<span class="status ${{ done: 'green', resolved: 'green', overdue: 'red', escalated: 'red', missed: 'red', due: 'amber', raised: 'amber', assigned: 'amber', claimed: 'blue', acknowledged: 'blue', on_scene: 'blue' }[status] ?? ''}">${esc(label)}</span>`;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ROUTES = /^(rounds(\/|$)|admin\/teams?(\/|$)|client(\/|$))/;

export function createRoundsApp({ client, getSession, getAccess, onUpdate, profileForm }) {
  const store = createStore();
  let userId = null, sync = null, teams = null, teamId = null, snap = null, stale = false, loadedAt = 0;
  let online = navigator.onLine, flash = '', flashError = '', conflicts = [];
  let myPoint = null, geoWatch = null, lastSent = 0, channel = null, refreshTimer = null;
  let familyVisit = null, familyVisitId = 0, familyChannelId = 0, adminData = null;
  const familyPanelHtml = new WeakMap();
  const driveCache = new Map();
  const uid = () => getSession()?.user?.id ?? null;
  const go = route => { location.hash = route; };
  const quietRender = () => {
    const active = document.activeElement;
    if (active?.matches?.('input,textarea,select') && active.closest('#app')) return;
    onUpdate({ quiet: true });
  };

  // -------------------------------------------------------------------------
  // Session, data and sync
  // -------------------------------------------------------------------------
  function ensureUser() {
    const id = uid();
    if (id === userId) return;
    teardown();
    userId = id;
    sync = id ? createSync({ client, store, userId: id, onSettled: settled }) : null;
    teams = null; snap = null; adminData = null;
    teamId = id ? store.preference(id, 'team') : null;
  }
  function teardown() {
    if (channel) { client.removeChannel?.(channel.ch); channel = null; }
    stopFamilyUpdates();
    stopGeo();
  }
  function settled(result) {
    for (const c of result.conflicts) {
      const when = c.at ? R.formatTime(c.at) : '';
      conflicts.push(`Already ${c.status === 'done' ? 'completed' : c.status ?? 'taken'} by ${c.by ?? 'a teammate'}${when ? ` at ${when}` : ''}. Your offline change was not applied.`);
    }
    for (const f of result.failures) flashError = `A saved change could not be applied: ${f.message}`;
  }
  const todayRange = () => {
    const today = R.pacificDate(Date.now());
    return { today, start: new Date(R.pacificToUtc(today, '00:00')).toISOString(), endToday: new Date(R.pacificToUtc(R.addDays(today, 1), '00:00')).toISOString(), end: new Date(R.pacificToUtc(R.addDays(today, 2), '00:00')).toISOString() };
  };
  async function fetchSnapshot(id) {
    const range = todayRange();
    const q = (table, build) => build(client.from(table).select('*')).then(({ data, error }) => { if (error) throw error; return data ?? []; });
    const manager = teams.find(t => t.team_id === id)?.can_manage;
    const [team, members, invites, patients, tasks, occurrences, notes, alerts, messages, reminders, locations, followers] = await Promise.all([
      q('care_teams', b => b.eq('id', id)),
      q('team_members', b => b.eq('team_id', id).order('display_name')),
      manager ? q('team_invites', b => b.eq('team_id', id).order('created_at')) : [],
      q('patients', b => b.eq('team_id', id).order('display_name')),
      q('care_tasks', b => b.eq('team_id', id).order('window_start')),
      q('task_occurrences', b => b.eq('team_id', id).gt('due_end', range.start).lt('due_start', range.end).order('due_start')),
      q('care_notes', b => b.eq('team_id', id).order('created_at', { ascending: false }).limit(300)),
      q('emergency_alerts', b => b.eq('team_id', id).order('raised_at', { ascending: false }).limit(50)),
      q('messages', b => b.eq('team_id', id).order('sent_at', { ascending: false }).limit(200)),
      q('reminders', b => b.order('created_at', { ascending: false }).limit(50)),
      q('caregiver_locations', b => b),
      q('patient_followers', b => b),
    ]);
    if (!team[0]) throw new Error('This care team is no longer available to you.');
    return { fetched_at: new Date().toISOString(), team: team[0], members, invites, patients, tasks, occurrences, notes, alerts, messages: messages.reverse(), reminders, locations, followers };
  }
  async function ensureTeamData(force = false) {
    ensureUser();
    if (!force && snap && snap.team?.id === teamId && Date.now() - loadedAt < 15000) return;
    try {
      if (!online) throw new Error('offline');
      const { data, error } = await client.rpc('get_my_teams');
      if (error) throw error;
      teams = data ?? [];
      store.savePreference(userId, 'teams', teams);
      if (!teams.some(t => t.team_id === teamId)) teamId = teams[0]?.team_id ?? null;
      store.savePreference(userId, 'team', teamId);
      if (!teamId) { snap = null; return; }
      if (sync.pending().length) await sync.flush();
      snap = await fetchSnapshot(teamId);
      store.saveSnapshot(userId, teamId, snap);
      stale = false; loadedAt = Date.now();
      subscribe();
      const mine = snap.members.find(m => m.user_id === userId);
      if (mine?.on_shift) startGeo(); else stopGeo();
    } catch (failure) {
      teams ??= store.preference(userId, 'teams', []);
      if (!teamId && teams.length) teamId = teams[0].team_id;
      const cached = teamId ? store.snapshot(userId, teamId) : null;
      if (!cached) { if (failure.message === 'offline') { snap = null; stale = true; return; } throw failure; }
      snap = cached; stale = true;
    }
  }
  async function refresh() {
    try { await ensureTeamData(true); } catch (failure) { flashError = failure.message; }
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(async () => { await refresh(); if (!liveFamilyVisit()) quietRender(); }, 400);
  }
  function subscribe() {
    if (!client.channel || channel?.teamId === teamId) return;
    if (channel) client.removeChannel(channel.ch);
    const ch = client.channel(`rounds-${teamId}`);
    for (const table of ['task_occurrences', 'messages', 'emergency_alerts', 'care_notes', 'team_members', 'patients'])
      ch.on('postgres_changes', { event: '*', schema: 'public', table, filter: `team_id=eq.${teamId}` }, scheduleRefresh);
    ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reminders', filter: `user_id=eq.${userId}` }, payload => { notify(payload.new?.title); scheduleRefresh(); });
    ch.subscribe();
    channel = { teamId, ch };
  }
  async function flushAndRefresh() {
    if (!online) return;
    await sync.flush();
    await refresh();
  }

  // UC-36: in-app reminders. Online they arrive from the server's minute sweep
  // through Realtime; offline the same due-soon and overdue checks run on the cache.
  function notify(title) {
    if (!title) return;
    let toast = document.getElementById('rounds-toast');
    if (!toast) { toast = document.createElement('div'); toast.id = 'rounds-toast'; toast.className = 'rounds-toast'; toast.setAttribute('role', 'status'); document.body.append(toast); }
    toast.textContent = title;
    toast.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => toast.classList.remove('show'), 6000);
    if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
      navigator.serviceWorker?.getRegistration().then(reg => reg ? reg.showNotification('Care Rounds', { body: title, tag: title }) : new Notification('Care Rounds', { body: title }));
    }
  }
  function offlineReminders() {
    if (online || !snap || !userId) return;
    const seen = new Set(store.preference(userId, 'reminded', []));
    const now = Date.now();
    const view = currentView();
    for (const occ of view.occurrences) {
      if (!R.visibleToMe({ occ, me: userId, mode: view.team.work_mode, isManager: manages(), now })) continue;
      const patient = view.patients.find(p => p.id === occ.patient_id);
      const task = view.tasks.find(t => t.id === occ.task_id);
      const title = R.reminderTitle(patient?.display_name, task?.title ?? 'Task');
      const status = R.effectiveStatus(occ, now);
      if (status === 'overdue' && !seen.has(`o:${occ.id}`)) { seen.add(`o:${occ.id}`); notify(`Overdue: ${title}`); }
      else if (status !== 'overdue' && now >= +new Date(occ.due_start) - 10 * 60000 && !seen.has(`d:${occ.id}`)) { seen.add(`d:${occ.id}`); notify(title); }
    }
    store.savePreference(userId, 'reminded', [...seen].slice(-500));
  }
  setInterval(() => {
    offlineReminders();
    if (/^rounds$/.test(location.hash.slice(1))) quietRender();
  }, 30000);
  window.addEventListener('online', async () => {
    online = true;
    const family = liveFamilyVisit();
    if (family) {
      void refreshFamily(family);
      if (!sync?.pending().length) return;
    }
    try { await flushAndRefresh(); } catch (failure) { flashError = failure.message; }
    if (!liveFamilyVisit()) quietRender();
  });
  window.addEventListener('offline', () => {
    online = false; stale = true;
    const family = liveFamilyVisit();
    if (family) { family.stale = true; updateFamilyPanels(family); }
    else quietRender();
  });
  window.addEventListener('hashchange', () => {
    if (!isCurrentFamily(familyVisit)) stopFamilyUpdates();
  });
  document.addEventListener('visibilitychange', () => {
    const family = liveFamilyVisit();
    if (!document.hidden && family) void refreshFamily(family);
  });

  // UC-34 / NFR-02: latest point only, only while on shift.
  function startGeo() {
    if (geoWatch != null || !navigator.geolocation) return;
    geoWatch = navigator.geolocation.watchPosition(position => {
      myPoint = { lat: position.coords.latitude, lng: position.coords.longitude };
      if (online && Date.now() - lastSent > 60000) { lastSent = Date.now(); client.rpc('update_location', myPoint).then(() => {}, () => {}); }
    }, () => {}, { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 });
  }
  function stopGeo() {
    if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = null; myPoint = null;
  }
  const origin = () => myPoint ?? (R.validPoint({ lat: snap?.team?.start_lat, lng: snap?.team?.start_lng }) ? { lat: snap.team.start_lat, lng: snap.team.start_lng } : null);
  function cachedDrive(to) {
    const from = origin();
    if (!from || !to) return null;
    return driveCache.get(`${from.lat.toFixed(3)},${from.lng.toFixed(3)}>${to.lat},${to.lng}`) ?? { minutes: R.straightLineMinutes(from, to), approx: true };
  }
  async function driveEstimate(to) {
    const from = origin();
    if (!from || !to) return null;
    const key = `${from.lat.toFixed(3)},${from.lng.toFixed(3)}>${to.lat},${to.lng}`;
    if (driveCache.has(key)) return driveCache.get(key);
    let result = { minutes: R.straightLineMinutes(from, to), approx: true };
    if (mapboxToken && online) {
      try {
        const url = `https://api.mapbox.com/directions/v5/mapbox/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=false&access_token=${encodeURIComponent(mapboxToken)}`;
        const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
        const seconds = response.ok ? (await response.json()).routes?.[0]?.duration : null;
        if (Number.isFinite(seconds)) result = { minutes: Math.max(1, Math.round(seconds / 60)), approx: !!to.approx };
      } catch { /* fall back to the straight-line estimate */ }
    }
    driveCache.set(key, result);
    return result;
  }
  const driveLabel = estimate => estimate?.minutes != null ? `${estimate.minutes} min drive${estimate.approx ? ' (approx.)' : ''}` : 'Drive time unknown';

  // -------------------------------------------------------------------------
  // View helpers
  // -------------------------------------------------------------------------
  const myTeam = () => teams?.find(t => t.team_id === teamId);
  const manages = () => !!myTeam()?.can_manage;
  const currentView = () => R.applyPending(snap, sync?.pending() ?? [], userId);
  const memberName = (view, id) => view.members.find(m => m.user_id === id)?.display_name || (id === userId ? 'You' : 'Former member');
  const mineMember = view => view.members.find(m => m.user_id === userId);
  function notices() {
    const out = [];
    if (flash) out.push(`<div class="review-box" role="status">${esc(flash)}</div>`);
    if (flashError) out.push(`<div class="alert" role="alert">${esc(flashError)}</div>`);
    for (const c of conflicts) out.push(`<div class="alert warn" role="alert">${esc(c)}</div>`);
    return out.join('');
  }
  function statusBadge() {
    const pending = sync?.pending().length ?? 0;
    if (!online) return `<span class="sync-badge offline" role="status">Offline${pending ? ` · ${pending} waiting to sync` : ''}</span>`;
    if (pending) return `<span class="sync-badge" role="status">${pending} syncing</span>`;
    if (stale) return `<span class="sync-badge offline">Showing saved copy</span>`;
    return `<span class="sync-badge ok">Up to date</span>`;
  }
  function alertBanner(view) {
    const open = view.alerts.filter(a => R.OPEN_ALERT_STATUSES.includes(a.status));
    return open.map(a => {
      const patient = view.patients.find(p => p.id === a.patient_id);
      const forMe = a.responder_id === userId && a.status === 'assigned';
      return `<a class="emergency-banner${a.status === 'escalated' ? ' escalated' : ''}" href="#rounds/alert/${a.id}"><strong>Emergency · ${esc(R.firstName(patient?.display_name))} · ${esc(R.ALERT_KINDS[a.kind])}</strong><span>${forMe ? 'You have been asked to respond. Open to accept.' : a.status === 'escalated' ? 'No one has accepted. Call 911.' : esc(a.status.replace('_', ' '))}</span></a>`;
    }).join('');
  }
  function shell(active, view, body) {
    const unread = view?.reminders?.filter(r => !r.read_at).length ?? 0;
    const switcher = teams?.length > 1 ? `<form data-rounds-form="switchTeam" class="team-switch"><label class="sr-only" for="r-team">Team</label><select id="r-team" name="team" data-autosubmit>${teams.map(t => `<option value="${t.team_id}"${t.team_id === teamId ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select></form>` : `<span class="team-name">${esc(view?.team?.name ?? '')}</span>`;
    const tabs = [['rounds', 'Today'], ['rounds/chat', 'Chat'], ['rounds/alerts', 'Alerts'], ['rounds/team', 'Team']];
    return `<div class="rounds-app"><header class="rounds-top"><a class="rounds-brand" href="#home">Make A Tech <span>Care Rounds</span></a>${switcher}<div class="rounds-status">${statusBadge()}<a class="btn secondary small" href="#rounds/reminders">Reminders${unread ? ` <b class="count">${unread}</b>` : ''}</a><button class="btn secondary small" data-account-action="signout">Sign out</button></div></header><main id="main" class="rounds-main">${view ? alertBanner(view) : ''}${notices()}${body}</main><nav class="rounds-nav" aria-label="Care Rounds">${tabs.map(([route, label]) => `<a href="#${route}"${route === active ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav></div>`;
  }
  const title = (heading, sub = '', action = '') => `<div class="rounds-title"><div><h1>${heading}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${action}</div>`;

  // -------------------------------------------------------------------------
  // UC-33 Today's prioritized rounds
  // -------------------------------------------------------------------------
  function todayPage(view) {
    const now = Date.now();
    const range = todayRange();
    const mode = view.team.work_mode;
    const occurrences = view.occurrences.filter(o => R.occurrenceOverlaps(o, range.start, range.endToday));
    const rounds = R.buildRounds({ patients: view.patients, tasks: view.tasks, occurrences, me: userId, mode, isManager: manages(), now, origin: origin() });
    const me = mineMember(view);
    const shift = me?.on_shift
      ? `<form data-rounds-form="shift" class="shift-card on">${hidden('on', 'false')}<div><strong>On shift</strong><span class="small">Your latest location is shared with your team only, to estimate drive times and pick emergency responders. It is deleted when you end your shift.</span></div>${button('End shift', 'secondary small')}</form>`
      : `<form data-rounds-form="shift" class="shift-card">${hidden('on', 'true')}<div><strong>Off shift</strong><span class="small">Start your shift to receive reminders and emergency requests. Your browser will ask to share location; you can decline and still use rounds.</span></div>${button('Start shift', 'small')}</form>`;
    const stopCard = (stop, index) => {
      const point = R.patientPoint(stop.patient);
      const drive = cachedDrive(point);
      const map = R.mapsLink(stop.patient);
      return `<li class="stop tier-${stop.tier}"><div class="stop-number" aria-hidden="true">${index + 1}</div><div class="stop-body"><h3><a href="#rounds/stop/${stop.patient.id}">${esc(stop.patient.display_name)}</a></h3><p class="stop-reason">${esc(stop.reason)}</p><div class="stop-tasks">${stop.items.map(i => `${pill(i.status)} <span>${esc(i.task?.title ?? 'Task')} · ${R.formatTime(i.due_start)}</span>`).join('<br>')}</div><p class="small muted">${esc(driveLabel(drive))}${point?.approx ? ' · location approximate' : ''}</p></div><div class="stop-actions"><a class="btn small" href="#rounds/stop/${stop.patient.id}">Open</a>${map ? `<a class="btn secondary small" href="${attr(map)}" target="_blank" rel="noopener">Navigate</a>` : ''}</div></li>`;
    };
    const laterStops = rounds.later.map(({ patient, items }) => {
      const tasks = items.map(item => `<li>${esc(item.task?.title ?? 'Task')} <span class="muted">· ${R.formatTime(item.due_start)}–${R.formatTime(item.due_end)}</span></li>`).join('');
      return `<li><a href="#rounds/stop/${patient.id}">${esc(patient.display_name)}</a><ul>${tasks}</ul></li>`;
    }).join('');
    const notifyAsk = 'Notification' in window && Notification.permission === 'default' ? `<button class="text-button" data-rounds-action="notifications">Show reminders as system notifications while this app is open</button>` : '';
    const lead = manages() && mode !== 'solo' ? `<a class="btn secondary small" href="#rounds/assign">Assign work</a>` : '';
    return shell('rounds', view, `${title('Today’s rounds', `${R.WORK_MODES[mode].label} team · ${R.formatDay(now)}`, lead)}${shift}${notifyAsk}
      ${rounds.now.length ? `<ol class="stops">${rounds.now.map(stopCard).join('')}</ol>` : `<div class="panel empty"><h2>Nothing needs you right now.</h2><p>Overdue work, check-ins and anything due in the next two hours appear here in order.</p></div>`}
      ${laterStops ? `<h2 class="section-label">Later today</h2><ul class="later">${laterStops}</ul>` : ''}
      <p class="small muted">Order: overdue tasks, overdue check-ins, open windows by priority, then work due within two hours. Drive times are straight-line estimates at 25 mph unless marked otherwise.</p>`);
  }

  // -------------------------------------------------------------------------
  // UC-31 / UC-35 / UC-37 Patient stop
  // -------------------------------------------------------------------------
  function taskActions(view, o) {
    const now = Date.now();
    const mode = view.team.work_mode;
    const mine = o.assigned_to === userId, free = !o.assigned_to, manager = manages();
    if (o.status === 'done') return `<span class="small muted">Done ${o.completed_at ? R.formatTime(o.completed_at) : ''} by ${esc(memberName(view, o.completed_by))}${o.pending ? ' · waiting to sync' : ''}</span>`;
    if (o.status === 'skipped') return `<span class="small muted">Skipped: ${esc(o.skip_reason ?? '')}${o.pending ? ' · waiting to sync' : ''}</span>`;
    if (o.status === 'missed') return `<span class="small muted">Missed</span>`;
    const parts = [];
    const claimable = free && R.canClaim({ mode, isManager: manager, occ: o, now });
    if (claimable && mode !== 'solo') parts.push(`<form data-rounds-form="claim">${hidden('occurrence', o.id)}${button('Claim', 'secondary small')}</form>`);
    if (mine || claimable || manager) {
      parts.push(`<form data-rounds-form="complete" class="done-form">${hidden('occurrence', o.id)}<details><summary>Add a visit note</summary>${area(`note#${o.id}`, 'Visit note (optional)', '', 'maxlength="2000"')}</details>${button('Done', 'small')}</form>`);
      parts.push(`<details class="inline-form"><summary>Skip</summary><form data-rounds-form="skip">${hidden('occurrence', o.id)}<div class="field"><label for="skip-${o.id}">Reason</label><input id="skip-${o.id}" name="reason" required minlength="2" maxlength="300"></div>${button('Skip task', 'secondary small')}</form></details>`);
    }
    if (mine && R.canHandOff(mode) && ['claimed', 'overdue'].includes(o.status)) {
      parts.push(`<details class="inline-form"><summary>Hand off</summary><form data-rounds-form="handoff">${hidden('occurrence', o.id)}<div class="field"><label for="handoff-${o.id}">Reason</label><input id="handoff-${o.id}" name="reason" required minlength="2" maxlength="300"></div>${button('Return to team', 'secondary small')}</form></details>`);
    }
    if (!mine && !free) parts.unshift(`<span class="small muted">Claimed by ${esc(memberName(view, o.assigned_to))}</span>`);
    return parts.join('');
  }
  function noteItem(view, note) {
    const canEdit = online && !note.pending && (note.author_id === userId || manages());
    const edited = note.updated_at && +new Date(note.updated_at) - +new Date(note.created_at) > 1000;
    return `<li class="note${note.pinned ? ' pinned' : ''}"><p>${esc(note.body)}</p><span class="tiny muted">${note.pinned ? 'Pinned · ' : ''}${esc(note.author_name || memberName(view, note.author_id))} · ${R.formatDay(note.created_at)} ${R.formatTime(note.created_at)}${edited ? ' · edited' : ''}${note.pending ? ' · waiting to sync' : ''}</span>${canEdit ? `<details class="inline-form"><summary>Edit</summary><form data-rounds-form="editNote">${hidden('note', note.id)}<div class="field"><label for="edit-${note.id}">Note</label><textarea id="edit-${note.id}" name="body" required maxlength="2000">${esc(note.body)}</textarea></div><label class="choice"><input type="checkbox" name="pinned"${note.pinned ? ' checked' : ''}><span>Pinned</span></label>${button('Save note', 'secondary small')}</form></details>` : ''}</li>`;
  }
  function stopPage(view, patientId) {
    const patient = view.patients.find(p => p.id === patientId);
    if (!patient) return shell('rounds', view, `<div class="panel"><h1>Patient not found</h1><p>This patient is not on your team.</p><a href="#rounds">Back to rounds</a></div>`);
    const now = Date.now();
    const range = todayRange();
    const check = R.checkInState(patient, now);
    const point = R.patientPoint(patient);
    const drive = cachedDrive(point);
    const map = R.mapsLink(patient);
    const items = view.occurrences.filter(o => o.patient_id === patientId && R.occurrenceOverlaps(o, range.start, range.endToday))
      .map(o => ({ ...o, status: R.effectiveStatus(o, now), task: view.tasks.find(t => t.id === o.task_id) }));
    const notes = view.notes.filter(n => n.patient_id === patientId).sort((a, b) => (b.pinned - a.pinned) || String(b.created_at).localeCompare(String(a.created_at)));
    const taskOptions = [['', 'General note'], ...view.tasks.filter(t => t.patient_id === patientId).map(t => [t.id, t.title])];
    return shell('rounds', view, `<a href="#rounds">← Today’s rounds</a>${title(esc(patient.display_name), esc(patient.address || 'No address on file'), `<a class="btn danger" href="#rounds/help/${patient.id}">Emergency</a>`)}
      <div class="stop-grid"><div>
        <div class="panel"><div class="row wrap">${map ? `<a class="btn" href="${attr(map)}" target="_blank" rel="noopener">Navigate</a>` : ''}<form data-rounds-form="onMyWay">${hidden('patient', patient.id)}${button('Send “On my way”', 'secondary')}</form>${patient.phone ? `<a class="btn secondary" href="tel:${attr(patient.phone)}">Call ${esc(R.firstName(patient.display_name))}</a>` : ''}</div>
        <p class="small muted">${esc(driveLabel(drive))}${point?.approx ? ' · location approximate (city centre or unverified address)' : ''}</p>
        <p class="${check.overdue ? 'checkin overdue' : 'checkin'}">${check.dueAt ? (check.overdue ? `Check-in overdue by ${check.minutesOver} min` : `Next check-in by ${R.formatTime(check.dueAt)}`) : 'No visit recorded yet'}${patient.last_seen_at ? ` · last seen ${R.formatTime(patient.last_seen_at)}` : ''}</p></div>
        <div class="panel"><h2>Today’s tasks</h2>${items.length ? `<ul class="task-list">${items.map(o => `<li><div class="task-head">${pill(o.status)} <strong>${esc(o.task?.title ?? 'Task')}</strong> <span class="small muted">${esc(R.TASK_TYPES[o.task?.type] ?? '')} · ${esc(o.task?.priority ?? '')} · ${R.formatTime(o.due_start)}–${R.formatTime(o.due_end)}</span></div>${o.task?.note ? `<p class="small">${esc(o.task.note)}</p>` : ''}${o.visit_note ? `<p class="small">Visit note: ${esc(o.visit_note)}</p>` : ''}<div class="task-actions">${taskActions(view, o)}</div></li>`).join('')}</ul>` : '<p>No tasks today.</p>'}</div>
      </div><div>
        <div class="panel"><h2>Notes</h2>${patient.general_notes ? `<p class="general-notes">${esc(patient.general_notes)}</p>` : ''}
        <form data-rounds-form="note" class="stack">${hidden('patient', patient.id)}${area('body', 'Add a note', '', 'required maxlength="2000" rows="3"')}${select('task', 'About', taskOptions, '')}<label class="choice"><input type="checkbox" name="pinned"><span>Pin to the top</span></label>${button('Save note', 'secondary small')}</form>
        <ul class="notes">${notes.map(n => noteItem(view, n)).join('') || '<li class="muted small">No notes yet.</li>'}</ul></div>
        <div class="panel"><h3>Contacts</h3><p class="small">${patient.phone ? `Phone: <a href="tel:${attr(patient.phone)}">${esc(patient.phone)}</a><br>` : ''}Emergency contact: ${esc(patient.emergency_contact || 'Not recorded')}</p>${manages() ? `<a href="#rounds/patient/${patient.id}">Edit patient and tasks</a>` : ''}</div>
      </div></div>`);
  }

  // -------------------------------------------------------------------------
  // UC-39 Emergency alerts
  // -------------------------------------------------------------------------
  function helpPage(patientId, patientName, base, view = null) {
    const body = `<a href="#${base === 'client' ? 'client' : `rounds/stop/${patientId}`}">← Back</a>
      <div class="panel help-panel"><a class="btn danger call-911" href="tel:911">Call 911</a><p><strong>If anyone is in danger, call 911 first.</strong> Care Rounds alerts your care team; it is not an emergency service.</p>
      <h1>Alert the care team for ${esc(R.firstName(patientName))}</h1>
      ${online ? `<form data-rounds-form="raise" class="stack">${hidden('patient', patientId)}${hidden('base', base)}<fieldset class="kind-grid"><legend>What happened?</legend>${Object.entries(R.ALERT_KINDS).map(([k, l], i) => `<label class="choice"><input type="radio" name="kind" value="${k}"${i === 0 ? ' checked' : ''} required><span>${l}</span></label>`).join('')}</fieldset>${area('details', 'Anything the responder should know (optional)', '', 'maxlength="500" rows="2"')}${button('Send emergency alert', 'danger')}</form>`
        : `<div class="alert" role="alert">You are offline, so the team cannot be alerted from this device. Call 911 or phone a teammate.</div>`}</div>`;
    return base === 'client' ? body : shell('rounds/alerts', view, body);
  }
  function alertTimeline(a) {
    const rows = [['Raised', a.raised_at], ['Assigned', a.assigned_at], ['Accepted', a.acknowledged_at], ['On scene', a.on_scene_at], [a.status === 'cancelled' ? 'Cancelled' : 'Closed', a.closed_at]].filter(([, t]) => t);
    return `<ol class="timeline">${rows.map(([l, t]) => `<li><strong>${l}</strong> ${R.formatTime(t)}</li>`).join('')}</ol>`;
  }
  const alertCall = a => a && R.OPEN_ALERT_STATUSES.includes(a.status) ? '<a class="btn danger call-911" href="tel:911">Call 911</a>' : '';
  const alertHeading = (a, patientName) => `<div class="row wrap" style="justify-content:space-between"><h1>${esc(R.ALERT_KINDS[a.kind])} · ${esc(R.firstName(patientName))}</h1>${pill(a.status)}</div>`;
  function alertMessage(a) {
    const message = R.raiserMessage(a);
    return `<div class="raiser-message ${message.tone}">${esc(message.text)}</div>`;
  }
  function alertDetails(a) {
    return `${a.details ? `<p>${esc(a.details)}</p>` : ''}<p class="small muted">Raised by ${esc(a.raised_by_name)} at ${R.formatTime(a.raised_at)}${a.responder_name ? ` · Responder: ${esc(a.responder_name)}` : ''}${a.eta_minutes != null ? ` · ETA ${a.eta_minutes} min${a.eta_approx ? ' (approx.)' : ''}` : ''}</p>
      ${a.outcome ? `<p><strong>${esc(R.ALERT_OUTCOMES[a.outcome])}</strong>: ${esc(a.outcome_note ?? '')}</p>` : ''}${a.cancel_reason ? `<p>Cancelled: ${esc(a.cancel_reason)}</p>` : ''}
      ${alertTimeline(a)}`;
  }
  const canCancelAlert = (a, manager = false) => a && (a.raised_by === userId || manager) && ['raised', 'assigned'].includes(a.status);
  const cancelAlertForm = a => `<details class="inline-form"><summary>Cancel alert</summary><form data-rounds-form="cancelAlert">${hidden('alert', a.id)}<div class="field"><label for="cancel-reason">Reason</label><input id="cancel-reason" name="reason" required minlength="2" maxlength="300"></div>${button('Cancel alert', 'secondary small')}</form></details>`;
  function alertPage(a, { patientName, base, view }) {
    const isMember = base === 'rounds';
    const manager = isMember && manages();
    const actions = [];
    if (isMember && a.status === 'assigned' && a.responder_id === userId) actions.push(`<form data-rounds-form="ackAlert">${hidden('alert', a.id)}${hidden('patient', a.patient_id)}${button('Accept and go', 'danger')}</form>`);
    if (isMember && a.status === 'escalated') actions.push(`<form data-rounds-form="ackAlert">${hidden('alert', a.id)}${hidden('patient', a.patient_id)}${button('I’ll go', 'danger')}</form>`);
    if (isMember && a.status === 'acknowledged' && a.responder_id === userId) actions.push(`<form data-rounds-form="arriveAlert">${hidden('alert', a.id)}${button('I’m on scene')}</form>`);
    if (isMember && ((a.status === 'on_scene' && a.responder_id === userId) || (a.status === 'escalated' && manager)))
      actions.push(`<form data-rounds-form="resolveAlert" class="stack">${hidden('alert', a.id)}${select('outcome', 'Outcome', Object.entries(R.ALERT_OUTCOMES), 'no_injury')}${area('outcome_note', 'Outcome note (required)', '', 'required minlength="2" maxlength="1000" rows="2"')}${button('Resolve')}</form>`);
    if (manager && ['raised', 'assigned'].includes(a.status)) {
      const suggested = a.suggested_responder;
      const options = view.members.map(m => [m.user_id, `${m.display_name}${m.on_shift ? '' : ' (off shift)'}${m.user_id === suggested ? ' · suggested' : ''}`]);
      actions.push(`<form data-rounds-form="assignAlert" class="row wrap">${hidden('alert', a.id)}${select('responder', 'Send', options, a.responder_id ?? suggested ?? '')}${button(a.status === 'raised' ? 'Send this caregiver' : 'Reassign', 'secondary')}</form>${a.status === 'raised' && a.lead_deadline ? `<p class="small muted">If you don’t choose by ${R.formatTime(a.lead_deadline)}, the suggested caregiver is sent automatically.</p>` : ''}`);
    }
    if (canCancelAlert(a, manager)) actions.push(cancelAlertForm(a));
    const body = `<a href="#${base === 'client' ? 'client' : 'rounds/alerts'}">← Back</a>${alertCall(a)}
      <div class="panel">${alertHeading(a, patientName)}<div role="status">${alertMessage(a)}</div>${alertDetails(a)}
      <div class="stack">${actions.join('')}</div></div>`;
    return base === 'client' ? body : shell('rounds/alerts', view, body);
  }
  function alertsPage(view) {
    const open = view.alerts.filter(a => R.OPEN_ALERT_STATUSES.includes(a.status));
    const closed = view.alerts.filter(a => !R.OPEN_ALERT_STATUSES.includes(a.status)).slice(0, 20);
    const row = a => `<li><a href="#rounds/alert/${a.id}">${esc(R.ALERT_KINDS[a.kind])} · ${esc(R.firstName(view.patients.find(p => p.id === a.patient_id)?.display_name))}</a> ${pill(a.status)} <span class="small muted">${R.formatDay(a.raised_at)} ${R.formatTime(a.raised_at)}</span></li>`;
    return shell('rounds/alerts', view, `${title('Emergency alerts', 'Raise an alert from a patient’s page. Open alerts appear at the top of every screen.')}
      <div class="panel"><h2>Open</h2>${open.length ? `<ul class="plain-list">${open.map(row).join('')}</ul>` : '<p>No open alerts.</p>'}</div>
      <div class="panel"><h2>Recent</h2>${closed.length ? `<ul class="plain-list">${closed.map(row).join('')}</ul>` : '<p>None yet.</p>'}</div>
      <div class="panel"><h2>Raise an alert</h2><ul class="plain-list">${view.patients.map(p => `<li><a href="#rounds/help/${p.id}">${esc(p.display_name)}</a></li>`).join('') || '<li>No patients yet.</li>'}</ul></div>`);
  }

  // -------------------------------------------------------------------------
  // UC-38 Team chat
  // -------------------------------------------------------------------------
  function chatPage(view, otherId) {
    const other = otherId ? view.members.find(m => m.user_id === otherId) : null;
    const thread = view.messages.filter(m => otherId
      ? (m.sender_id === userId && m.recipient_id === otherId) || (m.sender_id === otherId && m.recipient_id === userId)
      : !m.recipient_id);
    const people = view.members.filter(m => m.user_id !== userId);
    const patientOptions = [['', 'No patient'], ...view.patients.map(p => [p.id, p.display_name])];
    const bubble = m => `<li class="bubble${m.sender_id === userId ? ' mine' : ''}${m.kind === 'on_my_way' ? ' omw' : ''}"><span class="tiny muted">${esc(m.sender_id === userId ? 'You' : m.sender_name)} · ${R.formatTime(m.sent_at)}${m.pending ? ' · waiting to sync' : ''}</span>${m.patient_id ? `<span class="tag">${esc(view.patients.find(p => p.id === m.patient_id)?.display_name ?? 'Patient')}</span>` : ''}<p>${esc(m.body)}</p></li>`;
    return shell('rounds/chat', view, `${title(other ? esc(other.display_name) : 'Team chat', other ? 'Direct message' : `Everyone on ${esc(view.team.name)}`)}
      <nav class="chat-people" aria-label="Conversations"><a href="#rounds/chat"${!otherId ? ' aria-current="page"' : ''}>Team</a>${people.map(p => `<a href="#rounds/chat/${p.user_id}"${p.user_id === otherId ? ' aria-current="page"' : ''}>${esc(p.display_name)}${p.on_shift ? ' ●' : ''}</a>`).join('')}</nav>
      <div class="panel chat"><ol class="bubbles">${thread.map(bubble).join('') || '<li class="muted small">No messages yet.</li>'}</ol>
      <form data-rounds-form="message" class="stack">${hidden('recipient', otherId ?? '')}${area('body', 'Message', '', 'required maxlength="2000" rows="2"')}${select('patient', 'About a patient', patientOptions, '')}${button('Send')}</form>
      <p class="small muted">Messages are for care coordination, not emergencies. Offline messages send when you reconnect.</p></div>`);
  }

  // -------------------------------------------------------------------------
  // UC-30 Team setup, UC-31 patients, UC-32 tasks, UC-37 assignment
  // -------------------------------------------------------------------------
  const modeFields = mode => `<fieldset class="mode-grid"><legend>Work mode</legend>${Object.entries(R.WORK_MODES).map(([k, m]) => `<label class="choice"><input type="radio" name="work_mode" value="${k}"${k === mode ? ' checked' : ''} required><span><strong>${m.label}</strong><br><small>${m.summary}</small></span></label>`).join('')}</fieldset>`;
  const cityOptions = [['', 'No start point'], ...Object.keys(R.CITY_CENTROIDS).map(c => [c, c])];
  function teamSettingsForm(team, formName = 'saveTeam') {
    const city = Object.entries(R.CITY_CENTROIDS).find(([, p]) => p.lat === team?.start_lat && p.lng === team?.start_lng)?.[0] ?? '';
    return `<form data-rounds-form="${formName}" class="stack">${team ? hidden('team', team.id) : ''}${input('name', 'Team name', 'text', team?.name ?? '', 'required minlength="2" maxlength="80"')}${modeFields(team?.work_mode ?? 'led')}${input('check_in_min', 'Default check-in interval (minutes)', 'number', team?.default_check_in_min ?? 120, 'required min="15" max="720"')}${select('start_city', 'Start of day (used for drive times before your location is known)', cityOptions, city)}${formName === 'createTeam' ? input('lead_email', 'Lead’s email (or the caregiver’s, for Solo)', 'email', '', 'required maxlength="254"') : ''}${button(team ? 'Save team' : 'Create team')}</form>`;
  }
  function membersPanel(team, members, invites, canManage) {
    const solo = team.work_mode === 'solo';
    const count = members.length + invites.length;
    return `<div class="panel"><h2>Members</h2><ul class="member-list">${members.map(m => `<li><span><strong>${esc(m.display_name || 'Member')}</strong> <span class="small muted">${m.team_role === 'lead' ? 'Lead' : 'Caregiver'}${m.on_shift ? ' · on shift' : ''}</span></span>${canManage && m.user_id !== userId ? `<form data-rounds-form="removeMember">${hidden('team', team.id)}${hidden('member', m.user_id)}${button('Remove', 'text-button')}</form>` : ''}</li>`).join('') || '<li class="muted">No members yet.</li>'}</ul>
      ${invites.length ? `<h3>Invited</h3><ul class="member-list">${invites.map(i => `<li><span>${esc(i.email)} <span class="small muted">${i.team_role}</span></span>${canManage ? `<span class="row"><button class="text-button" data-rounds-action="sendInvite" data-team="${team.id}" data-email="${attr(i.email)}">Send email</button><form data-rounds-form="cancelInvite">${hidden('team', team.id)}${hidden('email', i.email)}${button('Cancel', 'text-button')}</form></span>` : ''}</li>`).join('')}</ul>` : ''}
      ${canManage ? (R.canAddMember(team.work_mode, count) ? `<form data-rounds-form="invite" class="row wrap">${hidden('team', team.id)}${input('email', 'Add by email', 'email', '', 'required maxlength="254"')}${solo ? hidden('team_role', 'caregiver') : select('team_role', 'Role', [['caregiver', 'Caregiver'], ['lead', 'Lead']], 'caregiver')}${button('Add', 'secondary')}</form><p class="small muted">Existing accounts join at once. New addresses get an email invitation and join when they set a password.</p>` : `<p class="small muted">Solo teams have one caregiver. Choose Shared or Led to add more.</p>`) : ''}</div>`;
  }
  function teamPage(view) {
    const canManage = manages();
    return shell('rounds/team', view, `${title(esc(view.team.name), `${R.WORK_MODES[view.team.work_mode].label}: ${R.WORK_MODES[view.team.work_mode].summary}`)}
      <div class="dashboard-grid"><div>${membersPanel(view.team, view.members, view.invites ?? [], canManage)}
      <div class="panel"><div class="row" style="justify-content:space-between"><h2>Patients</h2>${canManage ? '<a class="btn small" href="#rounds/patient/new">Add patient</a>' : ''}</div><ul class="plain-list">${view.patients.map(p => `<li><a href="#rounds/stop/${p.id}">${esc(p.display_name)}</a> <span class="small muted">${esc(p.address)}</span>${canManage ? ` · <a class="small" href="#rounds/patient/${p.id}">Edit</a>` : ''}</li>`).join('') || '<li>No patients yet.</li>'}</ul><p class="small muted">Fictional patients only.</p></div></div>
      <div>${canManage ? `<div class="panel"><h2>Team settings</h2>${teamSettingsForm(view.team)}<p class="small muted">Switching to Solo moves every open task to the one caregiver. Changes are recorded in the audit log.</p></div>` : `<div class="panel"><h2>How this team works</h2><p>${R.WORK_MODES[view.team.work_mode].summary}</p><p class="small muted">Only the lead or an administrator changes team settings.</p></div>`}</div></div>`);
  }
  function taskForm(patientId, task) {
    const t = task ?? { type: 'medication', priority: 'high', window_start: '08:00', window_minutes: 60, repeat_days: [0, 1, 2, 3, 4, 5, 6], active: true };
    return `<form data-rounds-form="saveTask" class="stack task-form">${hidden('patient', patientId)}${hidden('task', task?.id ?? '')}<div class="form-grid">${input('title', 'Task', 'text', t.title ?? '', 'required maxlength="120"')}${select('type', 'Type', Object.entries(R.TASK_TYPES), t.type)}${select('priority', 'Priority', [['high', 'High'], ['normal', 'Normal'], ['low', 'Low']], t.priority)}${input('window_start', 'Window opens', 'time', String(t.window_start).slice(0, 5), 'required')}${input('window_minutes', 'Window length (minutes)', 'number', t.window_minutes, 'required min="15" max="240" step="5"')}</div>
      <fieldset class="days"><legend>Repeats on</legend>${DAYS.map((d, i) => `<label class="choice"><input type="checkbox" name="repeat_days" value="${i}"${t.repeat_days.map(Number).includes(i) ? ' checked' : ''}><span>${d}</span></label>`).join('')}</fieldset>
      ${area('note', 'Instructions (optional)', t.note ?? '', 'maxlength="1000" rows="2"')}<label class="choice"><input type="checkbox" name="active"${t.active ? ' checked' : ''}><span>Active</span></label>
      <div class="preview" data-task-preview aria-live="polite"></div>${button(task ? 'Save task' : 'Add task')}<p class="small muted">Changes apply to future occurrences; started and finished ones are kept.</p></form>`;
  }
  function patientPage(view, patientId, taskId) {
    if (!manages()) return shell('rounds/team', view, '<div class="panel"><h1>Restricted</h1><p>Only the team lead (or the Solo caregiver) edits patients and tasks.</p></div>');
    const patient = patientId === 'new' ? null : view.patients.find(p => p.id === patientId);
    if (patientId !== 'new' && !patient) return shell('rounds/team', view, '<div class="panel"><h1>Patient not found</h1></div>');
    const tasks = patient ? view.tasks.filter(t => t.patient_id === patient.id) : [];
    const followers = patient ? view.followers.filter(f => f.patient_id === patient.id) : [];
    const editing = taskId ? tasks.find(t => t.id === taskId) : null;
    const form = `<form data-rounds-form="savePatient" class="stack">${hidden('patient', patient?.id ?? '')}<div class="form-grid">${input('display_name', 'Name', 'text', patient?.display_name ?? '', 'required maxlength="120"')}${input('phone', 'Phone', 'tel', patient?.phone ?? '', 'maxlength="40"')}<div class="span2">${input('address', 'Address (include the city)', 'text', patient?.address ?? '', 'maxlength="300"')}</div>${input('lat', 'Latitude (optional)', 'number', patient?.lat ?? '', 'step="any" min="-90" max="90"')}${input('lng', 'Longitude (optional)', 'number', patient?.lng ?? '', 'step="any" min="-180" max="180"')}${input('emergency_contact', 'Emergency contact', 'text', patient?.emergency_contact ?? '', 'maxlength="200"')}${input('check_in_interval_min', 'Check-in interval (minutes)', 'number', patient?.check_in_interval_min ?? view.team.default_check_in_min, 'required min="15" max="720"')}</div>${area('general_notes', 'General notes', patient?.general_notes ?? '', 'maxlength="2000" rows="3"')}<p class="small muted">Without coordinates, drive times use the city centre and are labelled approximate. Use fictional patients only.</p>${button(patient ? 'Save patient' : 'Add patient')}</form>`;
    return shell('rounds/team', view, `<a href="#rounds/team">← Team</a>${title(patient ? esc(patient.display_name) : 'Add a patient')}
      <div class="dashboard-grid"><div><div class="panel">${form}</div>
      ${patient ? `<div class="panel"><h2>Family members</h2><ul class="plain-list">${followers.map(() => '<li>Linked family account</li>').join('') || '<li class="muted">None linked.</li>'}</ul><form data-rounds-form="addFollower" class="row wrap">${hidden('patient', patient.id)}${input('email', 'Family member’s client account email', 'email', '', 'required maxlength="254"')}${button('Link', 'secondary')}</form><p class="small muted">Linked family members can see the patient’s name and request help. They cannot read notes or tasks.</p></div>` : ''}</div>
      <div>${patient ? `<div class="panel"><h2>Recurring tasks</h2><ul class="task-list">${tasks.map(t => `<li><strong>${esc(t.title)}</strong> <span class="small muted">${esc(R.TASK_TYPES[t.type])} · ${t.priority} · ${String(t.window_start).slice(0, 5)} for ${t.window_minutes} min · ${t.repeat_days.map(d => DAYS[d]).join(' ')}${t.active ? '' : ' · paused'}</span> <a class="small" href="#rounds/patient/${patient.id}/task/${t.id}">Edit</a></li>`).join('') || '<li class="muted">No tasks yet.</li>'}</ul></div>
        <div class="panel"><h2>${editing ? 'Edit task' : 'Add a task'}</h2>${taskForm(patient.id, editing)}${editing ? `<a href="#rounds/patient/${patient.id}">Add a new task instead</a>` : ''}</div>` : ''}</div></div>`);
  }
  function assignPage(view) {
    if (!manages()) return shell('rounds', view, '<div class="panel"><h1>Restricted</h1><p>Only the lead assigns work.</p></div>');
    const range = todayRange();
    const open = view.occurrences.filter(o => R.OPEN_STATUSES.includes(o.status) && R.occurrenceOverlaps(o, range.start, range.endToday));
    const options = [['', 'Choose…'], ...view.members.map(m => [m.user_id, `${m.display_name}${m.on_shift ? ' (on shift)' : ''}`])];
    const groups = view.patients.map(p => ({ p, items: open.filter(o => o.patient_id === p.id) })).filter(g => g.items.length);
    return shell('rounds', view, `<a href="#rounds">← Today</a>${title('Assign today’s work', 'Assign a patient’s whole day, or single tasks. Assignees are notified.')}
      ${groups.map(({ p, items }) => `<div class="panel"><div class="row wrap" style="justify-content:space-between"><h2>${esc(p.display_name)}</h2><form data-rounds-form="assignDay" class="row wrap">${hidden('patient', p.id)}${hidden('day', range.today)}${select(`assignee#day-${p.id}`, 'Whole day to', options, '')}${button('Assign day', 'secondary small')}</form></div>
        <ul class="task-list">${items.map(o => `<li><div class="task-head">${pill(R.effectiveStatus(o, Date.now()))} <strong>${esc(view.tasks.find(t => t.id === o.task_id)?.title ?? 'Task')}</strong> <span class="small muted">${R.formatTime(o.due_start)} · ${o.assigned_to ? esc(memberName(view, o.assigned_to)) : 'Unassigned'}</span></div><form data-rounds-form="assignTask" class="row wrap">${hidden('occurrence', o.id)}${select(`assignee#${o.id}`, 'Assign to', options, o.assigned_to ?? '')}${button('Assign', 'secondary small')}</form></li>`).join('')}</ul></div>`).join('') || '<div class="panel"><p>No open work today.</p></div>'}`);
  }
  function remindersPage(view) {
    const items = view.reminders;
    return shell('rounds', view, `${title('Reminders', 'Due-soon, overdue and alert notices for you. They show the patient’s first name and task only.', items.some(r => !r.read_at) ? `<button class="btn secondary small" data-rounds-action="markRead">Mark all read</button>` : '')}
      <div class="panel"><ul class="plain-list">${items.map(r => `<li class="${r.read_at ? 'muted' : ''}">${r.alert_id ? `<a href="#rounds/alert/${r.alert_id}">${esc(r.title)}</a>` : r.patient_id ? `<a href="#rounds/stop/${r.patient_id}">${esc(r.title)}</a>` : esc(r.title)} <span class="tiny muted">${R.formatDay(r.created_at)} ${R.formatTime(r.created_at)}</span></li>`).join('') || '<li>No reminders.</li>'}</ul></div>`);
  }
  function noTeamPage() {
    return `<div class="rounds-app"><header class="rounds-top"><a class="rounds-brand" href="#home">Make A Tech <span>Care Rounds</span></a><div class="rounds-status">${statusBadge()}<button class="btn secondary small" data-account-action="signout">Sign out</button></div></header><main id="main" class="rounds-main">${notices()}<div class="panel"><h1>You’re not on a care team yet.</h1><p>An administrator creates care teams and adds caregivers. Once you are added, your rounds appear here.</p>${!online ? '<p>You are offline and no saved copy of a team is on this device.</p>' : ''}<a href="#client">Go to your account</a></div></main></div>`;
  }

  // -------------------------------------------------------------------------
  // Client (family) page and admin team setup
  // -------------------------------------------------------------------------
  function isCurrentFamily(visit) {
    return !!visit && visit === familyVisit && uid() === visit.userId && location.hash.slice(1) === visit.route;
  }
  const liveFamilyVisit = () => isCurrentFamily(familyVisit) && familyVisit.poll ? familyVisit : null;
  function stopFamilyUpdates() {
    const visit = familyVisit;
    familyVisit = null;
    if (!visit) return;
    clearInterval(visit.poll);
    clearTimeout(visit.refreshTimer);
    visit.controller?.abort();
    if (visit.channel) void client.removeChannel?.(visit.channel);
  }
  function loadFamily(visit) {
    if (visit.request) return visit.request;
    const controller = new AbortController();
    visit.controller = controller;
    const timeout = setTimeout(() => controller.abort(), visit.alertId ? 4000 : 10000);
    const bounded = query => query.abortSignal?.(controller.signal) ?? query;
    const query = client.from('emergency_alerts').select('*');
    const alerts = visit.alertId ? query.eq('id', visit.alertId) : query.order('raised_at', { ascending: false }).limit(20);
    visit.request = Promise.all([bounded(client.rpc('get_followed_patients')), bounded(alerts)]).then(([followed, alerts]) => {
      if (followed.error || alerts.error) throw new Error('Your linked patients and alerts could not be loaded.');
      if (isCurrentFamily(visit)) {
        visit.data = { followed: followed.data ?? [], alerts: alerts.data ?? [] };
        visit.stale = !online;
      }
    }).finally(() => {
      clearTimeout(timeout);
      visit.controller = null;
      visit.request = null;
      if (visit.refreshPending) {
        visit.refreshPending = false;
        scheduleFamilyRefresh(visit);
      }
    });
    return visit.request;
  }
  function scheduleFamilyRefresh(visit) {
    if (!isCurrentFamily(visit) || visit.refreshTimer) return;
    visit.refreshTimer = setTimeout(() => {
      visit.refreshTimer = null;
      void refreshFamily(visit);
    }, 150);
  }
  function subscribeFamily(visit) {
    if (!client.channel) return;
    const patients = [...new Set(visit.data.followed.map(f => f.patient_id).filter(R.isUuid))].sort();
    const filters = [visit.alertId ? `id=eq.${visit.alertId}` : `raised_by=eq.${visit.userId}`];
    if (!visit.alertId) for (let i = 0; i < patients.length; i += 100)
      filters.push(`patient_id=in.(${patients.slice(i, i + 100).join(',')})`);
    const key = filters.join('|');
    if (visit.channel && visit.filterKey === key) return;
    const previous = visit.channel;
    const ch = client.channel(`rounds-family-${++familyChannelId}`);
    visit.channel = ch;
    visit.filterKey = key;
    if (previous) void client.removeChannel?.(previous);
    for (const filter of filters) for (const event of ['INSERT', 'UPDATE']) {
      ch.on('postgres_changes', { event, schema: 'public', table: 'emergency_alerts', filter }, () => {
        if (visit.channel === ch) scheduleFamilyRefresh(visit);
      });
    }
    ch.subscribe(status => {
      if (!isCurrentFamily(visit) || visit.channel !== ch) return;
      if (status === 'SUBSCRIBED') scheduleFamilyRefresh(visit);
      if (status === 'CLOSED') visit.channel = null;
    });
  }
  async function refreshFamily(visit) {
    if (!isCurrentFamily(visit)) {
      if (visit === familyVisit) stopFamilyUpdates();
      return;
    }
    if (!online) return;
    if (visit.request) { visit.refreshPending = true; return; }
    try { await loadFamily(visit); } catch { visit.stale = true; }
    if (!isCurrentFamily(visit)) return;
    subscribeFamily(visit);
    updateFamilyPanels(visit);
  }

  function familySections(visit) {
    const { followed, alerts } = visit.data;
    const name = pid => followed.find(f => f.patient_id === pid)?.display_name;
    const connection = visit.stale ? '<p class="small muted">Alert updates are paused. Showing the last known status.</p>' : '';
    if (visit.alertId) {
      const a = alerts[0];
      return { connection, call: alertCall(a), heading: a ? alertHeading(a, name(a.patient_id) ?? 'Patient') : '<h1>Alert unavailable</h1>',
        message: a ? alertMessage(a) : '', details: a ? alertDetails(a) : '', actions: canCancelAlert(a) ? cancelAlertForm(a) : '' };
    }
    return { connection,
      patients: `<h2>Your family members</h2>${followed.length ? `<ul class="member-list">${followed.map(f => `<li><span><strong>${esc(f.display_name)}</strong> <span class="small muted">${esc(f.team_name)}</span></span><a class="btn danger small" href="#client/help/${f.patient_id}">Request help</a></li>`).join('')}</ul>` : '<p>No one is linked to your account yet. A care team lead can link your account to a patient.</p>'}<p class="small muted">If anyone is in danger, call 911 first.</p>`,
      alerts: alerts.length ? `<div class="panel"><h2>Your alerts</h2><ul class="plain-list">${alerts.map(a => `<li><a href="#client/alert/${a.id}">${esc(R.ALERT_KINDS[a.kind])} · ${esc(R.firstName(name(a.patient_id)))}</a> ${pill(a.status)} <span class="tiny muted">${R.formatDay(a.raised_at)} ${R.formatTime(a.raised_at)}</span></li>`).join('')}</ul></div>` : '',
    };
  }
  function updateFamilyPanels(visit) {
    const root = document.querySelector(`[data-family-view="${visit.id}"]`);
    if (!root) return false;
    // Keep profile and cancellation drafts outside the changing alert status.
    for (const [name, html] of Object.entries(familySections(visit))) {
      const panel = root.querySelector(`[data-family-section="${name}"]`);
      if (!panel || familyPanelHtml.get(panel) === html) continue;
      if (panel.innerHTML !== html) panel.innerHTML = html;
      familyPanelHtml.set(panel, html);
    }
    return true;
  }
  async function clientPage(route, wrap) {
    if (!userId || route !== location.hash.slice(1)) return '';
    const [, section, id] = route.split('/');
    if (!isCurrentFamily(familyVisit)) {
      stopFamilyUpdates();
      familyVisit = { id: ++familyVisitId, route, userId, alertId: section === 'alert' && R.isUuid(id) ? id.toLowerCase() : null };
    }
    const visit = familyVisit;
    try { await loadFamily(visit); } catch (failure) {
      if (!visit.data) throw failure;
      visit.stale = true;
    }
    if (!isCurrentFamily(visit)) return '';
    const patient = R.isUuid(id) && visit.data.followed.find(f => f.patient_id === id.toLowerCase());
    if (section === 'help' && patient) return wrap(helpPage(id, patient.display_name, 'client'), 'client');
    const panels = familySections(visit);
    const panel = (name, attrs = '') => `<div data-family-section="${name}" ${attrs}>${panels[name]}</div>`;
    const body = html => wrap(`<div data-family-view="${visit.id}">${html}</div>`, 'client');
    subscribeFamily(visit);
    visit.poll ??= setInterval(() => { if (!document.hidden) void refreshFamily(visit); }, visit.alertId ? 5000 : 15000);
    if (visit.alertId) return body(`<a href="#client">← Back</a>${panel('call')}${panel('connection', 'role="status"')}
      <div class="panel">${panel('heading')}${panel('message', 'role="status"')}${panel('details')}${panel('actions', 'class="stack"')}</div>`);
    const access = getAccess();
    return body(`<div class="portal-title"><div><div class="eyebrow">Family account</div><h1>Hello, ${esc(access?.full_name || 'there')}.</h1><p>Request help for a family member linked to your account.</p></div></div>
      ${panel('connection', 'role="status"')}<div class="dashboard-grid"><div>${panel('patients', 'class="panel"')}${panel('alerts')}</div>
      <div class="panel"><h2>Your profile</h2>${profileForm()}<a href="#recover">Request a password reset</a></div></div>`);
  }
  async function loadAdmin() {
    const [t, m, i] = await Promise.all([
      client.from('care_teams').select('*').order('name'),
      client.from('team_members').select('*').order('display_name'),
      client.from('team_invites').select('*').order('created_at'),
    ]);
    if (t.error || m.error || i.error) throw new Error('Care teams could not be loaded.');
    adminData = { teams: t.data ?? [], members: m.data ?? [], invites: i.data ?? [] };
  }
  async function adminTeamsPage(route, wrap) {
    await loadAdmin();
    const id = route.split('/')[2];
    if (route.startsWith('admin/team/') && R.isUuid(id)) {
      const team = adminData.teams.find(t => t.id === id);
      if (!team) return wrap('<div class="panel"><h1>Team not found</h1><a href="#admin/teams">All teams</a></div>', 'admin/teams');
      return wrap(`<a href="#admin/teams">← All care teams</a><div class="portal-title"><div><div class="eyebrow">Care team</div><h1>${esc(team.name)}</h1><p>${R.WORK_MODES[team.work_mode].label}: ${R.WORK_MODES[team.work_mode].summary}</p></div></div>
        <div class="dashboard-grid">${membersPanel(team, adminData.members.filter(m => m.team_id === id), adminData.invites.filter(i => i.team_id === id), true)}<div class="panel"><h2>Settings</h2>${teamSettingsForm(team)}<p class="small muted">The lead manages patients and tasks from Care Rounds. Administrators set up teams and members but do not see patient records.</p></div></div>`, 'admin/teams');
    }
    return wrap(`<div class="portal-title"><div><div class="eyebrow">Administrator</div><h1>Care teams</h1><p>Create a team, choose how it works, and name its lead.</p></div></div>
      <div class="dashboard-grid"><div class="panel table-panel"><h2>Teams</h2>${adminData.teams.length ? `<div class="table-wrap"><table><thead><tr><th>Team</th><th>Mode</th><th>Members</th><th></th></tr></thead><tbody>${adminData.teams.map(t => `<tr><td>${esc(t.name)}</td><td>${R.WORK_MODES[t.work_mode].label}</td><td>${adminData.members.filter(m => m.team_id === t.id).length}${adminData.invites.some(i => i.team_id === t.id) ? ' + invited' : ''}</td><td><a class="btn secondary small" href="#admin/team/${t.id}">Manage</a></td></tr>`).join('')}</tbody></table></div>` : '<p>No care teams yet.</p>'}</div>
      <div class="panel"><h2>New care team</h2>${teamSettingsForm(null, 'createTeam')}</div></div>`, 'admin/teams');
  }

  // -------------------------------------------------------------------------
  // Routing
  // -------------------------------------------------------------------------
  async function render(route, { wrap: outer }) {
    ensureUser();
    const wrap = (body, active) => outer(notices() + body, active);
    if (route.startsWith('admin/team')) return adminTeamsPage(route, wrap);
    if (route.startsWith('client')) return clientPage(route, wrap);
    await ensureTeamData();
    if (!snap) return noTeamPage();
    const view = currentView();
    const [, section, id, sub, subId] = route.split('/');
    if (!section) return todayPage(view);
    if (section === 'stop' && R.isUuid(id)) return stopPage(view, id);
    if (section === 'help' && R.isUuid(id)) { const p = view.patients.find(x => x.id === id); if (p) return helpPage(id, p.display_name, 'rounds', view); }
    if (section === 'alert' && R.isUuid(id)) { const a = view.alerts.find(x => x.id === id); if (a) return alertPage(a, { patientName: view.patients.find(p => p.id === a.patient_id)?.display_name, base: 'rounds', view }); }
    if (section === 'alerts') return alertsPage(view);
    if (section === 'chat') return chatPage(view, R.isUuid(id) ? id : null);
    if (section === 'team') return teamPage(view);
    if (section === 'patient' && (id === 'new' || R.isUuid(id))) return patientPage(view, id, sub === 'task' && R.isUuid(subId) ? subId : null);
    if (section === 'assign') return assignPage(view);
    if (section === 'reminders') return remindersPage(view);
    return todayPage(view);
  }
  function afterRender() {
    if (!isCurrentFamily(familyVisit)) stopFamilyUpdates();
    const family = liveFamilyVisit();
    if (family && !updateFamilyPanels(family)) stopFamilyUpdates();
    const form = document.querySelector('[data-rounds-form="saveTask"]');
    if (form) updatePreview(form);
    const stop = location.hash.match(/^#rounds\/stop\/([0-9a-f-]{36})$/i);
    if (stop && snap && mapboxToken) {
      const patient = snap.patients.find(p => p.id === stop[1]);
      const point = R.patientPoint(patient);
      const from = origin();
      if (point && from && !driveCache.has(`${from.lat.toFixed(3)},${from.lng.toFixed(3)}>${point.lat},${point.lng}`)) driveEstimate(point).then(quietRender);
    }
  }
  function updatePreview(form) {
    const target = form.querySelector('[data-task-preview]');
    if (!target) return;
    const data = new FormData(form);
    const { errors, value } = R.validateTask({ title: data.get('title') || 'Task', type: data.get('type'), priority: data.get('priority'), window_start: data.get('window_start'), window_minutes: Number(data.get('window_minutes')), repeat_days: data.getAll('repeat_days') });
    if (errors.length) { target.innerHTML = `<p class="small error">${errors.map(esc).join(' ')}</p>`; return; }
    const list = R.previewOccurrences(value, R.pacificDate(Date.now()), 7);
    target.innerHTML = `<strong class="small">Next 7 days (Pacific time)</strong><ul class="preview-list">${list.map(o => `<li>${R.formatDay(o.due_start)} · ${R.formatTime(o.due_start)}–${R.formatTime(o.due_end)}</li>`).join('') || '<li>No occurrences this week.</li>'}</ul>`;
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------
  const rpc = async (name, args) => {
    if (!online) throw new Error('You are offline. This change needs a connection.');
    const { data, error } = await client.rpc(name, args);
    if (error) throw new Error(isNetworkFailure(error) ? 'Connection lost. Please retry.' : error.message);
    return data;
  };
  const queued = async (kind, args, done) => {
    sync.add(kind, args);
    flash = online ? done : `${done} Saved on this device; it will sync when you reconnect.`;
    await flushAndRefresh();
  };
  const num = v => (v === '' || v == null ? null : Number(v));
  async function sendInvite(team, email) {
    const { data, error } = await client.functions.invoke('team-invitation', { body: { team_id: team, email } });
    if (error) { let detail; try { detail = await error.context?.json(); } catch { /* no body */ } throw new Error(detail?.error || 'The invitation email could not be sent. The invite is saved; try Send email again.'); }
    return data?.message ?? 'Invitation sent.';
  }
  const startPoint = city => R.CITY_CENTROIDS[city] ? { start_label: city, start_lat: R.CITY_CENTROIDS[city].lat, start_lng: R.CITY_CENTROIDS[city].lng } : { start_label: '', start_lat: null, start_lng: null };
  const forms = {
    switchTeam: async d => { teamId = d.team; store.savePreference(userId, 'team', teamId); snap = null; await ensureTeamData(true); },
    shift: async d => {
      const on = d.on === 'true';
      await rpc('set_shift', { team: teamId, on_shift: on });
      if (on) startGeo(); else stopGeo();
      flash = on ? 'Shift started.' : 'Shift ended. Your stored location was deleted.';
      await refresh();
    },
    complete: d => queued('complete', { occurrence: d.occurrence, device_time: new Date().toISOString(), note: d.note?.trim() || null }, 'Marked done.'),
    skip: d => queued('skip', { occurrence: d.occurrence, reason: d.reason.trim(), device_time: new Date().toISOString() }, 'Task skipped.'),
    claim: d => queued('claim', { occurrence: d.occurrence }, 'Task claimed.'),
    handoff: d => queued('handoff', { occurrence: d.occurrence, reason: d.reason.trim() }, 'Returned to the team.'),
    note: d => queued('note', { patient: d.patient, task: d.task || null, body: d.body.trim(), pinned: d.pinned === 'on' }, 'Note saved.'),
    editNote: async d => { await rpc('edit_note', { note: d.note, body: d.body.trim(), pinned: d.pinned === 'on' }); flash = 'Note updated. The earlier version is kept.'; await refresh(); },
    message: d => queued('message', { team: teamId, body: d.body.trim(), patient: d.patient || null, recipient: d.recipient || null, kind: 'text' }, 'Message sent.'),
    onMyWay: async d => {
      const patient = snap.patients.find(p => p.id === d.patient);
      const estimate = await driveEstimate(R.patientPoint(patient));
      const eta = estimate?.minutes != null ? `, about ${estimate.minutes} min${estimate.approx ? ' (approx.)' : ''}` : '';
      await queued('message', { team: teamId, body: `On my way to ${R.firstName(patient?.display_name)}${eta}.`, patient: d.patient, kind: 'on_my_way', drive_minutes: estimate?.minutes ?? null }, 'Your team has been told you are on the way.');
    },
    raise: async d => {
      const result = await rpc('raise_alert', { client_op_id: crypto.randomUUID(), patient: d.patient, kind: d.kind, details: d.details?.trim() ?? '' });
      flash = 'Alert sent. If anyone is in danger, call 911.';
      if (d.base === 'client') go(`client/alert/${result.alert_id}`); else { await refresh(); go(`rounds/alert/${result.alert_id}`); }
    },
    ackAlert: async d => {
      const estimate = await driveEstimate(R.patientPoint(snap.patients.find(p => p.id === d.patient)));
      await rpc('acknowledge_alert', { alert_id: d.alert, drive_minutes: estimate && !estimate.approx ? estimate.minutes : null });
      flash = 'You accepted. The team and the person who raised the alert can see you are on the way.'; await refresh();
    },
    arriveAlert: async d => { await rpc('arrive_alert', { alert_id: d.alert }); flash = 'Marked on scene.'; await refresh(); },
    resolveAlert: async d => { await rpc('resolve_alert', { alert_id: d.alert, outcome: d.outcome, outcome_note: d.outcome_note.trim() }); flash = 'Alert resolved.'; await refresh(); },
    cancelAlert: async d => { await rpc('cancel_alert', { alert_id: d.alert, reason: d.reason.trim() }); flash = 'Alert cancelled.'; if (!location.hash.startsWith('#client')) await refresh(); },
    assignAlert: async d => { await rpc('assign_alert', { alert_id: d.alert, responder: d.responder }); flash = 'Responder notified. They have 2 minutes to accept.'; await refresh(); },
    assignTask: async d => { if (!d.assignee) throw new Error('Choose a team member.'); await rpc('assign_task', { occurrence: d.occurrence, assignee: d.assignee }); flash = 'Assigned.'; await refresh(); },
    assignDay: async d => { if (!d.assignee) throw new Error('Choose a team member.'); const n = await rpc('assign_patient_day', { patient: d.patient, day: d.day, assignee: d.assignee }); flash = `${n} task${n === 1 ? '' : 's'} assigned.`; await refresh(); },
    saveTeam: async d => {
      await rpc('update_team', { team: d.team, name: d.name.trim(), work_mode: d.work_mode, check_in_min: Number(d.check_in_min), ...startPoint(d.start_city) });
      flash = 'Team saved.';
      if (location.hash.startsWith('#admin')) adminData = null; else await refresh();
    },
    createTeam: async d => {
      const result = await rpc('create_team', { name: d.name.trim(), work_mode: d.work_mode, check_in_min: Number(d.check_in_min), lead_email: d.lead_email.trim(), ...startPoint(d.start_city) });
      flash = result.lead === 'invited' ? `Team created. ${await sendInvite(result.team_id, d.lead_email.trim()).catch(e => e.message)}` : 'Team created and lead added.';
      go(`admin/team/${result.team_id}`);
    },
    invite: async d => {
      const status = await rpc('invite_team_member', { team: d.team, email: d.email.trim(), team_role: d.team_role || 'caregiver' });
      flash = status === 'invited' ? await sendInvite(d.team, d.email.trim()).catch(e => e.message) : status === 'already' ? 'Already on the team; role updated.' : 'Added to the team.';
      if (!location.hash.startsWith('#admin')) await refresh();
    },
    removeMember: async d => { await rpc('remove_team_member', { team: d.team, member: d.member }); flash = 'Removed. Their open tasks returned to the team.'; if (!location.hash.startsWith('#admin')) await refresh(); },
    cancelInvite: async d => { await rpc('cancel_team_invite', { team: d.team, email: d.email }); flash = 'Invitation cancelled.'; if (!location.hash.startsWith('#admin')) await refresh(); },
    savePatient: async d => {
      const id = await rpc('save_patient', { patient: d.patient || null, team: teamId, display_name: d.display_name.trim(), address: d.address.trim(), phone: d.phone.trim(), emergency_contact: d.emergency_contact.trim(), lat: num(d.lat), lng: num(d.lng), location_approx: num(d.lat) == null || num(d.lng) == null, check_in_interval_min: Number(d.check_in_interval_min), general_notes: d.general_notes });
      flash = 'Patient saved.'; await refresh(); go(`rounds/patient/${id}`);
    },
    addFollower: async d => { await rpc('add_patient_follower', { patient: d.patient, email: d.email.trim() }); flash = 'Family member linked.'; await refresh(); },
    saveTask: async (d, all) => {
      const { errors, value } = R.validateTask({ title: d.title, type: d.type, priority: d.priority, window_start: d.window_start, window_minutes: Number(d.window_minutes), repeat_days: all.getAll('repeat_days') });
      if (errors.length) throw new Error(errors.join(' '));
      await rpc('save_task', { task: d.task || null, patient: d.patient, type: value.type, title: value.title, priority: value.priority, window_start: value.window_start, window_minutes: value.window_minutes, repeat_days: value.repeat_days, note: d.note ?? '', active: d.active === 'on' });
      flash = d.task ? 'Task saved. Future occurrences were updated.' : 'Task added.'; await refresh(); go(`rounds/patient/${d.patient}`);
    },
  };
  const actions = {
    notifications: async () => { await Notification.requestPermission(); },
    markRead: async () => { await rpc('mark_reminders_read', { ids: snap.reminders.filter(r => !r.read_at).map(r => r.id) }); await refresh(); },
    sendInvite: async el => { flash = await sendInvite(el.dataset.team, el.dataset.email); },
  };
  async function run(control, work) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    flash = ''; flashError = ''; conflicts = [];
    try { await work(); } catch (failure) { flashError = failure.message || 'Something went wrong. Please try again.'; }
    finally { if (control) control.disabled = false; onUpdate({ quiet: true }); }
  }
  document.addEventListener('submit', event => {
    const form = event.target;
    if (!form.matches?.('[data-rounds-form]')) return;
    event.preventDefault();
    const handler = forms[form.dataset.roundsForm];
    if (!handler) return;
    const all = new FormData(form);
    run(form.querySelector('[type="submit"]'), () => handler(Object.fromEntries(all), all, form));
  });
  document.addEventListener('click', event => {
    const el = event.target.closest?.('[data-rounds-action]');
    if (!el) return;
    const handler = actions[el.dataset.roundsAction];
    if (handler) run(el, () => handler(el));
  });
  document.addEventListener('change', event => {
    if (event.target.matches?.('[data-autosubmit]')) event.target.form.requestSubmit();
    const form = event.target.closest?.('[data-rounds-form="saveTask"]');
    if (form) updatePreview(form);
  });
  document.addEventListener('input', event => {
    const form = event.target.closest?.('[data-rounds-form="saveTask"]');
    if (form) updatePreview(form);
  });

  return {
    handles: route => ROUTES.test(route),
    render,
    afterRender,
    hasTeam: async () => {
      ensureUser();
      if (!online) return (store.preference(userId, 'teams', []) ?? []).length > 0;
      const { data, error } = await client.rpc('get_my_teams');
      if (error) return (store.preference(userId, 'teams', []) ?? []).length > 0;
      teams = data ?? [];
      store.savePreference(userId, 'teams', teams);
      return teams.length > 0;
    },
    signOut() { teardown(); store.clearAll(); userId = null; snap = null; teams = null; },
    clearMessages() { flash = ''; flashError = ''; conflicts = []; },
  };
}
