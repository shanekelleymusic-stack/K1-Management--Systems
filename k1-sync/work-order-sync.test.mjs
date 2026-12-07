import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileWorkOrder } from './work-order-sync.mjs';

const id = 'TEST-RM-001';
const original = { id, title: 'Replace fixture', status: 'Open', notes: [] };
const snapshot = (payload, revision = 1) => ({ payload, revision });
const baseline = snapshot(original);
const plan = (local, cloud, base = baseline) => reconcileWorkOrder({ id, local, cloud, baseline: base });

test('new work order uploads once and can be downloaded on another device', () => {
  assert.equal(plan(original, null, null).action, 'insert');
  assert.equal(plan(original, baseline, null).action, 'acknowledge');
  assert.equal(plan(null, baseline, null).action, 'download');
});

test('offline edits sync using the baseline after session reload', () => {
  const restored = JSON.parse(JSON.stringify(baseline));
  const local = { ...original, notes: ['Fixture ordered'] };
  assert.deepEqual(plan(local, baseline, restored), { action: 'update', expected: baseline, payload: local });
  assert.equal(plan(original, snapshot(local, 2)).action, 'download');
});

test('a concurrent update merges separate fields against the latest revision', () => {
  const local = { ...original, notes: ['Fixture ordered'] };
  const cloud = snapshot({ ...original, status: 'In Progress' }, 2);
  assert.deepEqual(plan(local, cloud), { action: 'update', expected: cloud, payload: { ...local, status: 'In Progress' } });
});

test('two changes to the same field require review', () => {
  const local = { ...original, notes: ['Mac note'] };
  const cloud = snapshot({ ...original, notes: ['iPhone note'] }, 2);
  assert.deepEqual(plan(local, cloud), { action: 'conflict', reason: 'concurrent-edits', fields: ['notes'] });
});

test('unrelated revisions and absent records never trigger overwrites', () => {
  assert.equal(plan(original, snapshot({ ...original, status: 'Closed' })).reason, 'invalid-cloud-history');
  assert.equal(plan(original, snapshot({ ...original, status: 'Closed' }, 2), null).reason, 'no-common-baseline');
  assert.equal(plan(original, null).reason, 'cloud-missing');
  assert.equal(plan(null, baseline).reason, 'device-missing');
});

test('a device missing a baseline can safely receive strictly appended cloud notes', () => {
  const local = { ...original, notes: ['Mac note'] };
  const cloud = snapshot({ ...original, notes: ['Mac note', 'iPhone note'] }, 2);
  assert.deepEqual(plan(local, cloud, null), { action: 'download', cloud });
  assert.equal(plan({ ...local, status: 'Closed' }, cloud, null).reason, 'no-common-baseline');
  assert.equal(plan({ ...local, notes: ['Other Mac note'] }, cloud, null).reason, 'no-common-baseline');
  assert.equal(plan(cloud.payload, snapshot(local), null).reason, 'no-common-baseline');
});
