import { afterEach, describe, expect, it } from 'vitest';
import { describePushStatus, pushStatusStore, pushTargetFrom } from './routing';

const INCIDENT = '0b8f5a8e-3c1d-4c3e-9a51-2f4d6e7a8b90';
const MONITOR = '6f1c2b0e-8a43-4f7e-9d61-0c2b8e5a1f00';
const payload = { category: 'CRITICAL', incidentId: INCIDENT, monitorId: MONITOR, url: `pulseops://incident/${INCIDENT}` };

describe('pushTargetFrom', () => {
  it('routes a PulseOps alert to its incident screen', () => {
    expect(pushTargetFrom(payload)).toEqual({ route: `/incident/${INCIDENT}`, category: 'CRITICAL' });
    expect(pushTargetFrom({ ...payload, category: 'RESOLVED' })?.category).toBe('RESOLVED');
  });

  it('ignores foreign, malformed or mismatched payloads', () => {
    expect(pushTargetFrom(undefined)).toBeNull();
    expect(pushTargetFrom({})).toBeNull();
    expect(pushTargetFrom({ ...payload, incidentId: '../../settings' })).toBeNull();
    expect(pushTargetFrom({ ...payload, url: 'https://phish.example/incident' })).toBeNull();
    expect(pushTargetFrom({ ...payload, url: `pulseops://incident/${MONITOR}` })).toBeNull();
  });
});

describe('push status', () => {
  afterEach(() => pushStatusStore.set({ state: 'idle' }));

  it('exposes the token only once registered and notifies subscribers', () => {
    const seen: string[] = [];
    const unsubscribe = pushStatusStore.subscribe(() => seen.push(pushStatusStore.get().state));
    expect(pushStatusStore.token()).toBeNull();
    pushStatusStore.set({ state: 'registering' });
    pushStatusStore.set({ state: 'registered', token: 'ExponentPushToken[abc]' });
    expect(pushStatusStore.token()).toBe('ExponentPushToken[abc]');
    unsubscribe();
    pushStatusStore.set({ state: 'denied' });
    expect(seen).toEqual(['registering', 'registered']);
  });

  it('describes every state for the settings row', () => {
    expect(describePushStatus({ state: 'unavailable', reason: 'No EAS project' })).toEqual({ label: 'Unavailable', detail: 'No EAS project' });
    expect(describePushStatus({ state: 'registered', token: 't' }).label).toBe('On');
    expect(describePushStatus({ state: 'denied' }).label).toBe('Blocked');
  });
});
