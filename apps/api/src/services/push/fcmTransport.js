const installationPattern = /^[A-Za-z0-9_-]{20,128}$/;
export const validInstallationId = (id) => typeof id === 'string' && installationPattern.test(id);

export function createFcmTransport({
  projectId, getAccessToken, fetcher = globalThis.fetch, timeout = (ms) => globalThis.AbortSignal.timeout(ms),
}) {
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) || typeof getAccessToken !== 'function') {
    throw new Error('FCM requires a configured project and credential provider.');
  }
  const endpoint = `https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`;
  async function send(installationId, callTtl) {
    if (!validInstallationId(installationId)) return { status: 'invalid_installation' };
    const deadline = callTtl && Date.now() + callTtl * 1000;
    try {
      const bearer = await getAccessToken();
      if (typeof bearer !== 'string' || !bearer || /[\r\n]/.test(bearer)) return { status: 'credentials_unavailable' };
      if (deadline) {
        callTtl = Math.floor((deadline - Date.now()) / 1000);
        if (callTtl < 1) return { status: 'expired' };
      }
      const response = await fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        signal: timeout(8_000),
        body: JSON.stringify({
          message: {
            fid: installationId,
            data: { kind: callTtl ? 'sync_calls' : 'sync_messages' },
            // Data-only wake: Android must recheck its active account/session and local opt-in.
            android: { ttl: callTtl ? `${callTtl}s` : '60s', collapse_key: callTtl ? 'call_updates' : 'chat_updates', priority: 'HIGH' },
          },
        }),
      });
      let body;
      try { body = await response.json(); } catch { body = null; }
      if (response.ok) return { status: typeof body?.name === 'string' && body.name ? 'accepted' : 'retryable' };
      if (response.status === 404 && Array.isArray(body?.error?.details) &&
          body.error.details.some((entry) => entry?.['@type'] === 'type.googleapis.com/google.firebase.fcm.v1.FcmError' && entry?.errorCode === 'UNREGISTERED')) {
        return { status: 'unregistered' };
      }
      if (response.status === 401 || response.status === 403) return { status: 'credentials_unavailable' };
      if (response.status === 408 || response.status === 429 || response.status >= 500) return { status: 'retryable' };
      return { status: 'rejected' };
    } catch { return { status: 'retryable' }; }
  }
  return { sendWake: id => send(id), sendCallWake: (id, ttl) => Number.isInteger(ttl) && ttl >= 1 && ttl <= 30 ? send(id, ttl) : { status: 'rejected' } };
}
