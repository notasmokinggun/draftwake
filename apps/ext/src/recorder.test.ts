import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { noInput, summarise, verifyChain, type Entry, type ObservedInput } from '@draftwake/core/record';
import { Db } from './db.ts';
import type { DocRef } from './messages.ts';
import { CaptureStore } from './recorder.ts';

const ref: DocRef = { doc_id: 'gdoc-1', surface: 'google-docs', title: 'Essay', export_url: 'x' };
const seen = (p: Partial<ObservedInput>): ObservedInput => ({ ...noInput(), ...p });
let n = 0;
let db: Db;
let clock = 0;
let store: CaptureStore;
const tick = (seconds: number) => (clock += seconds * 1000);
const restart = () => (store = new CaptureStore(db, () => new Date(Date.UTC(2026, 0, 5) + clock).toISOString()));
const shape = async () =>
  (await db.entries('gdoc-1')).map((e) => (e.kind === 'revision' ? e.source : e.kind === 'gap' ? `${e.reason}${e.to_ts ? '' : ' (open)'}` : 'genesis'));
const text = async () => {
  const v = verifyChain(await db.entries('gdoc-1'));
  expect(v.ok, JSON.stringify(v.divergence)).toBe(true);
  return v.text;
};

beforeEach(async () => {
  db = await Db.open(`t${n++}`);
  clock = 0;
  restart();
  await store.opened(ref, true);
});

describe('CaptureStore', () => {
  it('keeps typing typed when the page reloads before the first snapshot', async () => {
    await store.input(ref, seen({ typed: 11 }));
    restart();
    tick(3);
    await store.opened(ref, true);
    await store.snapshot(ref, '\uFEFFHello there', false);
    expect(await shape()).toEqual(['genesis', 'typed']);
    expect(await text()).toBe('Hello there');
  });

  it('keeps nothing about a document that is only read', async () => {
    await store.snapshot(ref, 'Somebody else wrote this.', false);
    await store.unreadable(ref, 'no');
    expect(await db.docs()).toEqual([]);
    expect(await store.status('gdoc-1')).toEqual({ entries: 0, problem: 'no' });
  });

  it('starts from the text that was there before the first key press', async () => {
    await store.snapshot(ref, 'Old text. ', false);
    await store.input(ref, seen({ typed: 9 }));
    await store.snapshot(ref, 'Old text. New text.', false);
    expect(await shape()).toEqual(['genesis', 'imported', 'typed']);
  });

  it('waits for an editor that saves late', async () => {
    await store.input(ref, seen({ typed: 40 }));
    await store.snapshot(ref, 'The first half', false);
    tick(3);
    await store.snapshot(ref, 'The first half and then the second half.', false);
    expect(await shape()).toEqual(['genesis', 'typed', 'typed']);
  });

  it('does not let old key presses explain text that appears much later', async () => {
    await store.input(ref, seen({ typed: 300 }));
    tick(20);
    await store.snapshot(ref, 'Short.', false);
    tick(60);
    await store.snapshot(ref, `Short. ${'z'.repeat(200)}`, false);
    expect(await shape()).toEqual(['genesis', 'typed', 'unobserved_change', 'imported']);
  });

  it('logs edits made while the page was closed', async () => {
    await store.input(ref, seen({ typed: 6 }));
    await store.snapshot(ref, 'Start.', false);
    tick(3600);
    restart();
    await store.opened(ref, true);
    await store.snapshot(ref, 'Start. Added on another computer.', false);
    expect(await shape()).toEqual(['genesis', 'typed', 'changed_while_closed', 'imported']);
  });

  it('logs the time recording was off as one gap with a start and an end', async () => {
    await store.input(ref, seen({ typed: 6 }));
    await store.snapshot(ref, 'Start.', false);
    await store.switchedOff(['gdoc-1']);
    await store.opened(ref, false);
    tick(600);
    await store.opened(ref, true);
    await store.snapshot(ref, 'Start. Written while off, all of it.', false);
    expect(await shape()).toEqual([
      'genesis', 'typed', 'capture_off (open)', 'capture_off', 'changed_while_closed', 'imported',
    ]);
  });

  it('logs a run of failed reads once', async () => {
    await store.input(ref, seen({ typed: 1 }));
    await store.unreadable(ref, 'no');
    await store.unreadable(ref, 'no');
    expect(await shape()).toEqual(['genesis', 'snapshot_failed (open)']);
    expect((await store.status('gdoc-1')).problem).toBe('no');
  });

  it('never forks when two tabs write at once', async () => {
    await store.input(ref, seen({ typed: 5 }));
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        i % 2 ? store.input(ref, seen({ typed: 5 })) : store.snapshot(ref, 'word '.repeat(i + 1), false),
      ),
    );
    await text();
    expect(summarise(await db.entries('gdoc-1')).entries).toBeGreaterThan(5);
  });

  it('keeps offering a record until the app takes it', async () => {
    await store.input(ref, seen({ typed: 6 }));
    await store.snapshot(ref, 'Start.', false);
    const got: Entry[][] = [];
    await store.sync(async () => ({ ok: false, note: 'closed' }));
    expect((await db.doc('gdoc-1'))?.sync_note).toBe('closed');
    await store.sync(async (e) => (got.push(e), { ok: true }));
    await store.sync(async (e) => (got.push(e), { ok: true }));
    expect(got).toHaveLength(1);
    expect((await db.doc('gdoc-1'))?.sync_note).toBeNull();
  });
});
