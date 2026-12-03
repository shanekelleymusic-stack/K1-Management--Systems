import { reconcileWorkOrder } from './work-order-sync.mjs';

// Re-read the device copy and cloud revision on each attempt. The storage
// adapter must apply changes only if the device snapshot still matches.
export async function synchronizeWorkOrder(id, { device, server }, maxAttempts = 3) {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const snapshot = await device.read(id);
    const cloud = await server.read(id);
    const decision = reconcileWorkOrder({ id, ...snapshot, cloud });

    if (decision.action === 'conflict' || decision.action === 'none') return decision;

    if (decision.action === 'insert' || decision.action === 'update') {
      // A newer local edit can wait for the next iteration. Never send a
      // snapshot that is already stale before the network request starts.
      if (!await device.isCurrent(id, snapshot)) continue;
      const saved = await server.write(id, decision.payload, decision.expected ?? null);
      if (!saved) continue;

      // Record the verified cloud baseline even if another local edit arrived
      // during the request. That edit remains queued against the new revision.
      if (await device.acceptWrite(id, snapshot, saved)) return { action: decision.action, cloud: saved };
      continue;
    }

    if (await device.apply(id, snapshot, decision.cloud)) return decision;
  }
  return { action: 'retry' };
}
