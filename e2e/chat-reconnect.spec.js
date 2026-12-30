import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, expect, test } from '@playwright/test';

const api = 'http://127.0.0.1:5589/api/v1';

async function signUp(context, prefix) {
  const username = `${prefix}_${randomUUID().slice(0, 8)}`;
  const response = await context.request.post(`${api}/auth/signup`, {
    data: { username, email: `${username}@example.test`, password: 'SyntheticPassword123!' },
  });
  expect(response.status()).toBe(201);
  const { data } = await response.json();
  return { user: data.user, headers: { Authorization: `Bearer ${data.accessToken}` } };
}

test('recovers missed messages after a transport cut without refreshing either client', async ({ browser }) => {
  const first = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  const second = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  const unrelated = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  try {
    const a = await signUp(first, 'twouser_a');
    const b = await signUp(second, 'twouser_b');
    const c = await signUp(unrelated, 'twouser_c');
    const direct = await first.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const unrelatedHistory = await unrelated.request.get(`${api}/messages/conversation/${id}`, { headers: c.headers });
    expect(unrelatedHistory.status()).toBe(403);

    const sender = await first.newPage();
    const receiver = await second.newPage();
    let cut = false;
    let transport;
    await receiver.route('**/socket.io/**', (route) => route.abort());
    await receiver.routeWebSocket('**/socket.io/**', (route) => {
      if (cut) {
        route.close({ code: 1012 });
        return;
      }
      transport = route;
      route.connectToServer();
    });
    const errors = [];
    sender.on('pageerror', (error) => errors.push(error.message));
    receiver.on('pageerror', (error) => errors.push(error.message));
    await Promise.all([sender.goto('/'), receiver.goto('/')]);
    await sender.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(b.user.username) }).click();
    await receiver.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(a.user.username) }).click();
    await expect(receiver.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await expect(sender.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    const send = async (content) => {
      await sender.getByRole('textbox', { name: 'Message' }).fill(content);
      await sender.getByRole('textbox', { name: 'Message' }).press('Enter');
      await expect(sender.getByText(content, { exact: true })).toHaveCount(1);
    };
    await expect.poll(() => Boolean(transport)).toBe(true);
    await send('Before the interruption');
    await expect(receiver.getByText('Before the interruption', { exact: true })).toHaveCount(1);

    const recovered = receiver.waitForRequest((entry) =>
      new URL(entry.url()).pathname === `/api/v1/messages/conversation/${id}`
    );
    cut = true;
    await transport.close({ code: 1012 });
    await send('While receiver was disconnected');
    await expect(receiver.getByText('While receiver was disconnected', { exact: true })).toHaveCount(0);
    cut = false;
    await recovered;
    await expect(receiver.getByText('While receiver was disconnected', { exact: true })).toHaveCount(1);
    await send('After recovery');
    await expect(receiver.getByText('After recovery', { exact: true })).toHaveCount(1);
    await expect(receiver.getByText('Before the interruption', { exact: true })).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([first.close(), second.close(), unrelated.close()]);
  }
});

test('queues text offline and replays the same send key after a lost response', async ({ browser }) => {
  const first = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  const second = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  try {
    const a = await signUp(first, 'offline_a');
    const b = await signUp(second, 'offline_b');
    const direct = await first.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const sender = await first.newPage();
    const receiver = await second.newPage();
    const paths = [];
    const errors = [];
    sender.on('pageerror', (error) => errors.push(error.message));
    receiver.on('pageerror', (error) => errors.push(error.message));
    await sender.route('**/api/v1/messages', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const send = route.request().postDataJSON();
      if (send.conversationId !== id) return route.continue();
      const response = await route.fetch();
      paths.push({ key: send.idempotencyKey, status: response.status() });
      if (paths.length === 1) return route.abort('connectionreset');
      return route.fulfill({ response });
    });
    await Promise.all([sender.goto('/'), receiver.goto('/')]);
    await sender.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(b.user.username) }).click();
    await receiver.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(a.user.username) }).click();
    await expect(sender.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await expect(receiver.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await first.setOffline(true);
    await expect(sender.getByText(/Text sent in this open chat/)).toBeVisible();
    await sender.getByRole('textbox', { name: 'Message' }).fill('Saved on device');
    await sender.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(sender.getByText('Saved on device', { exact: true })).toHaveCount(1);
    await expect(sender.getByRole('img', { name: 'Queued on this device' })).toHaveCount(1);
    expect(paths).toEqual([]);
    await expect(receiver.getByText('Saved on device', { exact: true })).toHaveCount(0);

    await first.setOffline(false);
    await expect.poll(() => paths.map(({ status }) => status)).toEqual([201, 200]);
    expect(paths[0].key).toBe(paths[1].key);
    await expect(receiver.getByText('Saved on device', { exact: true })).toHaveCount(1);
    await expect(sender.getByText('Saved on device', { exact: true })).toHaveCount(1);
    await expect.poll(() => sender.evaluate(async ({ account, conversation }) => {
      const { listQueuedTexts } = await import('/src/lib/messageOutbox.js');
      return (await listQueuedTexts(account, conversation)).length;
    }, { account: a.user.id, conversation: id })).toBe(0);
    const history = await first.request.get(`${api}/messages/conversation/${id}`, { headers: a.headers });
    // The browser has already refreshed this account independently, but its original access token is still in the same session.
    expect(history.status()).toBe(200);
    const { data } = await history.json();
    expect(data.messages.filter(({ idempotencyKey }) => idempotencyKey === paths[0].key)).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('recovers text, edits and deletions across three independent sessions and a sender restart', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const profile = await mkdtemp(join(tmpdir(), 'virexo-outbox-profile-'));
  const options = { baseURL, executablePath: process.env.VIREXO_CHROMIUM || undefined };
  const receiverContext = await browser.newContext({ baseURL });
  const mirrorContext = await browser.newContext({ baseURL });
  let senderContext;
  try {
    senderContext = await chromium.launchPersistentContext(profile, options);
    const sender = await signUp(senderContext, 'restart_a');
    const receiver = await signUp(receiverContext, 'restart_b');
    const mirrorLogin = await mirrorContext.request.post(`${api}/auth/login`, {
      data: { identifier: sender.user.username, password: 'SyntheticPassword123!' },
    });
    expect(mirrorLogin.status()).toBe(200);
    const direct = await senderContext.request.post(`${api}/conversations/direct`, {
      headers: sender.headers, data: { recipientId: receiver.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const senderLabel = new RegExp(sender.user.username);
    const receiverLabel = new RegExp(receiver.user.username);
    const senderPage = senderContext.pages()[0] ?? await senderContext.newPage();
    const receiverPage = await receiverContext.newPage();
    const mirrorPage = await mirrorContext.newPage();
    await Promise.all([senderPage.goto('/'), receiverPage.goto('/'), mirrorPage.goto('/')]);
    await senderPage.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: receiverLabel }).click();
    await receiverPage.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: senderLabel }).click();
    await mirrorPage.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: receiverLabel }).click();
    await expect(mirrorPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await expect(senderPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await expect(receiverPage.getByRole('textbox', { name: 'Message' })).toBeVisible();
    await senderContext.setOffline(true);
    await expect(senderPage.getByText(/Text sent in this open chat/)).toBeVisible();
    const content = 'Still queued after a browser restart';
    await senderPage.getByRole('textbox', { name: 'Message' }).fill(content);
    await senderPage.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(senderPage.getByRole('img', { name: 'Queued on this device' })).toBeVisible();
    const readQueue = (page) => page.evaluate(async ({ account, room }) => {
      const { listQueuedTexts } = await import('/src/lib/messageOutbox.js');
      return listQueuedTexts(account, room);
    }, { account: sender.user.id, room: id });
    const [local] = await readQueue(senderPage);
    expect(local).toMatchObject({ content, accountId: sender.user.id, conversationId: id });
    await senderContext.close();
    senderContext = null;
    await expect(receiverPage.getByText(content, { exact: true })).toHaveCount(0);
    const sendWhileAway = async (text) => {
      const response = await receiverContext.request.post(`${api}/messages`, {
        headers: receiver.headers, data: { conversationId: id, content: text, idempotencyKey: randomUUID() },
      });
      expect(response.status()).toBe(201);
      return (await response.json()).data.message.id;
    };
    await sendWhileAway('Message while the other device was away');
    const editId = await sendWhileAway('Before the edit');
    const deleteId = await sendWhileAway('Before the deletion');
    await expect(mirrorPage.getByText('Before the edit', { exact: true })).toHaveCount(1);
    await expect(mirrorPage.getByText('Before the deletion', { exact: true })).toHaveCount(1);
    const edit = await receiverContext.request.put(`${api}/messages/${editId}`, {
      headers: receiver.headers, data: { content: 'Edited while away' },
    });
    const deletion = await receiverContext.request.delete(`${api}/messages/${deleteId}/everyone`, { headers: receiver.headers });
    expect(edit.status()).toBe(200);
    expect(deletion.status()).toBe(200);
    await expect(mirrorPage.getByText('Edited while away', { exact: true })).toHaveCount(1);
    await expect(mirrorPage.getByText('Before the deletion', { exact: true })).toHaveCount(0);

    senderContext = await chromium.launchPersistentContext(profile, options);
    const reopened = senderContext.pages()[0] ?? await senderContext.newPage();
    const backgroundSend = reopened.waitForRequest((entry) =>
      entry.method() === 'POST' && new URL(entry.url()).pathname === '/api/v1/messages'
      && entry.postDataJSON()?.content === content
    );
    await reopened.goto('/');
    await expect(reopened.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: receiverLabel })).toBeVisible();
    const replay = await backgroundSend;
    expect(replay.postDataJSON()).toMatchObject({ idempotencyKey: local.idempotencyKey, conversationId: id });
    await expect(receiverPage.getByText(content, { exact: true })).toHaveCount(1);
    await expect(reopened).toHaveURL(baseURL + '/');
    await reopened.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: receiverLabel }).click();
    await expect(reopened.getByText(content, { exact: true })).toHaveCount(1);
    await expect(mirrorPage.getByText(content, { exact: true })).toHaveCount(1);
    await expect(reopened.getByText('Message while the other device was away', { exact: true })).toHaveCount(1);
    await expect(reopened.getByText('Edited while away', { exact: true })).toHaveCount(1);
    await expect(reopened.getByText('[This message was deleted]', { exact: true })).toHaveCount(1);
    await expect(reopened.getByText('Before the edit', { exact: true })).toHaveCount(0);
    await expect(reopened.getByText('Before the deletion', { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await readQueue(reopened)).length).toBe(0);
    const history = await senderContext.request.get(`${api}/messages/conversation/${id}`, { headers: sender.headers });
    expect(history.status()).toBe(200);
    const { data } = await history.json();
    expect(data.messages.filter(({ idempotencyKey }) => idempotencyKey === local.idempotencyKey)).toHaveLength(1);
  } finally {
    await Promise.all([senderContext?.close(), receiverContext.close(), mirrorContext.close()]);
    await rm(profile, { recursive: true, force: true });
  }
});

test('sends and downloads a private attachment with the local provider', async ({ browser }) => {
  test.skip(process.env.VITE_PRIVATE_MEDIA_LOCAL !== 'true', 'Requires the opt-in local private-media API and web flags.');
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  const first = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  const second = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  try {
    await first.grantPermissions(['microphone']);
    const sender = await signUp(first, 'file_a');
    const recipient = await signUp(second, 'file_b');
    const direct = await first.request.post(`${api}/conversations/direct`, {
      headers: sender.headers, data: { recipientId: recipient.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const senderPage = await first.newPage();
    const recipientPage = await second.newPage();
    const errors = [];
    senderPage.on('pageerror', (error) => errors.push(error.message));
    recipientPage.on('pageerror', (error) => errors.push(error.message));
    await Promise.all([senderPage.goto('/'), recipientPage.goto('/')]);
    await senderPage.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(recipient.user.username) }).click();
    await recipientPage.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(sender.user.username) }).click();
    await expect(senderPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await expect(recipientPage.getByRole('textbox', { name: 'Message' })).toBeVisible();

    const stage = senderPage.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/${id}/drafts`)
      && response.request().method() === 'POST');
    await senderPage.locator('input[type=file]').setInputFiles({ name: 'tiny.png', mimeType: 'image/png', buffer: image });
    const draftResponse = await stage;
    expect(draftResponse.status()).toBe(201);
    expect((await draftResponse.json()).data.draft).not.toHaveProperty('url');
    await senderPage.getByRole('button', { name: 'Send message' }).click();

    await recipientPage.getByRole('button', { name: 'Preview tiny.png' }).click();
    const imagePreview = recipientPage.getByRole('img', { name: 'tiny.png' });
    await expect(imagePreview).toBeVisible();
    await expect.poll(() => imagePreview.evaluate((imageElement) => imageElement.naturalWidth)).toBe(1);
    await recipientPage.getByRole('button', { name: 'Close preview of tiny.png' }).click();
    await expect(imagePreview).toHaveCount(0);
    const button = recipientPage.getByRole('button', { name: 'Download tiny.png' });
    await expect(button).toBeVisible();
    const downloadPromise = recipientPage.waitForEvent('download');
    await button.click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('tiny.png');
    expect(await readFile(await download.path())).toEqual(image);

    await senderPage.getByTitle('Voice Note', { exact: true }).click();
    await expect(senderPage.getByText('0:01', { exact: true })).toBeVisible();
    const voiceStage = senderPage.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/${id}/drafts`)
      && response.request().method() === 'POST');
    await senderPage.getByTitle('Finish recording', { exact: true }).click();
    const voiceResponse = await voiceStage;
    expect(voiceResponse.status()).toBe(201);
    const { data: { draft: voice } } = await voiceResponse.json();
    expect(voice).toMatchObject({ type: 'audio' });
    expect(voice.size).toBeGreaterThan(0);
    await senderPage.getByRole('button', { name: 'Send message' }).click();
    await recipientPage.getByRole('button', { name: `Preview ${voice.filename}` }).click();
    const player = recipientPage.locator('audio');
    await expect(player).toBeVisible();
    await player.evaluate(async (element) => {
      await element.play();
      element.pause();
    });
    await expect.poll(() => player.evaluate((element) => element.readyState)).toBeGreaterThanOrEqual(2);
    await recipientPage.getByRole('button', { name: `Close preview of ${voice.filename}` }).click();
    await expect(player).toHaveCount(0);

    const silentVideo = Buffer.from(await senderPage.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('The test requires a canvas renderer.');
      const stream = canvas.captureStream(15);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const stopped = new Promise((resolve, reject) => {
        recorder.onstop = resolve;
        recorder.onerror = reject;
      });
      recorder.start();
      try {
        for (let frame = 0; frame < 12; frame += 1) {
          ctx.fillStyle = frame % 2 === 0 ? '#285eef' : '#39a357';
          ctx.fillRect(0, 0, 96, 64);
          await new Promise((resolve) => setTimeout(resolve, 60));
        }
        recorder.stop();
        await stopped;
        return [...new Uint8Array(await new Blob(chunks, { type: 'video/webm' }).arrayBuffer())];
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    }));
    const videoStage = senderPage.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/${id}/drafts`)
      && response.request().method() === 'POST');
    await senderPage.locator('input[type=file]').setInputFiles({ name: 'synthetic.webm', mimeType: 'video/webm', buffer: silentVideo });
    const videoResponse = await videoStage;
    expect(videoResponse.status()).toBe(201);
    expect((await videoResponse.json()).data.draft).toMatchObject({ type: 'video', size: silentVideo.length });
    await senderPage.getByRole('button', { name: 'Send message' }).click();
    await recipientPage.getByRole('button', { name: 'Preview synthetic.webm' }).click();
    const videoPreview = recipientPage.locator('video[aria-label="synthetic.webm"]');
    await expect(videoPreview).toBeVisible();
    await expect.poll(() => videoPreview.evaluate((element) => element.videoWidth)).toBe(96);
    await videoPreview.evaluate((element) => element.play());
    await expect.poll(() => videoPreview.evaluate((element) => element.currentTime)).toBeGreaterThan(0);
    await recipientPage.getByRole('button', { name: 'Close preview of synthetic.webm' }).click();
    await expect(videoPreview).toHaveCount(0);
    const videoDownload = recipientPage.waitForEvent('download');
    await recipientPage.getByRole('button', { name: 'Download synthetic.webm' }).click();
    expect(await readFile(await (await videoDownload).path())).toEqual(silentVideo);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('captures a synthetic camera photo, retries a failed upload, and handles denied access', async ({ browser }) => {
  test.skip(process.env.VITE_PRIVATE_MEDIA_LOCAL !== 'true', 'Requires the opt-in local private-media API and synthetic camera.');
  const baseURL = 'http://127.0.0.1:4178';
  const first = await browser.newContext({ baseURL });
  const second = await browser.newContext({ baseURL });
  try {
    await first.grantPermissions(['camera']);
    await first.addInitScript(() => {
      const source = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (window.__denyTestCamera) throw new DOMException('Synthetic denial', 'NotAllowedError');
        const stream = await source(constraints);
        if (constraints.video) window.__lastTestCamera = stream;
        return stream;
      };
    });
    const [a, b] = await Promise.all([signUp(first, 'camera_a'), signUp(second, 'camera_b')]);
    const created = await first.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(created.status()).toBe(201);
    const { data: { conversation: { id } } } = await created.json();
    const sender = await first.newPage();
    const receiver = await second.newPage();
    await Promise.all([sender.goto(`/dms/${id}`), receiver.goto(`/dms/${id}`)]);
    await expect(receiver.getByRole('textbox', { name: 'Message' })).toBeVisible();
    let wantedFailure = true;
    await sender.route(`**/conversations/${id}/drafts`, (route) => {
      if (route.request().method() === 'POST' && wantedFailure) {
        wantedFailure = false;
        return route.fulfill({ status: 503, json: { success: false, error: { code: 'FIXTURE_UNAVAILABLE', message: 'Synthetic interrupted upload' } } });
      }
      return route.continue();
    });
    await sender.getByRole('button', { name: 'Take a photo' }).click();
    const camera = sender.getByRole('dialog', { name: 'Camera photo' });
    await camera.getByRole('button', { name: 'Start camera' }).click();
    await expect(camera.getByRole('button', { name: 'Capture photo' })).toBeEnabled();
    await camera.getByRole('button', { name: 'Capture photo' }).click();
    await expect(camera).toHaveCount(0);
    await expect.poll(() => sender.evaluate(() => window.__lastTestCamera.getVideoTracks()[0].readyState)).toBe('ended');
    const retry = sender.getByRole('button', { name: 'Retry upload camera-photo.jpg' });
    await expect(retry).toBeVisible();
    const submit = sender.getByRole('button', { name: 'Send message' });
    await expect(submit).toBeDisabled();

    const staged = sender.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/${id}/drafts`)
      && response.request().method() === 'POST');
    await retry.click();
    const response = await staged;
    expect(response.status()).toBe(201);
    expect((await response.json()).data.draft).toMatchObject({ type: 'image', filename: 'camera-photo.jpg' });
    await submit.click();
    await receiver.getByRole('button', { name: 'Preview camera-photo.jpg' }).click();
    const picture = receiver.getByRole('img', { name: 'camera-photo.jpg' });
    await expect(picture).toBeVisible();
    await expect.poll(() => picture.evaluate((element) => element.naturalWidth)).toBeGreaterThan(0);
    expect(await picture.evaluate((element) => Math.max(element.naturalWidth, element.naturalHeight))).toBeLessThanOrEqual(1280);
    await sender.evaluate(() => { window.__denyTestCamera = true; });
    await sender.getByRole('button', { name: 'Take a photo' }).click();
    await camera.getByRole('button', { name: 'Start camera' }).click();
    await expect(camera.getByRole('alert')).toContainText('Couldn’t open the camera.');
    await camera.getByRole('button', { name: 'Close camera' }).click();
    await expect(sender.getByRole('button', { name: 'Add attachment' })).toBeEnabled();
  } finally {
    await Promise.all([first.close(), second.close()]);
  }
});

test('uses bounded saved text on a transport failure and clears it on denied access or sign-out', async ({ browser }) => {
  test.skip(process.env.VITE_PRIVATE_TEXT_HISTORY !== 'true', 'Requires the optional private text history cache.');
  const baseURL = 'http://127.0.0.1:4178';
  const reader = await browser.newContext({ baseURL });
  const sender = await browser.newContext({ baseURL });
  try {
    const [a, b] = await Promise.all([signUp(reader, 'cache_read'), signUp(sender, 'cache_send')]);
    const direct = await sender.request.post(`${api}/conversations/direct`, {
      headers: b.headers, data: { recipientId: a.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const content = 'An ordinary synthetic message for the local history cache';
    const delivered = await sender.request.post(`${api}/messages`, {
      headers: b.headers, data: { conversationId: id, content, idempotencyKey: randomUUID() },
    });
    expect(delivered.status()).toBe(201);
    const page = await reader.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error' && message.text().includes('ErrorBoundary')) errors.push(message.text());
    });

    const readCache = () => page.evaluate(async ({ accountId, roomId }) => {
      const { readPrivateTextHistory } = await import('/src/lib/privateHistoryCache.js');
      return readPrivateTextHistory({ accountId, roomId, stillAuthorized: () => true });
    }, { accountId: a.user.id, roomId: id });
    await page.goto(`/dms/${id}`);
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await expect.poll(async () => (await readCache())?.[0]?.content).toBe(content);

    let state = 'unavailable';
    await page.route(`**/api/v1/conversations/${id}`, (route) => {
      if (state === 'unavailable') return route.abort('internetdisconnected');
      if (state === 'forbidden') return route.fulfill({ status: 403, json: { success: false, error: { code: 'NOT_A_MEMBER', message: 'Not a member' } } });
      return route.continue();
    });
    const openThread = async () => {
      await page.getByRole('link', { name: 'Virexo', exact: true }).click();
      await page.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(b.user.username) }).click();
    };
    await openThread();
    const saved = page.getByRole('region', { name: 'Saved recent text' });
    await expect(saved.getByText(content, { exact: true })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeDisabled();
    state = 'forbidden';
    await saved.getByRole('button', { name: 'Refresh conversation' }).click();
    await expect(saved).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Retry', exact: true })).toBeVisible();
    await expect(page.getByText(content, { exact: true })).toHaveCount(0);
    await expect.poll(readCache).toBeNull();

    state = 'available';
    await openThread();
    await expect(page.getByText(content, { exact: true })).toBeVisible();
    await expect.poll(async () => (await readCache())?.[0]?.content).toBe(content);
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(readCache).toBeNull();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([reader.close(), sender.close()]);
  }
});

test('browses and downloads private shared photos in the mobile details panel', async ({ browser }) => {
  test.skip(process.env.VITE_PRIVATE_MEDIA_LOCAL !== 'true', 'Requires the optional private-media service.');
  const baseURL = 'http://127.0.0.1:4178';
  const sender = await browser.newContext({ baseURL });
  const reader = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const a = await signUp(sender, 'gallery_a');
    const b = await signUp(reader, 'gallery_b');
    const direct = await sender.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    const upload = await sender.request.post(`${api}/media/conversations/${id}/drafts`, {
      headers: a.headers, multipart: { file: { name: 'gallery.png', mimeType: 'image/png', buffer: photo } },
    });
    expect(upload.status()).toBe(201);
    const { data: { draft } } = await upload.json();
    const sent = await sender.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: id, idempotencyKey: randomUUID(), attachments: [{ draftId: draft.id }] },
    });
    expect(sent.status()).toBe(201);
    const page = await reader.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`/dms/${id}`);
    await page.getByRole('button', { name: 'Conversation details' }).click();
    const panel = page.getByRole('dialog', { name: 'Conversation details' });
    await panel.getByLabel('File type').selectOption('document');
    await expect(panel.getByText('No shared private files match this filter.')).toBeVisible();
    await panel.getByLabel('File type').selectOption('image');
    await panel.getByRole('button', { name: 'Preview gallery.png' }).click();
    await expect(panel.getByRole('img', { name: 'gallery.png' })).toBeVisible();
    const downloaded = page.waitForEvent('download');
    await panel.getByRole('button', { name: 'Download gallery.png' }).click();
    expect(await readFile(await (await downloaded).path())).toEqual(photo);
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([sender.close(), reader.close()]);
  }
});

test('saves and removes a private bookmark from a real signed-in inbox', async ({ browser }) => {
  test.skip(process.env.VITE_SAVED_MESSAGES_ENABLED !== 'true', 'Requires the optional saved messages API and web flags.');
  const baseURL = 'http://127.0.0.1:4178';
  const aContext = await browser.newContext({ baseURL });
  const bContext = await browser.newContext({ baseURL });
  let releaseSend;
  const gate = new Promise(resolve => { releaseSend = resolve; });
  try {
    const a = await signUp(aContext, 'bookmark_a');
    const b = await signUp(bContext, 'bookmark_b');
    const direct = await aContext.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const page = await aContext.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/v1/messages', async route => {
      if (route.request().method() === 'POST' && route.request().postDataJSON().conversationId === id) await gate;
      await route.continue();
    });
    await page.goto(`/dms/${id}`);
    await page.getByRole('textbox', { name: 'Message' }).fill('Keep this bookmarked');
    await page.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(page.getByText('Keep this bookmarked', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Message actions' })).toHaveCount(0);
    releaseSend();
    await page.getByText('Keep this bookmarked', { exact: true }).hover();
    await page.locator('button[title="Message actions"], button[aria-label="Message actions"]').first().click();
    await page.getByRole('button', { name: 'Save message', exact: true }).click();
    await expect(page.getByText('Message saved.', { exact: true })).toBeVisible();
    const launch = page.getByRole('button', { name: 'Saved messages', exact: true });
    await launch.click();
    const dialog = page.getByRole('dialog', { name: 'Saved messages' });
    await expect(dialog.getByText('Keep this bookmarked')).toBeVisible();
    await expect(dialog.getByRole('link', { name: 'Open in chat' })).toHaveAttribute('href', new RegExp(`^/dms/${id}\\?jumpTo=`));
    const privateList = await bContext.request.get(`${api}/messages/saved`, { headers: b.headers });
    expect((await privateList.json()).data.saved).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(launch).toBeFocused();
    await launch.click();
    await dialog.getByRole('button', { name: 'Remove bookmark' }).click();
    await expect(dialog.getByText('No saved messages yet.')).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    releaseSend();
    await Promise.all([aContext.close(), bContext.close()]);
  }
});

test('preserves a live edit and deletion over a late explicit history response', async ({ browser }) => {
  test.skip(process.env.VITE_SAVED_MESSAGES_ENABLED !== 'true', 'Uses a private bookmark to open the explicit history snapshot.');
  const baseURL = 'http://127.0.0.1:4178';
  const sender = await browser.newContext({ baseURL });
  const reader = await browser.newContext({ baseURL });
  let release;
  const resume = new Promise((resolve) => { release = resolve; });
  try {
    const [a, b] = await Promise.all([signUp(sender, 'history_a'), signUp(reader, 'history_b')]);
    const direct = await sender.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    async function send(content) {
      const response = await sender.request.post(`${api}/messages`, {
        headers: a.headers, data: { conversationId: id, idempotencyKey: randomUUID(), content },
      });
      expect(response.status()).toBe(201);
      return (await response.json()).data.message.id;
    }
    const editId = await send('Old text in delayed response');
    const deleteId = await send('Old text that must not reappear');
    const bookmarked = await reader.request.put(`${api}/messages/${editId}/save`, { headers: b.headers });
    expect(bookmarked.status()).toBe(200);

    const page = await reader.newPage();
    const errors = [];
    const events = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('websocket', (socket) => {
      if (!socket.url().includes('/socket.io/')) return;
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string') events.push(payload);
      });
    });
    await page.goto(`/dms/${id}`);
    await expect(page.getByText('Old text in delayed response', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Saved messages', exact: true }).click();
    let held = false;
    await page.route(`**/messages/conversation/${id}/around/${editId}*`, async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      const text = await response.text();
      expect(text).toContain('Old text in delayed response');
      expect(text).toContain('Old text that must not reappear');
      held = true;
      await resume;
      await route.fulfill({ response, body: text });
    });
    await page.getByRole('dialog', { name: 'Saved messages' }).getByRole('link', { name: 'Open in chat' }).click();
    await expect.poll(() => held).toBe(true);
    const edit = await sender.request.put(`${api}/messages/${editId}`, {
      headers: a.headers, data: { content: 'Edited during history load' },
    });
    expect(edit.status()).toBe(200);
    const removed = await sender.request.delete(`${api}/messages/${deleteId}/everyone`, { headers: a.headers });
    expect(removed.status()).toBe(200);
    await expect.poll(() => events.some((entry) => entry.includes('message:edited') && entry.includes(editId))).toBe(true);
    await expect.poll(() => events.some((entry) => entry.includes('message:deleted') && entry.includes(deleteId))).toBe(true);
    release();
    await expect(page.getByText('Edited during history load', { exact: true })).toBeVisible();
    await expect(page.getByText('Old text in delayed response', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Old text that must not reappear', { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    release();
    await Promise.all([sender.close(), reader.close()]);
  }
});

test('cancels an in-flight upload without attaching its late response', async ({ browser }) => {
  test.skip(process.env.VITE_PRIVATE_MEDIA_LOCAL !== 'true', 'Requires the optional local private-media API.');
  const baseURL = 'http://127.0.0.1:4178';
  const sender = await browser.newContext({ baseURL });
  const reader = await browser.newContext({ baseURL });
  let release;
  const resume = new Promise((resolve) => { release = resolve; });
  try {
    const [a, b] = await Promise.all([signUp(sender, 'cancel_a'), signUp(reader, 'cancel_b')]);
    const direct = await sender.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const page = await sender.newPage();
    const errors = [];
    const file = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
    page.on('pageerror', (error) => errors.push(error.message));
    let draft = null;
    const endpoint = `**/media/conversations/${id}/drafts`;
    const delay = async (route) => {
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      draft = (await response.json()).data.draft;
      await resume;
      // The caller has already aborted its XHR; Chromium may reject a late fulfill.
      await route.fulfill({ response }).catch(() => {});
    };
    await page.route(endpoint, delay, { times: 1 });
    await page.goto(`/dms/${id}`);
    await expect(page.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await page.locator('input[type=file]').setInputFiles({ name: 'cancelled.png', mimeType: 'image/png', buffer: file });
    const remove = page.getByRole('button', { name: 'Remove attachment cancelled.png' });
    await expect(remove).toBeVisible();
    await expect.poll(() => Boolean(draft)).toBe(true);
    await remove.click();
    await expect(remove).toHaveCount(0);
    release();
    const privateDraft = await reader.request.get(`${api}/media/drafts/${draft.id}/content`, { headers: b.headers });
    expect(privateDraft.status()).toBe(404);

    await page.locator('input[type=file]').setInputFiles({ name: 'kept.png', mimeType: 'image/png', buffer: file });
    const send = page.getByRole('button', { name: 'Send message', exact: true });
    await expect(send).toBeEnabled();
    await send.click();
    await expect(page.getByRole('button', { name: 'Download kept.png' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download cancelled.png' })).toHaveCount(0);
    const history = await reader.request.get(`${api}/messages/conversation/${id}`, { headers: b.headers });
    expect(history.status()).toBe(200);
    const attachments = (await history.json()).data.messages.flatMap((message) => message.attachments);
    expect(attachments.map(({ filename }) => filename)).toEqual(['kept.png']);
    expect(errors).toEqual([]);
  } finally {
    release();
    await Promise.all([sender.close(), reader.close()]);
  }
});

test('an owner issues an invite and only the named account can use it', async ({ browser }) => {
  test.skip(process.env.VITE_GROUP_INVITES_ENABLED !== 'true', 'Requires the group invitation feature.');
  const baseURL = 'http://127.0.0.1:4178';
  const owner = await browser.newContext({ baseURL });
  const invited = await browser.newContext({ baseURL });
  const other = await browser.newContext({ baseURL });
  try {
    const [a, b, c] = await Promise.all([signUp(owner, 'invite_owner'), signUp(invited, 'invite_target'), signUp(other, 'invite_other')]);
    const group = await owner.request.post(`${api}/conversations/group`, {
      headers: a.headers, data: { name: 'Private test group', memberIds: [c.user.id] },
    });
    expect(group.status()).toBe(201);
    const { data: { conversation: { id } } } = await group.json();
    const ownerPage = await owner.newPage();
    await ownerPage.goto(`/channels/${id}`);
    await ownerPage.getByRole('button', { name: 'Group settings' }).click();
    await ownerPage.getByText('Invite by username', { exact: true }).click();
    await ownerPage.getByLabel('Exact Virexo username').fill(b.user.username);
    await ownerPage.getByRole('button', { name: 'Create invite', exact: true }).click();
    const codeField = ownerPage.getByLabel(`Invite code for @${b.user.username}`);
    await expect(codeField).toBeVisible();
    const code = await codeField.inputValue();
    expect(code).toMatch(/^[a-zA-Z0-9_-]{43}$/);
    const rejected = await other.request.post(`${api}/conversations/invitations/accept`, {
      headers: c.headers, data: { code },
    });
    expect(rejected.status()).toBe(404);

    const invitedPage = await invited.newPage();
    await invitedPage.goto('/');
    await invitedPage.getByRole('button', { name: 'Join with an invite' }).click();
    await invitedPage.getByLabel('Group invite code').fill(code);
    await invitedPage.getByRole('button', { name: 'Join group', exact: true }).click();
    await expect(invitedPage).toHaveURL(new RegExp(`/channels/${id}$`));
    await expect(invitedPage.getByRole('heading', { name: 'Private test group' })).toBeVisible();
    expect(invitedPage.url()).not.toContain(code);
  } finally {
    await Promise.all([owner.close(), invited.close(), other.close()]);
  }
});

test('removing a group member closes the live conversation and revokes history', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const owner = await browser.newContext({ baseURL });
  const peer = await browser.newContext({ baseURL });
  try {
    const [a, b] = await Promise.all([signUp(owner, 'remove_owner'), signUp(peer, 'remove_member')]);
    const group = await owner.request.post(`${api}/conversations/group`, {
      headers: a.headers, data: { name: 'Removal test group', memberIds: [b.user.id] },
    });
    expect(group.status()).toBe(201);
    const { data: { conversation: { id } } } = await group.json();
    const page = await peer.newPage();
    const frames = [];
    const errors = [];
    page.on('websocket', (socket) => {
      if (socket.url().includes('/socket.io/')) socket.on('framereceived', ({ payload }) => frames.push(String(payload)));
    });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`/channels/${id}`);
    await expect(page.getByRole('heading', { name: 'Removal test group' })).toBeVisible();
    const greeting = await owner.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: id, content: 'Before membership ended', idempotencyKey: randomUUID() },
    });
    expect(greeting.status()).toBe(201);
    await expect(page.getByText('Before membership ended', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Conversation details', exact: true }).click();
    const mute = page.getByRole('switch', { name: 'Mute message notifications' });
    await expect(mute).toHaveAttribute('aria-checked', 'false');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-checked', 'true');
    const preference = await peer.request.get(`${api}/conversations/${id}/notification-preference`, { headers: b.headers });
    expect((await preference.json()).data.muted).toBe(true);
    const ownerPreference = await owner.request.get(`${api}/conversations/${id}/notification-preference`, { headers: a.headers });
    expect((await ownerPreference.json()).data.muted).toBe(false);
    await page.getByRole('button', { name: 'Close details' }).click();
    await page.getByRole('button', { name: 'Conversation details', exact: true }).click();
    await expect(mute).toHaveAttribute('aria-checked', 'true');
    await mute.click();
    await expect(mute).toHaveAttribute('aria-checked', 'false');
    await page.getByRole('button', { name: 'Close details' }).click();
    const mention = await owner.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: id, content: `Notice for @${b.user.username}`, idempotencyKey: randomUUID() },
    });
    expect(mention.status()).toBe(201);
    await expect.poll(async () => {
      const res = await peer.request.get(`${api}/notifications`, { headers: b.headers });
      const { data } = await res.json();
      return data.notifications.some(n => n.content.includes('mentioned you in "Removal test group"'));
    }).toBe(true);
    await page.getByRole('button', { name: 'Notifications', exact: true }).click();
    await expect(page.getByText('mentioned you in "Removal test group"', { exact: false })).toBeVisible();
    const removed = await owner.request.delete(`${api}/conversations/${id}/members/${b.user.id}`, { headers: a.headers });
    expect(removed.status()).toBe(200);
    await expect(page).toHaveURL(`${baseURL}/`);
    await expect(page.getByText('Before membership ended', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Removal test group/ })).toHaveCount(0);
    await expect(page.getByText('mentioned you in "Removal test group"', { exact: false })).toHaveCount(0);
    const notifications = await peer.request.get(`${api}/notifications`, { headers: b.headers });
    expect(notifications.status()).toBe(200);
    expect((await notifications.json()).data.notifications.some(n => n.content.includes('Removal test group'))).toBe(false);
    const later = await owner.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: id, content: 'After membership ended', idempotencyKey: randomUUID() },
    });
    expect(later.status()).toBe(201);
    const response = await peer.request.get(`${api}/messages/conversation/${id}`, { headers: b.headers });
    expect(response.status()).toBe(403);
    expect(frames.some((frame) => frame.includes('conversation:access_revoked'))).toBe(true);
    expect(frames.some((frame) => frame.includes('After membership ended'))).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});

test('an owner assigns a moderator who can remove a regular member but cannot assign roles', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const owner = await browser.newContext({ baseURL });
  const moderator = await browser.newContext({ baseURL });
  const target = await browser.newContext({ baseURL });
  try {
    const [a, b, c] = await Promise.all([signUp(owner, 'role_owner'), signUp(moderator, 'role_mod'), signUp(target, 'role_member')]);
    const group = await owner.request.post(`${api}/conversations/group`, {
      headers: a.headers, data: { name: 'Role test group', memberIds: [b.user.id, c.user.id] },
    });
    expect(group.status()).toBe(201);
    const { data: { conversation: { id } } } = await group.json();
    const ownerPage = await owner.newPage();
    await ownerPage.goto(`/channels/${id}`);
    await ownerPage.getByRole('button', { name: 'Group settings' }).click();
    const select = ownerPage.getByLabel(`Role for @${b.user.username}`);
    await select.selectOption('moderator');
    await expect(ownerPage.getByText('Role updated to moderator', { exact: true })).toBeVisible();
    await expect(select).toHaveValue('moderator');

    const modPage = await moderator.newPage();
    await modPage.goto(`/channels/${id}`);
    await modPage.getByRole('button', { name: 'Group settings' }).click();
    await expect(modPage.getByRole('combobox')).toHaveCount(0);
    await expect(modPage.getByRole('button', { name: 'Save Details' })).toHaveCount(0);
    const remove = modPage.getByRole('button', { name: 'Remove member' });
    await expect(remove).toHaveCount(1);
    modPage.on('dialog', (dialog) => dialog.accept());
    await remove.click();
    await expect(modPage.getByText('Member removed', { exact: true })).toBeVisible();
    await expect(remove).toHaveCount(0);
    expect((await target.request.get(`${api}/conversations/${id}`, { headers: c.headers })).status()).toBe(403);
  } finally {
    await Promise.all([owner.close(), moderator.close(), target.close()]);
  }
});

test('forwards a message between two authorized conversations from the web UI', async ({ browser }) => {
  const ctx = await browser.newContext({ baseURL: 'http://127.0.0.1:4178' });
  const peer = await browser.newContext();
  const target = await browser.newContext();
  try {
    const [a, b, c] = await Promise.all([signUp(ctx, 'forward_a'), signUp(peer, 'forward_b'), signUp(target, 'forward_c')]);
    async function makeDirect(recipientId) {
      const response = await ctx.request.post(`${api}/conversations/direct`, {
        headers: a.headers, data: { recipientId },
      });
      expect(response.status()).toBe(201);
      return (await response.json()).data.conversation.id;
    }
    const first = await makeDirect(b.user.id);
    const second = await makeDirect(c.user.id);
    const text = 'Forward this synthetic message';
    const sent = await ctx.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: first, content: text, idempotencyKey: randomUUID() },
    });
    expect(sent.status()).toBe(201);
    const page = await ctx.newPage();
    await page.goto(`/dms/${first}`);
    await page.getByText(text, { exact: true }).hover();
    await page.getByRole('button', { name: 'Message actions' }).click();
    await page.getByRole('button', { name: 'Forward', exact: true }).click();
    await page.getByRole('button', { name: new RegExp(c.user.username + '.*Send', 'i') }).click();
    await expect(page.getByText('Message forwarded successfully')).toBeVisible();
    await page.goto(`/dms/${second}`);
    await expect(page.getByText(text, { exact: true })).toBeVisible();
  } finally {
    await Promise.all([ctx.close(), peer.close(), target.close()]);
  }
});

test('owner can change a live group to announcements and members cannot compose', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const admin = await browser.newContext({ baseURL });
  const member = await browser.newContext({ baseURL });
  try {
    const [a, b] = await Promise.all([signUp(admin, 'announce_owner'), signUp(member, 'announce_member')]);
    const group = await admin.request.post(`${api}/conversations/group`, {
      headers: a.headers, data: { name: 'Announcements demo', memberIds: [b.user.id] },
    });
    expect(group.status()).toBe(201);
    const { data: { conversation: { id } } } = await group.json();
    const ownerPage = await admin.newPage();
    const memberPage = await member.newPage();
    await Promise.all([ownerPage.goto(`/channels/${id}`), memberPage.goto(`/channels/${id}`)]);
    await expect(memberPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    await ownerPage.getByRole('button', { name: 'Group settings' }).click();
    const toggle = ownerPage.getByRole('checkbox', { name: /Announcements only/ });
    const save = ownerPage.getByRole('button', { name: 'Save Details' });
    await toggle.check();
    await save.click();
    await expect(memberPage.getByText('Only the owner or admins can post announcements.')).toBeVisible();
    await expect(memberPage.getByRole('textbox', { name: 'Message' })).toHaveCount(0);

    const announced = await admin.request.post(`${api}/messages`, {
      headers: a.headers, data: { conversationId: id, content: 'Scheduled update', idempotencyKey: randomUUID() },
    });
    expect(announced.status()).toBe(201);
    await expect(memberPage.getByText('Scheduled update', { exact: true })).toBeVisible();
    await toggle.uncheck();
    await save.click();
    await expect(memberPage.getByRole('textbox', { name: 'Message' })).toBeEnabled();
  } finally {
    await Promise.all([admin.close(), member.close()]);
  }
});

test('community directory can create, discover and join a public space without exposing a private one', async ({ browser }) => {
  test.skip(process.env.VITE_COMMUNITIES_ENABLED !== 'true', 'Requires the optional community directory.');
  const baseURL = 'http://127.0.0.1:4178';
  const creator = await browser.newContext({ baseURL });
  const outsider = await browser.newContext({ baseURL });
  try {
    const [owner] = await Promise.all([signUp(creator, 'spaces_owner'), signUp(outsider, 'spaces_viewer')]);
    const hidden = await creator.request.post(`${api}/communities`, {
      headers: owner.headers, data: { name: 'Not in public discovery' },
    });
    expect(hidden.status()).toBe(201);
    const page = await creator.newPage();
    await page.goto('/');
    await page.getByRole('button', { name: 'Communities', exact: true }).click();
    const directory = page.getByRole('dialog', { name: 'Community directory' });
    await expect(directory.getByText('Not in public discovery', { exact: true })).toBeVisible();
    await directory.getByText('Create a community', { exact: true }).click();
    await directory.getByLabel('Community name').fill('Public engineering club');
    await directory.getByLabel('Visibility').selectOption('public');
    await directory.getByRole('button', { name: 'Create community', exact: true }).click();
    await expect(directory.getByText('Public engineering club', { exact: true })).toBeVisible();

    const other = await outsider.newPage();
    await other.goto('/');
    await other.getByRole('button', { name: 'Communities', exact: true }).click();
    const list = other.getByRole('dialog', { name: 'Community directory' });
    await expect(list.getByText('Public engineering club', { exact: true })).toBeVisible();
    await expect(list.getByText('Not in public discovery')).toHaveCount(0);
    await list.getByRole('button', { name: 'Join Public engineering club', exact: true }).click();
    await expect(list.getByText('Public · member', { exact: true })).toBeVisible();
  } finally {
    await Promise.all([creator.close(), outsider.close()]);
  }
});

test('blocks and unblocks a contact from the real web controls without deleting history', async ({ browser }) => {
  const baseURL = 'http://127.0.0.1:4178';
  const owner = await browser.newContext({ baseURL });
  const peer = await browser.newContext({ baseURL });
  try {
    const a = await signUp(owner, 'block_a');
    const b = await signUp(peer, 'block_b');
    const direct = await owner.request.post(`${api}/conversations/direct`, {
      headers: a.headers, data: { recipientId: b.user.id },
    });
    expect(direct.status()).toBe(201);
    const { data: { conversation: { id } } } = await direct.json();
    const send = (context, actor, content) => context.request.post(`${api}/messages`, {
      headers: actor.headers, data: { conversationId: id, content, idempotencyKey: randomUUID() },
    });
    expect((await send(peer, b, 'History before blocking')).status()).toBe(201);
    const page = await owner.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('/');
    const openChat = async () => {
      await page.getByRole('navigation', { name: 'Conversations' }).getByRole('link', { name: new RegExp(b.user.username) }).click();
      await expect(page.getByText('History before blocking', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Conversation details', exact: true }).click();
    };
    await openChat();
    const panel = page.getByRole('dialog', { name: 'Conversation details' });
    await panel.getByRole('button', { name: 'Block direct contact', exact: true }).click();
    await panel.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(panel.getByText('You have not blocked this contact.')).toBeVisible();
    await panel.getByRole('button', { name: 'Block direct contact', exact: true }).click();
    await panel.getByRole('button', { name: 'Confirm block', exact: true }).click();
    await expect(panel.getByText('You blocked this contact.')).toBeVisible();
    expect((await send(peer, b, 'Blocked direct message')).status()).toBe(403);
    expect((await send(owner, a, 'Blocked outgoing message')).status()).toBe(403);
    const other = await peer.request.get(`${api}/users/${a.user.id}/block`, { headers: b.headers });
    expect(other.status()).toBe(200);
    expect((await other.json()).data.blocked).toBe(false);
    await panel.getByRole('button', { name: 'Close details' }).click();
    await expect(page.getByText('History before blocking', { exact: true })).toBeVisible();
    await expect(page.getByText('Blocked direct message', { exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Privacy & Security' }).click();
    const blocked = page.getByRole('region', { name: 'Blocked contacts' });
    await blocked.getByRole('button', { name: 'View blocked contacts' }).click();
    await blocked.getByRole('button', { name: `Unblock ${b.user.username}` }).click();
    await expect(blocked.getByText('No blocked contacts.')).toBeVisible();
    const own = await owner.request.get(`${api}/users/${b.user.id}/block`, { headers: a.headers });
    expect(own.status()).toBe(200);
    expect((await own.json()).data.blocked).toBe(false);
    expect((await send(peer, b, 'Message after unblocking')).status()).toBe(201);
    await page.getByRole('link', { name: 'Virexo', exact: true }).click();
    await openChat();
    await expect(panel.getByText('You have not blocked this contact.')).toBeVisible();
    await panel.getByRole('button', { name: 'Close details' }).click();
    await expect(page.getByText('Message after unblocking', { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await Promise.all([owner.close(), peer.close()]);
  }
});
