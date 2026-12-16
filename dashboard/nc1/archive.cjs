const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { MongoClient } = require('mongodb');
const { normalize } = require('./records.cjs');
const { historyResponse } = require('../nc2/history.cjs');

const MAX_PENDING = 2000;
const BATCH_SIZE = 25;
const FILE_PATTERN = /^\d{13}-[0-9a-f-]{36}\.json$/;

function stableRecordId(record) {
  if (!record.bootId) return null;
  const key = [record.deviceId, record.bootId];
  if (record.kind === 'security' && record.snapshot && record.missedMotionCount) {
    key.push(record.missedMotionCount);
  } else if (record.kind === 'environment' || record.kind === 'sensing') {
    key.push(record.kind, record.seq);
  } else {
    return null;
  }
  const digest = createHash('sha256').update(JSON.stringify(key)).digest('hex');
  return [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16),
    digest.slice(16, 20), digest.slice(20, 32)].join('-');
}

function createArchive({ uri, database, directory }) {
  const pending = new Set();
  let client;
  let collection;
  let initialization;
  let activeFlush;
  let saved = 0;
  let lastSavedAt = null;
  let databaseError = null;
  let invalidFiles = 0;

  if (uri) {
    try {
      if (!/^[a-z0-9_-]+$/i.test(database)) throw new Error('invalid database');
      client = new MongoClient(uri, {
        serverSelectionTimeoutMS: 3500, waitQueueTimeoutMS: 2500, socketTimeoutMS: 6500, maxPoolSize: 3
      });
      collection = client.db(database).collection('device_history');
    } catch {
      databaseError = 'invalid-config';
    }
  }

  function snapshot() {
    return { enabled: Boolean(collection), pending: pending.size, saved, lastSavedAt, databaseError, invalidFiles };
  }

  function initialize() {
    initialization ??= (async () => {
      await fs.mkdir(directory, { recursive: true });
      for (const entry of (await fs.readdir(directory)).sort()) {
        if (FILE_PATTERN.test(entry)) pending.add(entry);
        if (entry.endsWith('.json.invalid')) invalidFiles++;
      }
    })().catch(error => {
      initialization = undefined;
      throw error;
    });
    return initialization;
  }

  async function enqueue(record) {
    await initialize();
    const stableId = stableRecordId(record);
    if (stableId && [...pending].some(name => name.endsWith(`-${stableId}.json`))) return;
    if (pending.size >= MAX_PENDING) throw new Error('queue-full');

    const document = { ...record, _id: stableId || randomUUID() };
    const name = `${Date.now()}-${document._id}.json`;
    const target = path.join(directory, name);
    const partial = `${target}.tmp`;
    // Reserve capacity before the first write so overlapping messages share the same limit.
    pending.add(name);
    try {
      await fs.writeFile(partial, JSON.stringify(document), { flag: 'wx', flush: true, mode: 0o600 });
      await fs.rename(partial, target);
    } catch (error) {
      pending.delete(name);
      await fs.rm(partial, { force: true }).catch(() => {});
      throw error;
    }
  }

  async function writeBatch() {
    await initialize();
    for (const name of [...pending].slice(0, BATCH_SIZE)) {
      const file = path.join(directory, name);
      let serialized;
      try {
        serialized = await fs.readFile(file, 'utf8');
      } catch (error) {
        // The next flush can pick up a message whose atomic rename is still in progress.
        if (error.code === 'ENOENT') continue;
        throw error;
      }
      let record;
      try {
        const staged = JSON.parse(serialized);
        const recordedAt = new Date(staged.recordedAt);
        const expectedId = name.slice(14, -5);
        record = normalize({ topic: staged.topic, payload: staged }, recordedAt);
        if (!record || staged._id !== expectedId || typeof staged.recordedAt !== 'string' ||
            !Number.isFinite(recordedAt.getTime())) throw new Error('invalid record');
        record._id = expectedId;
      } catch {
        await fs.rename(file, `${file}.invalid`);
        pending.delete(name);
        invalidFiles++;
        continue;
      }

      let result;
      try {
        result = await collection.updateOne({ _id: record._id }, { $setOnInsert: record },
          { upsert: true, writeConcern: { w: 'majority' } });
        if (!result.acknowledged) throw new Error('unacknowledged');
      } catch (error) {
        databaseError = [13, 18, 8000].includes(error.code) ? 'access' : 'write-failed';
        break;
      }

      await fs.unlink(file);
      pending.delete(name);
      if (result.upsertedCount) {
        saved++;
        lastSavedAt = new Date().toISOString();
      }
      databaseError = null;
    }
    return snapshot();
  }

  async function flush() {
    if (!collection) {
      await initialize();
      return snapshot();
    }
    activeFlush ??= writeBatch().finally(() => { activeFlush = undefined; });
    return activeFlush;
  }

  return { enqueue, flush, history: query => historyResponse(collection, query), close: () => client?.close() };
}

module.exports = { createArchive };
