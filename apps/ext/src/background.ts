import type { Entry } from '@draftwake/core/record';
import { Db } from './db.ts';
import type { DocRef, Message, Status } from './messages.ts';
import { CaptureStore, type Baselines, type SyncAnswer } from './recorder.ts';

const APP = 'http://127.0.0.1:4317';

/** Session storage is kept in memory by the browser and outlives this worker's naps. */
const baselines: Baselines = {
  async get(id) {
    const v = (await chrome.storage.session.get(`base:${id}`))[`base:${id}`];
    return typeof v === 'string' ? v : undefined;
  },
  set: (id, text) => chrome.storage.session.set({ [`base:${id}`]: text }),
};
const ready = Db.open().then((db) => new CaptureStore(db, undefined, baselines));

async function isOn(): Promise<boolean> {
  // DECISION: recording starts switched on, because the spec makes passive capture the default.
  // The badge and the label in the page always show the state.
  const { on } = await chrome.storage.local.get({ on: true });
  return on === true;
}

async function badge(): Promise<void> {
  const on = await isOn();
  await chrome.action.setBadgeText({ text: on ? 'ON' : 'OFF' });
  await chrome.action.setBadgeBackgroundColor({ color: on ? '#1f5f8b' : '#8b939c' });
}

/** Google Docs draws to a canvas, so the text comes from the document's own export link. */
async function readGoogleDoc(url: string): Promise<{ text: string } | { problem: string }> {
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!res.ok) return { problem: `Google Docs answered ${res.status}. The owner may have blocked downloads.` };
    if (!/^text\/plain/.test(res.headers.get('content-type') ?? '')) return { problem: 'Google Docs asked for a sign-in.' };
    return { text: await res.text() };
  } catch {
    return { problem: 'Google Docs could not be reached.' };
  }
}

async function send(entries: Entry[]): Promise<SyncAnswer> {
  const { token } = await chrome.storage.local.get({ token: '' });
  if (typeof token !== 'string' || token === '') return { ok: false, note: 'Not paired with the app.' };
  try {
    const res = await fetch(`${APP}/api/sync`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ entries }),
    });
    if (res.ok) return { ok: true };
    if (res.status === 401) return { ok: false, note: 'The app refused the pairing code.' };
    const { detail } = (await res.json()) as { detail?: string };
    return { ok: false, note: `The app refused this record: ${detail ?? res.status}` };
  } catch {
    return { ok: false, note: 'The app is closed. The record is safe here and will copy over later.' };
  }
}

const openDocs = async (): Promise<Record<string, number>> => {
  const { open } = await chrome.storage.session.get({ open: {} });
  return open as Record<string, number>;
};

async function handle(m: Message, tab: number | undefined): Promise<Status | null> {
  const store = await ready;
  if (m.type === 'toggle') {
    await chrome.storage.local.set({ on: m.on });
    if (!m.on) await store.switchedOff(Object.keys(await openDocs()));
    await badge();
    return null;
  }
  if (m.type === 'sync') {
    await store.sync(send);
    return null;
  }

  const on = await isOn();
  const ref: DocRef = m.doc;
  if (tab !== undefined) await chrome.storage.session.set({ open: { ...(await openDocs()), [ref.doc_id]: tab } });
  if (m.type === 'open') await store.opened(ref, on);
  else if (on && m.type === 'input') await store.input(ref, m.input);
  else if (on && m.type === 'unreadable') await store.unreadable(ref, 'The editor’s text was not found on the page.');
  else if (on && m.type === 'snapshot') {
    if (m.text !== null) await store.snapshot(ref, m.text, m.mayBePartial);
    else if (ref.export_url) {
      const got = await readGoogleDoc(ref.export_url);
      if ('text' in got) await store.snapshot(ref, got.text, false);
      else await store.unreadable(ref, got.problem);
    }
  }
  return { on, ...(await store.status(ref.doc_id)) };
}

chrome.runtime.onMessage.addListener((m: Message, sender, answer) => {
  if (sender.id !== chrome.runtime.id) return false;
  handle(m, sender.tab?.id).then(answer, (e: unknown) => {
    console.error(e);
    answer(null);
  });
  return true;
});

chrome.tabs.onRemoved.addListener((tab) => {
  void openDocs().then((open) =>
    chrome.storage.session.set({ open: Object.fromEntries(Object.entries(open).filter(([, t]) => t !== tab)) }),
  );
});

chrome.alarms.onAlarm.addListener(() => void ready.then((s) => s.sync(send)));
chrome.runtime.onInstalled.addListener(() => void badge());
chrome.runtime.onStartup.addListener(() => void badge());
void chrome.alarms.create('sync', { periodInMinutes: 1 });
void badge();
