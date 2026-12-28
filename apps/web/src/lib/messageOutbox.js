const DATABASE = 'virexo-message-outbox';
const STORE = 'pending-text-messages';
const LIMIT = 100;

function openOutbox(factory = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    if (!factory) {
      reject(new Error('Offline message storage is not available.'));
      return;
    }
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: ['accountId', 'idempotencyKey'] });
      store.createIndex('byAccount', 'accountId');
      store.createIndex('byConversation', ['accountId', 'conversationId']);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(mode, run) {
  const database = await openOutbox();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      let result;
      let failure;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(failure || transaction.error || new Error('Offline message storage was interrupted.'));
      const saveResult = (value) => { result = value; };
      const abort = (error) => { failure = error; transaction.abort(); };
      try {
        run(transaction.objectStore(STORE), saveResult, abort);
      } catch (error) {
        abort(error);
      }
    });
  } finally {
    database.close();
  }
}

function assertId(id) {
  if (typeof id !== 'string' || !id || id.length > 100) throw new TypeError('Invalid offline message scope.');
}

export async function queueTextMessage(accountId, { conversationId, idempotencyKey, content, replyTo, attachments }) {
  [accountId, conversationId, idempotencyKey].forEach(assertId);
  if (replyTo != null) assertId(replyTo);
  if (typeof content !== 'string' || !content.trim() || content.length > 2000 || attachments?.length) {
    throw new TypeError('Only text messages can be queued offline.');
  }
  const entry = { accountId, conversationId, idempotencyKey, content, replyTo: replyTo ?? null, queuedAt: Date.now() };
  return transact('readwrite', (store, setResult, abort) => {
    const count = store.index('byAccount').count(accountId);
    count.onsuccess = () => {
      if (count.result >= LIMIT) {
        abort(new Error('The offline queue is full. Reconnect before adding more messages.'));
        return;
      }
      store.add(entry);
      setResult(entry);
    };
  });
}

export async function listQueuedTexts(accountId, conversationId) {
  assertId(accountId);
  if (conversationId != null) assertId(conversationId);
  return transact('readonly', (store, setResult) => {
    const request = conversationId == null
      ? store.index('byAccount').getAll(accountId)
      : store.index('byConversation').getAll([accountId, conversationId]);
    request.onsuccess = () => setResult(request.result.sort((left, right) =>
      left.queuedAt - right.queuedAt || (left.idempotencyKey < right.idempotencyKey ? -1 : 1)
    ));
  });
}

export async function removeQueuedText(accountId, idempotencyKey) {
  [accountId, idempotencyKey].forEach(assertId);
  return transact('readwrite', (store) => store.delete([accountId, idempotencyKey]));
}

export async function clearAccountOutbox(accountId, queuedThrough = Infinity) {
  assertId(accountId);
  return transact('readwrite', (store) => {
    const request = store.index('byAccount').openCursor(accountId);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.queuedAt <= queuedThrough) cursor.delete();
      cursor.continue();
    };
  });
}

export async function countAccountOutbox(accountId) {
  assertId(accountId);
  return transact('readonly', (store, setResult) => {
    const request = store.index('byAccount').count(accountId);
    request.onsuccess = () => setResult(request.result);
  });
}
