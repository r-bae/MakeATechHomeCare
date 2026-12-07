// Offline cache and pending-operation queue for Care Rounds (UC-35, NFR-04).
// The last team snapshot and the queue live in this browser's localStorage so
// rounds open and tasks can be completed without a connection. Everything is
// cleared on sign-out; use fictional data only (A-10).
import { enqueue } from './rules.js';

const prefix = 'mat.rounds.';
const read = (storage, key, fallback) => {
  try { const raw = storage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
};

export function createStore(storage = globalThis.localStorage) {
  const write = (key, value) => { try { storage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ } };
  return {
    snapshot: (user, team) => read(storage, `${prefix}${user}.snap.${team}`, null),
    saveSnapshot: (user, team, snapshot) => write(`${prefix}${user}.snap.${team}`, snapshot),
    queue: user => read(storage, `${prefix}${user}.queue`, []),
    saveQueue(user, queue) {
      try {
        storage.setItem(`${prefix}${user}.queue`, JSON.stringify(queue));
      } catch (cause) {
        throw new Error('Could not save your change on this device. Check browser storage and try again.', { cause });
      }
    },
    preference: (user, name, fallback = null) => read(storage, `${prefix}${user}.pref.${name}`, fallback),
    savePreference: (user, name, value) => write(`${prefix}${user}.pref.${name}`, value),
    clearAll() {
      const keys = [];
      for (let i = 0; i < storage.length; i += 1) { const key = storage.key(i); if (key?.startsWith(prefix)) keys.push(key); }
      keys.forEach(key => storage.removeItem(key));
    },
  };
}

const RPC = {
  complete: ['complete_task', a => ({ occurrence: a.occurrence, device_time: a.device_time, note: a.note ?? null })],
  skip: ['skip_task', a => ({ occurrence: a.occurrence, reason: a.reason, device_time: a.device_time ?? null })],
  claim: ['claim_task', a => ({ occurrence: a.occurrence })],
  handoff: ['hand_off_task', a => ({ occurrence: a.occurrence, reason: a.reason })],
  note: ['add_note', a => ({ patient: a.patient, task: a.task ?? null, body: a.body, pinned: !!a.pinned })],
  message: ['send_message', a => ({ team: a.team, body: a.body, patient: a.patient ?? null, recipient: a.recipient ?? null, kind: a.kind ?? 'text', drive_minutes: a.drive_minutes ?? null })],
};

/** A network failure leaves the operation queued; a server refusal removes it and reports why. */
export const isNetworkFailure = failure => !failure?.code && /fetch|network|load failed|timeout/i.test(String(failure?.message ?? ''));

export function createSync({ client, store, userId, onSettled }) {
  let running = null;
  const add = (kind, args) => {
    const op = { client_op_id: crypto.randomUUID(), kind, args, created_at: new Date().toISOString() };
    store.saveQueue(userId, enqueue(store.queue(userId), op));
    return op;
  };
  async function flushOnce() {
    const results = { applied: 0, conflicts: [], failures: [] };
    for (const op of store.queue(userId)) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
      const [name, shape] = RPC[op.kind] ?? [];
      if (!name) { store.saveQueue(userId, store.queue(userId).filter(q => q.client_op_id !== op.client_op_id)); continue; }
      const { data, error } = await client.rpc(name, { client_op_id: op.client_op_id, ...shape(op.args) });
      if (error && isNetworkFailure(error)) break;
      store.saveQueue(userId, store.queue(userId).filter(q => q.client_op_id !== op.client_op_id));
      if (error) results.failures.push({ op, message: error.message });
      else if (data?.status === 409) results.conflicts.push({ op, by: data.by, at: data.at, status: data.occurrence_status });
      else results.applied += 1;
    }
    return results;
  }
  return {
    add,
    pending: () => store.queue(userId),
    flush() {
      running ??= flushOnce().then(result => { running = null; onSettled?.(result); return result; }, failure => { running = null; throw failure; });
      return running;
    },
  };
}
