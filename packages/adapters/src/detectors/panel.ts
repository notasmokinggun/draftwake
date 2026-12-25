import type { DetectorAdapter, DetectorInfo } from '../types.ts';
import { MockAdapter } from './mock.ts';
import { VENDORS, vendorDetector } from './vendor.ts';

type Env = Record<string, string | undefined>;

/** Checkers with no API a writer can call. */
const CLOSED: DetectorInfo[] = [
  {
    id: 'turnitin',
    name: 'Turnitin',
    state: 'no-public-api',
    status: 'MOCK',
    note: 'Turnitin sells access to institutions only. There is no key a writer can buy.',
  },
  {
    id: 'copilot',
    name: 'Copilot',
    state: 'no-public-api',
    status: 'MOCK',
    // DECISION: the spec names Copilot. It is an assistant and has no detection endpoint.
    note: 'Microsoft Copilot is an assistant and publishes no detection endpoint.',
  },
];

export function panel(env: Env = process.env): DetectorInfo[] {
  return [
    ...VENDORS.map((v): DetectorInfo => {
      const ready = Boolean(env[v.env]);
      return {
        id: v.id,
        name: v.name,
        state: ready ? 'ready' : 'needs-key',
        status: ready ? 'LIVE' : 'UNVERIFIED',
        note: ready ? `Key found in ${v.env}.` : `Set ${v.env} to use it.`,
      };
    }),
    ...CLOSED,
  ];
}

/**
 * Turn ids into adapters. `mock` and `mock:<id>` give synthetic scores and have to be asked for by
 * name. A detector that is not available is an error, never a silent mock.
 */
// DECISION: a made-up number next to a real essay is worse than no number.
export function selectDetectors(ids: readonly string[], env: Env = process.env): DetectorAdapter[] {
  return ids.map((id) => {
    if (id === 'mock' || id.startsWith('mock:')) return new MockAdapter(id);
    const info = panel(env).find((d) => d.id === id);
    if (!info) throw new Error(`unknown detector "${id}"`);
    if (info.state !== 'ready') throw new Error(`${info.name} is not available. ${info.note}`);
    const vendor = VENDORS.find((v) => v.id === id) as (typeof VENDORS)[number];
    return vendorDetector(id, { key: env[vendor.env] as string });
  });
}

export const readyDetectors = (env: Env = process.env): DetectorAdapter[] =>
  selectDetectors(
    panel(env)
      .filter((d) => d.state === 'ready')
      .map((d) => d.id),
    env,
  );
