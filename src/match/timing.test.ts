import { describe, expect, it } from 'vitest';
import { DEFAULT_TIMING, stepDelay, stepLength } from './index.ts';
import type { Timing } from './index.ts';

describe('出すまでの時間と長さ', () => {
  /** 待つの終わりには3Fの隙が付くので、1〜3F後には出せない */
  it('何F後は、0Fの次が4Fになり、戻すと0Fになる', () => {
    expect(stepDelay(DEFAULT_TIMING, 1).delay).toBe(4);
    expect(stepDelay({ delay: 4, length: 10 }, 1).delay).toBe(5);
    expect(stepDelay({ delay: 5, length: 10 }, -1).delay).toBe(4);
    expect(stepDelay({ delay: 4, length: 10 }, -1).delay).toBe(0);
  });

  /** 押し続けても、できる範囲を出ない */
  it('どちらも、できる範囲で止まる', () => {
    expect(stepDelay(DEFAULT_TIMING, -1).delay).toBe(0);
    expect(stepDelay({ delay: 60, length: 10 }, 1).delay).toBe(60);
    expect(stepLength({ delay: 0, length: 1 }, -1).length).toBe(1);
    expect(stepLength({ delay: 0, length: 60 }, 1).length).toBe(60);
  });

  /** 片方を変えたときに、もう片方まで変わらない */
  it('もう片方の値は変えない', () => {
    const timing: Timing = { delay: 20, length: 25 };
    expect(stepDelay(timing, 1)).toEqual({ delay: 21, length: 25 });
    expect(stepLength(timing, 1)).toEqual({ delay: 20, length: 26 });
  });
});
