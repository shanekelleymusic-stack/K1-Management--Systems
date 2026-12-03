import { synchronizeWorkOrder } from './k1-sync/synchronize-work-order.mjs';

const storage = localStorage;
const venueLabel = 'Boeing Center at Tech Port — San Antonio';
let running = false;
let timer;

function status(message) {
  document.getElementById('k1WorkOrderSyncStatus').textContent = message;
}

function canRun() {
  return k1CloudAccessToken && k1CloudUserId && navigator.onLine && !document.hidden &&
    document.getElementById('venueSelect').value === venueLabel &&
    !k1Pilot26 && !k1Pilot26Busy && !k1Recovery27Busy &&
    k1Auto23Timer === null && !k1Auto23Busy && k1Sync22Timer === null;
}

function currentWorkOrders() {
  const raw = storage.getItem('k1_workorders');
  if (!raw) throw Error('No saved work orders on this device');
  const list = JSON.parse(raw);
  if (k1WOCanonical(list) !== k1WOCanonical(workOrders)) {
    throw Error('Work orders changed in another tab. Reopen K1 to sync.');
  }
  return { raw, list };
}

function saveLocally(list) {
  storage.setItem('k1_workorders', JSON.stringify(list));
  workOrders = list;
  const screen = document.querySelector('.screen.active')?.id;
  if (screen === 'home') renderHome();
  if (screen === 'workorders') renderWOList();
}

async function sync() {
  if (running || !canRun()) return;
  running = true;
  const user = k1CloudUserId;
  const token = k1CloudAccessToken;
  const guard = () => {
    if (!canRun() || k1CloudUserId !== user || k1CloudAccessToken !== token) {
      throw Error('Sync paused. K1 will retry.');
    }
  };
  const request = async (path, options) => {
    guard();
    const result = await k1WORequest(path, options);
    guard();
    return result;
  };
  try {
    const venues = await request('/rest/v1/k1_venues?select=id,name&name=eq.Boeing%20Center%20at%20Tech%20Port');
    if (venues.length !== 1) throw Error('Venue unavailable for sync');
    const venue = venues[0].id;
    const rpc = (name, body) => request('/rest/v1/rpc/' + name, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    if (await rpc('k1_work_order_sync_ready', { p_venue_id: venue }) !== true) {
      throw Error('Work order sync unavailable for this account');
    }
    const path = '/rest/v1/k1_records?select=record_id,payload,revision&dataset=eq.k1_workorders&venue_id=eq.' + encodeURIComponent(venue);
    const cloudRows = new Map();
    for (let offset = 0; ; offset += 200) {
      const page = await request(path + '&order=record_id&limit=200&offset=' + offset);
      for (const row of page) cloudRows.set(row.record_id, row);
      if (page.length < 200) break;
    }
    const prefix = 'k1_work_order_sync:' + JSON.stringify([user, venue]) + ':';
    const conflicts = [];
    let pending = false;
    for (const id of new Set([...cloudRows.keys(), ...currentWorkOrders().list.map(work => work.id)])) {
      const key = prefix + id;
      const baseline = JSON.parse(storage.getItem(key));
      // Keep legacy local-only records out of the automatic import. A normal
      // save explicitly queues them. Never upload unsaved demo records.
      if (!baseline && !cloudRows.has(id) && storage.getItem('k1_work_order_queue:' + user + ':' + id) !== '1') continue;
      const device = {
        async read() {
          const { raw, list } = currentWorkOrders();
          return { raw, local: list.find(work => work.id === id), baseline: JSON.parse(storage.getItem(key)) };
        },
        async isCurrent(_, snapshot) {
          guard();
          return storage.getItem('k1_workorders') === snapshot.raw;
        },
        async apply(_, snapshot, cloud) {
          guard();
          const { raw, list } = currentWorkOrders();
          if (raw !== snapshot.raw) return false;
          if (k1WOCanonical(snapshot.local) !== k1WOCanonical(cloud.payload)) {
            // An open detail form may contain edits that have not been saved.
            if (!['home', 'workorders'].includes(document.querySelector('.screen.active')?.id)) return false;
            saveLocally(snapshot.local ? list.map(work => work.id === id ? cloud.payload : work) : [cloud.payload, ...list]);
          }
          storage.setItem(key, JSON.stringify(cloud));
          storage.removeItem('k1_work_order_queue:' + user + ':' + id);
          return true;
        },
        async acceptWrite(_, snapshot, saved) {
          return this.apply(id, snapshot, saved);
        }
      };
      let firstRead = true;
      const server = {
        async read() {
          if (firstRead && cloudRows.has(id)) {
            firstRead = false;
            return cloudRows.get(id);
          }
          const rows = await request(path + '&record_id=eq.' + encodeURIComponent(id) + '&limit=2');
          if (rows.length > 1) throw Error('Duplicate cloud work order ' + id);
          return rows[0] || null;
        },
        async write(_, payload, expected) {
          const saved = await rpc('k1_write_work_order', {
            p_venue_id: venue, p_record_id: id, p_expected_revision: expected?.revision ?? null,
            p_expected_payload: expected?.payload ?? null, p_payload: payload
          });
          return saved || null;
        }
      };
      const result = await synchronizeWorkOrder(id, { device, server });
      if (result.action === 'conflict') conflicts.push(id);
      if (result.action === 'retry') pending = true;
    }
    status(conflicts.length ? 'Work orders need review: ' + conflicts.join(', ') : pending ? 'Updates pending. Return to the work order list to receive them.' : 'Work order sync connected');
  } catch (error) {
    status(error.message.includes('k1_work_order_sync_ready') ? 'Work order sync awaiting database update' : error.message);
  } finally {
    running = false;
  }
}

window.k1QueueWorkOrderSync = previous => {
  if (k1CloudUserId && document.getElementById('venueSelect').value === venueLabel) {
    const old = new Map(JSON.parse(previous || '[]').map(work => [work.id, work]));
    for (const work of workOrders) {
      if (k1WOCanonical(old.get(work.id)) !== k1WOCanonical(work)) {
        storage.setItem('k1_work_order_queue:' + k1CloudUserId + ':' + work.id, '1');
      }
    }
  }
  clearTimeout(timer);
  timer = setTimeout(sync, 250);
};
window.addEventListener('online', sync);
document.addEventListener('visibilitychange', sync);
setInterval(sync, 10000);
sync();
