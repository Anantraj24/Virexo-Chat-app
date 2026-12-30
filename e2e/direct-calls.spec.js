import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';
const web = 'http://127.0.0.1:4178';
const mediaProbe = () => {
  const devices = navigator.mediaDevices;
  const original = devices.getUserMedia.bind(devices);
  window.localCallTracks = [];
  window.peerMilestones = [];
  window.callPeers = [];
  const Real = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends Real {
    constructor(...args) {
      super(...args);
      window.callPeers.push(this);
      for (const event of ['connectionstatechange', 'icegatheringstatechange', 'iceconnectionstatechange', 'signalingstatechange']) {
        this.addEventListener(event, () => window.peerMilestones.push([event, this.connectionState, this.iceGatheringState, this.iceConnectionState, this.signalingState]));
      }
      this.addEventListener('icecandidate', (event) => window.peerMilestones.push(['candidate', event.candidate?.type ?? 'finished']));
      this.addEventListener('track', (event) => window.peerMilestones.push(['track', event.track.kind]));
    }
  };
  devices.getUserMedia = async (...args) => {
    const stream = await original(...args);
    window.localCallTracks.push(...stream.getTracks());
    return stream;
  };
};

async function signup(context, label) {
  const username = `rtc_${label}_${randomUUID().slice(0, 7)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'SyntheticOnly123!' },
  });
  expect(response.status()).toBe(201);
  const { data } = await response.json();
  return { user: data.user, headers: { Authorization: `Bearer ${data.accessToken}` } };
}

test('two Chromium profiles exchange synthetic video and audio, respect permission clicks, and stop local tracks on hangup', async ({ browser }) => {
  const [caller, recipient, outsider] = await Promise.all(Array.from({ length: 3 }, () =>
    browser.newContext({ baseURL: web, permissions: ['camera', 'microphone'] })));
  try {
    const [a, b] = await Promise.all([signup(caller, 'caller'), signup(recipient, 'recipient'), signup(outsider, 'other')]);
    const created = await caller.request.post(`${api}/conversations/direct`, { headers: a.headers, data: { recipientId: b.user.id } });
    expect(created.status()).toBe(201);
    const { data: { conversation } } = await created.json();
    const [first, second, other] = await Promise.all([caller.newPage(), recipient.newPage(), outsider.newPage()]);
    const errors = [];
    for (const page of [first, second, other]) {
      await page.addInitScript(mediaProbe);
      page.on('pageerror', (error) => errors.push(error.message));
    }
    await second.addInitScript(() => {
      const original = HTMLMediaElement.prototype.play;
      let blocked = false;
      HTMLMediaElement.prototype.play = function (...args) {
        if (!blocked && this.srcObject instanceof MediaStream) {
          blocked = true;
          return Promise.reject(new DOMException('Autoplay blocked by test policy.', 'NotAllowedError'));
        }
        return original.apply(this, args);
      };
    });
    await Promise.all([first.goto(`/dms/${conversation.id}`), second.goto('/'), other.goto('/')]);
    const start = first.getByRole('button', { name: 'Start video call' });
    await expect(start).toBeVisible();
    await start.click();
    const outgoing = first.getByRole('dialog', { name: 'Video call' });
    const incoming = second.getByRole('dialog', { name: 'Video call' });
    await expect(outgoing.getByText('Ringing…')).toBeVisible();
    await expect(incoming.getByText('Incoming call')).toBeVisible();
    expect(await second.evaluate(() => window.localCallTracks.length)).toBe(0);
    await expect(other.getByRole('dialog', { name: 'Video call' })).toHaveCount(0);
    await incoming.getByRole('button', { name: 'Accept' }).click();
    try {
      await expect(outgoing.getByText('Connected', { exact: true })).toBeVisible({ timeout: 24_000 });
      await expect(incoming.getByText('Connected', { exact: true })).toBeVisible({ timeout: 24_000 });
    } catch (failure) {
      for (const page of [first, second]) {
        const diagnostics = await page.evaluate(() => window.peerMilestones);
        console.error(JSON.stringify(diagnostics));
      }
      throw failure;
    }
    const playback = incoming.getByRole('button', { name: 'Play remote video' });
    await expect(playback).toBeVisible();
    await playback.click();
    await expect(playback).toHaveCount(0);
    for (const dialog of [outgoing, incoming]) {
      const media = dialog.locator('video');
      await expect.poll(() => media.evaluate((element) => ({
        frames: element.videoWidth > 0 && element.currentTime > 0,
        audio: element.srcObject?.getAudioTracks().length ?? 0,
        video: element.srcObject?.getVideoTracks().length ?? 0,
      }))).toEqual({ frames: true, audio: 1, video: 1 });
    }
    if (process.env.VIREXO_TEST_WEBRTC_RELAY === 'true') {
      for (const page of [first, second]) {
        const candidateTypes = await page.evaluate(async () => {
          const stats = await window.callPeers[0].getStats();
          const connection = [...stats.values()].find((entry) => entry.type === 'transport' && entry.selectedCandidatePairId);
          const pair = stats.get(connection?.selectedCandidatePairId);
          return [stats.get(pair?.localCandidateId)?.candidateType, stats.get(pair?.remoteCandidateId)?.candidateType];
        });
        expect(candidateTypes).toEqual(['relay', 'relay']);
      }
    }
    await outgoing.getByRole('button', { name: 'Mute microphone' }).click();
    expect(await first.evaluate(() => window.localCallTracks.find(({ kind }) => kind === 'audio').enabled)).toBe(false);
    await outgoing.getByRole('button', { name: 'Camera off' }).click();
    expect(await first.evaluate(() => window.localCallTracks.find(({ kind }) => kind === 'video').enabled)).toBe(false);
    await incoming.getByRole('button', { name: 'End call' }).click();
    await expect(outgoing).toHaveCount(0);
    await expect(incoming).toHaveCount(0);
    for (const page of [first, second]) {
      expect(await page.evaluate(() => window.localCallTracks.map((track) => track.readyState))).toEqual(['ended', 'ended']);
    }
    await Promise.all([first.goto('/'), second.goto('/')]);
    for (const [page, direction] of [[first, 'Outgoing'], [second, 'Incoming'], [other, null]]) {
      await page.getByRole('button', { name: 'Call history' }).click();
      const history = page.getByRole('dialog', { name: 'Call history' });
      if (direction) {
        await expect(history.getByText(`${direction} video call`)).toBeVisible();
      } else {
        await expect(history.getByText('No completed calls yet.')).toBeVisible();
      }
      await history.getByRole('button', { name: 'Close' }).click();
      await expect(history).not.toBeVisible();
    }
    await first.goto(`/dms/${conversation.id}`);
    await first.getByRole('button', { name: 'Report', exact: true }).click();
    const reportDialog = first.getByRole('dialog', { name: 'Report user' });
    await expect(reportDialog).toBeVisible();
    await reportDialog.getByLabel('Reason').selectOption('other');
    await reportDialog.getByLabel('Description (optional)').fill('Synthetic browser report');
    await reportDialog.getByRole('button', { name: 'Submit report' }).click();
    await expect(reportDialog.getByRole('status')).toHaveText('Report submitted.');
    await reportDialog.getByRole('button', { name: 'Close' }).click();
    await expect(reportDialog).not.toBeVisible();
    for (const [page, submitted] of [[first, true], [other, false]]) {
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Privacy & Security' }).click();
      const reports = page.getByRole('region', { name: 'My reports' });
      await reports.getByRole('button', { name: 'View my reports' }).click();
      if (submitted) await expect(reports.getByText('Pending', { exact: true })).toBeVisible();
      else await expect(reports.getByText('No reports submitted yet.')).toBeVisible();
    }
    expect(errors).toEqual([]);
  } finally { await Promise.all([caller, recipient, outsider].map((context) => context.close())); }
});
