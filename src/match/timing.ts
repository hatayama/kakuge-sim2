import { MAX_MOVEMENT_FRAMES, MOVEMENT_RECOVERY } from '../battle/index.ts';

/** 1つだけすぐに動くときの、時間の決め方。使わない方の値は無視する */
export interface Timing {
  /** 攻撃・回避を、今から何F後に出すか。0なら、動けるようになり次第出す */
  readonly delay: number;
  /** 待つ・歩くの長さ */
  readonly length: number;
}

export const DEFAULT_TIMING: Timing = { delay: 0, length: 10 };

/** 間を空けるには待つしかなく、待つの終わりには必ず隙が付くので、これより短くは空けられない */
const MIN_DELAY: number = MOVEMENT_RECOVERY + 1;
const MAX_DELAY: number = MAX_MOVEMENT_FRAMES;

/** 出すまでの時間を1段階、延ばす（1）か縮める（-1）。作れない時間は飛ばす */
export function stepDelay(timing: Timing, direction: 1 | -1): Timing {
  const delay: number = timing.delay + direction;
  if (delay < MIN_DELAY) {
    return { ...timing, delay: direction === 1 ? MIN_DELAY : 0 };
  }
  return { ...timing, delay: Math.min(MAX_DELAY, delay) };
}

/** 待つ・歩くの長さを1F、延ばす（1）か縮める（-1） */
export function stepLength(timing: Timing, direction: 1 | -1): Timing {
  return { ...timing, length: Math.min(MAX_MOVEMENT_FRAMES, Math.max(1, timing.length + direction)) };
}

export function isPossibleDelay(delay: number): boolean {
  return delay === 0 || (Number.isInteger(delay) && delay >= MIN_DELAY && delay <= MAX_DELAY);
}
