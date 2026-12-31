import { describe, expect, it } from 'vitest';
import { DemoPacer } from './demo-pacer.ts';

/** 理由を見せ始めてから、行動するまでの時間 */
function waitOf(pacer: DemoPacer, reason: 'outOfReach' | 'largeSure', from: number): number {
  let now: number = from;
  while (!pacer.isReady(reason, now)) {
    now += 10;
  }
  return now - from;
}

describe('お手本の間', () => {
  /** 初めての理由は読む時間を取り、2回目からは待たせない */
  it('初めて出す理由だけ、長く見せる', () => {
    const pacer: DemoPacer = new DemoPacer();
    const first: number = waitOf(pacer, 'outOfReach', 1000);
    const second: number = waitOf(pacer, 'outOfReach', 9000);
    const another: number = waitOf(pacer, 'largeSure', 20000);
    expect(first).toBeGreaterThan(1500);
    expect(second).toBeGreaterThan(300);
    expect(second).toBeLessThan(first / 2);
    expect(another).toBe(first);
  });
});
