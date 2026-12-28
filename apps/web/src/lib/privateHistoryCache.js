const DB = 'virexo-text-history';
const KEYS = 'keys';
const HISTORY = 'history';
const TTL = 12 * 60 * 60 * 1000;
const MAX_ROOMS = 10;
const MAX_MESSAGES = 30;
const scopeId = (id) => typeof id === 'string' && /^[a-z0-9_-]{1,100}$/i.test(id);
const encode = (value) => new TextEncoder().encode(value);
const associatedData = ({ accountId, roomId, observedAt, expiresAt, keyId }) =>
  encode(JSON.stringify([accountId, roomId, observedAt, expiresAt, keyId]));

function openCache() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB || !globalThis.crypto?.subtle) {
      reject(new Error('Local private history storage is unavailable.'));
      return;
    }
    const request = globalThis.indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore(KEYS, { keyPath: 'accountId' });
      const history = database.createObjectStore(HISTORY, { keyPath: ['accountId', 'roomId'] });
      history.createIndex('byAccount', 'accountId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withCache(stores, mode, operation) {
  const database = await openCache();
  try {
    return await new Promise((resolve, reject) => {
      const tx = database.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error || new Error('Local history transaction aborted.'));
      operation(tx, (value) => { result = value; });
    });
  } finally {
    database.close();
  }
}

function getKey(accountId) {
  return withCache([KEYS], 'readonly', (tx, save) => {
    const request = tx.objectStore(KEYS).get(accountId);
    request.onsuccess = () => save(request.result);
  });
}

async function ensureKey(accountId, stillAuthorized) {
  const existing = await getKey(accountId);
  if (existing || !stillAuthorized()) return existing;
  const key = await globalThis.crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const candidate = { accountId, keyId: globalThis.crypto.randomUUID(), key };
  return withCache([KEYS], 'readwrite', (tx, save) => {
    const store = tx.objectStore(KEYS);
    const request = store.get(accountId);
    request.onsuccess = () => {
      if (request.result || !stillAuthorized()) return save(request.result);
      store.add(candidate);
      save(candidate);
    };
  });
}

function approvedTextRows(roomId, rows) {
  return rows.filter((row) => row?.conversationId === roomId && scopeId(row.id) && scopeId(row.senderId)
    && typeof row.createdAt === 'string' && Number.isFinite(Date.parse(row.createdAt))
    && typeof row.content === 'string' && row.content.length <= 2000)
    .slice(-MAX_MESSAGES)
    .map((row) => ({
      id: row.id, conversationId: roomId, senderId: row.senderId, createdAt: row.createdAt,
      content: row.isDeleted ? '' : row.content, isDeleted: row.isDeleted === true, isEdited: row.isEdited === true,
      sender: { id: row.senderId, username: String(row.sender?.username ?? '').slice(0, 40), displayName: String(row.sender?.displayName ?? '').slice(0, 90) },
      attachments: [],
    }));
}

export async function savePrivateTextHistory({ accountId, roomId, rows, observedAt = Date.now(), stillAuthorized }) {
  if (!scopeId(accountId) || !scopeId(roomId) || !Array.isArray(rows) || !Number.isFinite(observedAt)
    || observedAt <= 0 || observedAt > Date.now() || !stillAuthorized?.()) return false;
  const row = await ensureKey(accountId, stillAuthorized);
  if (!row || !stillAuthorized()) return false;
  const record = { accountId, roomId, observedAt, expiresAt: observedAt + TTL, keyId: row.keyId };
  const nonce = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, additionalData: associatedData(record) },
    row.key,
    encode(JSON.stringify(approvedTextRows(roomId, rows))),
  );
  if (!stillAuthorized()) return false;

  return withCache([KEYS, HISTORY], 'readwrite', (tx, save) => {
    const history = tx.objectStore(HISTORY);
    const keyRequest = tx.objectStore(KEYS).get(accountId);
    keyRequest.onsuccess = () => {
      if (keyRequest.result?.keyId !== record.keyId || !stillAuthorized()) return save(false);
      const current = history.get([accountId, roomId]);
      current.onsuccess = () => {
        if (!stillAuthorized() || current.result?.observedAt >= observedAt) return save(false);
        history.put({ ...record, nonce, ciphertext });
        const rooms = history.index('byAccount').getAll(accountId);
        rooms.onsuccess = () => {
          rooms.result.sort((a, b) => b.observedAt - a.observedAt || a.roomId.localeCompare(b.roomId));
          for (const [index, item] of rooms.result.entries()) {
            if (index >= MAX_ROOMS || item.expiresAt <= Date.now()) history.delete([accountId, item.roomId]);
          }
          save(true);
        };
      };
    };
  });
}

export async function readPrivateTextHistory({ accountId, roomId, stillAuthorized, now = Date.now() }) {
  if (!scopeId(accountId) || !scopeId(roomId) || !stillAuthorized?.()) return null;
  const snapshot = await withCache([KEYS, HISTORY], 'readonly', (tx, save) => {
    const cached = tx.objectStore(HISTORY).get([accountId, roomId]);
    const key = tx.objectStore(KEYS).get(accountId);
    key.onsuccess = () => save({ cached: cached.result, row: key.result });
  });
  const { cached, row } = snapshot;
  if (!cached?.ciphertext || !row || row.keyId !== cached.keyId || cached.expiresAt <= now || !stillAuthorized()) return null;
  try {
    const bytes = await globalThis.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: cached.nonce, additionalData: associatedData(cached) }, row.key, cached.ciphertext,
    );
    if (!stillAuthorized()) return null;
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

export function clearAccountPrivateHistory(accountId) {
  if (!scopeId(accountId)) return Promise.resolve();
  return withCache([KEYS, HISTORY], 'readwrite', (tx) => {
    tx.objectStore(KEYS).delete(accountId);
    const history = tx.objectStore(HISTORY);
    const request = history.index('byAccount').openKeyCursor(accountId);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      history.delete(cursor.primaryKey);
      cursor.continue();
    };
  });
}

export function revokePrivateTextHistory({ accountId, roomId, observedAt = Date.now() }) {
  if (!scopeId(accountId) || !scopeId(roomId)) return Promise.resolve();
  return withCache([HISTORY], 'readwrite', (tx) => {
    tx.objectStore(HISTORY).put({ accountId, roomId, observedAt, expiresAt: observedAt + TTL });
  });
}
