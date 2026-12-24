import { describe, expect, it } from 'vitest';
import { blendedAvgMs, estimateWait } from '../server/estimate.ts';

const M = 60_000;
const now = 1_000_000_000_000;

describe('estimateWait', () => {
  it('is null when no counter is open', () => {
    expect(estimateWait({ now, ahead: 3, avgMs: 10 * M, openCounters: 0, inServiceElapsedMs: [] }).waitMs).toBeNull();
  });
  it('first in line with an idle counter waits zero', () => {
    expect(estimateWait({ now, ahead: 0, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [] }).waitMs).toBe(0);
  });
  it('one counter: ahead × average, minus elapsed of current consult', () => {
    // current consult 4 min in -> 6 min left, plus 2 ahead × 10 = 26
    expect(estimateWait({ now, ahead: 2, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [4 * M] }).waitMs).toBe(26 * M);
  });
  it('overrunning consult still counts a minimum remainder', () => {
    expect(estimateWait({ now, ahead: 0, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [25 * M] }).waitMs).toBe(1.5 * M);
  });
  it('two counters halve the wait', () => {
    expect(estimateWait({ now, ahead: 4, avgMs: 10 * M, openCounters: 2, inServiceElapsedMs: [] }).waitMs).toBe(20 * M);
  });
  it('breaks push the start past the break', () => {
    const r = estimateWait({ now, ahead: 1, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [], breaks: [{ start: now + 5 * M, end: now + 65 * M }] });
    expect(r.waitMs).toBe(65 * M);
  });
  it('booked appointments before your turn are seated first', () => {
    const r = estimateWait({ now, ahead: 1, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [], appointmentSlots: [now + 5 * M] });
    expect(r.waitMs).toBe(20 * M);
  });
  it('flags estimates beyond closing time', () => {
    expect(estimateWait({ now, ahead: 10, avgMs: 10 * M, openCounters: 1, inServiceElapsedMs: [], closeAt: now + 30 * M }).beyondClose).toBe(true);
  });
});

describe('blendedAvgMs', () => {
  it('uses configured duration without history', () => expect(blendedAvgMs(10, [])).toBe(10 * M));
  it('moves toward history as samples grow', () => {
    const few = blendedAvgMs(10, Array(5).fill(20 * M));
    const many = blendedAvgMs(10, Array(95).fill(20 * M));
    expect(few).toBe(15 * M);
    expect(many).toBe(19.5 * M);
  });
  it('ignores outliers above 3× median', () => {
    expect(blendedAvgMs(10, [...Array(10).fill(10 * M), 200 * M])).toBe(10 * M);
  });
});
