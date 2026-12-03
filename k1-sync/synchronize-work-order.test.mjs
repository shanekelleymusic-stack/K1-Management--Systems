import test from 'node:test';
import assert from 'node:assert/strict';
import { synchronizeWorkOrder } from './synchronize-work-order.mjs';

test('a rejected stale write is re-read and re-planned against the latest cloud revision', async () => {
  const id = 'TEST-RM-001';
  const payload = { id, title: 'Fixture', status: 'Open', notes: [] };
  const baseline = { revision: 1, payload };
  const snapshot = { baseline, local: { ...payload, notes: ['Ordered part'] } };
  let cloud = baseline;
  const revisions = [];
  const result = await synchronizeWorkOrder(id, {
    device: {
      read: async () => snapshot,
      isCurrent: async () => true,
      acceptWrite: async () => true
    },
    server: {
      read: async () => cloud,
      write: async (_id, next, expected) => {
        revisions.push(expected.revision);
        if (revisions.length === 1) {
          cloud = { revision: 2, payload: { ...payload, status: 'In Progress' } };
          return null;
        }
        return { revision: 3, payload: next };
      }
    }
  });
  assert.deepEqual(revisions, [1, 2]);
  assert.equal(result.cloud.payload.status, 'In Progress');
  assert.deepEqual(result.cloud.payload.notes, ['Ordered part']);
});
