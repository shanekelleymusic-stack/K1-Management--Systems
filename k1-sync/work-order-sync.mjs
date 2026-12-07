// Decide a single work order's next sync action from its last verified cloud
// revision, current device copy, and latest cloud row. The caller commits writes
// conditionally against the returned cloud revision and re-reads on rejection.
const missing = Symbol('missing field');

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  }
  return value;
}

function equal(left, right) {
  if (left === missing || right === missing) return left === right;
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

function field(record, key) {
  return Object.hasOwn(record, key) ? record[key] : missing;
}

function cloudOnlyAppendedNotes(local, cloud) {
  const { notes: deviceNotes, ...deviceFields } = local;
  const { notes: cloudNotes, ...cloudFields } = cloud;
  return Array.isArray(deviceNotes) && Array.isArray(cloudNotes) &&
    deviceNotes.length < cloudNotes.length &&
    cloudNotes.every(note => typeof note === 'string') &&
    deviceNotes.every((note, index) => note === cloudNotes[index]) &&
    equal(deviceFields, cloudFields);
}

export function reconcileWorkOrder({ id, baseline, local, cloud }) {
  for (const row of [baseline, cloud]) {
    if (row && (!Number.isSafeInteger(row.revision) || row.revision < 1 || row.payload?.id !== id)) {
      throw new Error('Invalid work-order snapshot');
    }
  }
  if (local && local.id !== id) throw new Error('Invalid device work order');

  // An absent device copy is not a deletion instruction. An absent cloud copy
  // with a baseline must be reviewed before it can be recreated.
  if (!cloud) {
    if (baseline) return { action: 'conflict', reason: 'cloud-missing' };
    return local ? { action: 'insert', payload: local } : { action: 'none' };
  }
  if (baseline && (cloud.revision < baseline.revision ||
      (cloud.revision === baseline.revision && !equal(cloud.payload, baseline.payload)))) {
    return { action: 'conflict', reason: 'invalid-cloud-history' };
  }
  if (!local) {
    return baseline ? { action: 'conflict', reason: 'device-missing' } :
      { action: 'download', cloud };
  }
  if (equal(local, cloud.payload)) return { action: 'acknowledge', cloud };
  if (!baseline) {
    if (cloudOnlyAppendedNotes(local, cloud.payload)) return { action: 'download', cloud };
    return { action: 'conflict', reason: 'no-common-baseline' };
  }

  const keys = new Set([...Object.keys(baseline.payload), ...Object.keys(local), ...Object.keys(cloud.payload)]);
  const entries = [];
  const conflicts = [];
  for (const key of keys) {
    const previous = field(baseline.payload, key);
    const device = field(local, key);
    const remote = field(cloud.payload, key);
    if (!equal(device, remote) && !equal(device, previous) && !equal(remote, previous)) {
      conflicts.push(key);
      continue;
    }
    const value = equal(device, previous) ? remote : device;
    if (value !== missing) entries.push([key, value]);
  }
  if (conflicts.length) return { action: 'conflict', reason: 'concurrent-edits', fields: conflicts };
  const payload = Object.fromEntries(entries);
  return equal(payload, cloud.payload) ? { action: 'download', cloud } : {
    action: 'update', expected: cloud, payload
  };
}
