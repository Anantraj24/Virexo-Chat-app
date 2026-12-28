import { useEffect, useRef, useState } from 'react';
import { socketClientManager } from '../lib/socketClient.js';
import { directCallController } from '../lib/calls/directCallController.js';

const inactive = { view: null, stream: null, busy: false, state: 'initial', error: '', mute: false, video: false };
const enabled = import.meta.env.VITE_DIRECT_CALLS_ENABLED === 'true';

export function useDirectCalls(accountId) {
  const [snapshot, setSnapshot] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    if (!enabled || !accountId) return;
    const socket = socketClientManager.connect();
    if (!socket) return;
    const controller = directCallController({ socket, userId: accountId, render: (state) => setSnapshot({ accountId, state }) });
    ref.current = { accountId, controller };
    return () => { ref.current = null; controller.dispose(); };
  }, [accountId]);

  if (!enabled || !accountId) return null;
  const invoke = (method, ...args) => ref.current?.accountId === accountId
    ? ref.current.controller[method](...args) : undefined;

  return {
    ...(snapshot?.accountId === accountId ? snapshot.state : inactive),
    start: (...args) => invoke('start', ...args),
    end: () => invoke('end'),
    accept: () => invoke('accept'),
    setMute: (value) => invoke('setMute', value),
    setVideo: (value) => invoke('setVideo', value),
  };
}
