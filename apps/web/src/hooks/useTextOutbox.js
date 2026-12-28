import { useCallback, useEffect, useState } from 'react';
import { sendMessageRequest } from '../api/messageApi';
import { listQueuedTexts, queueTextMessage, removeQueuedText } from '../lib/messageOutbox';
import { useAuthStore } from '../store/useAuthStore';

const EMPTY = Object.freeze([]);
const RETRY_DELAYS = [1500, 4000, 12000];

export function useTextOutbox({ accountId, conversationId, online, ready, onSent, onError }) {
  const [rows, setRows] = useState(null);
  const [revision, setRevision] = useState(0);

  const queue = useCallback(async (payload) => {
    if (!accountId || !ready) throw new Error('Open an available conversation first.');
    if (useAuthStore.getState().user?.id !== accountId) throw new Error('Sign in to queue this message.');
    await queueTextMessage(accountId, payload);
    setRevision((version) => version + 1);
  }, [accountId, ready]);

  useEffect(() => {
    if (!accountId || !conversationId || !ready) return;
    const controller = new AbortController();
    let timer;
    let retries = 0;
    const active = () => !controller.signal.aborted && useAuthStore.getState().user?.id === accountId;
    const publish = (items) => {
      if (active()) setRows({ accountId, conversationId, items });
    };

    async function sync() {
      let queueEntries;
      try {
        queueEntries = await listQueuedTexts(accountId, conversationId);
      } catch {
        // Some browsers restrict IndexedDB. Keep normal, online sends usable.
        return;
      }
      if (!active()) return;
      publish(queueEntries);
      if (!online) return;
      for (const entry of queueEntries) {
        if (!active()) return;
        const token = useAuthStore.getState().accessToken;
        if (!token) return;
        const { conversationId: room, idempotencyKey, content, replyTo } = entry;
        try {
          const { data: { message } } = await sendMessageRequest(
            { conversationId: room, idempotencyKey, content, replyTo },
            { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, skipAuthRefresh: true }
          );
          await removeQueuedText(accountId, idempotencyKey);
          if (!active()) return;
          onSent(message);
          setRows((current) => current?.accountId === accountId && current?.conversationId === room
            ? { ...current, items: current.items.filter((item) => item.idempotencyKey !== idempotencyKey) }
            : current);
        } catch (error) {
          if (!active()) return;
          const status = error?.status;
          if ((!status || status === 429 || status >= 500) && retries < RETRY_DELAYS.length) {
            timer = setTimeout(sync, RETRY_DELAYS[retries++]);
          } else {
            onError('A queued message couldn’t send. It is still on this device; reopen the chat to retry.');
          }
          return;
        }
      }
    }

    void sync();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [accountId, conversationId, online, ready, revision, onSent, onError]);

  const entries = ready && rows?.accountId === accountId && rows?.conversationId === conversationId ? rows.items : EMPTY;
  return { entries, queue };
}
