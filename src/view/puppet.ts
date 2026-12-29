import type { FighterObservation, TimelineSegment } from '../battle/index.ts';

const CENTIMETERS_PER_METER: number = 100;
/** 大攻撃の踏み込みが始まるフレームと、斬り終えて元の位置へ戻り始めるフレーム */
const LUNGE_START: number = 10;
const LUNGE_PEAK: number = 18;
const LUNGE_RETURN: number = 50;
const LUNGE_END: number = 70;
/** 踏み込まなくても刀が届く距離（メートル） */
const STANDING_REACH: number = 1.55;
const MIN_LUNGE: number = -0.35;
const MAX_LUNGE: number = 0.6;

/**
 * 1人分の見た目の立ち位置（メートル）。
 * ルール上の位置を滑らかに追い、大攻撃では刀がちょうど相手に届くように踏み込む。
 */
export class Puppet {
  #x: number | null = null;
  #lungeDepth: number = 0;
  #lunge: number = 0;

  /** ルール上の立ち位置に対応する、画面上の位置 */
  get x(): number {
    return this.#x ?? 0;
  }

  /** 前へ踏み込んでいる量 */
  get lunge(): number {
    return this.#lunge;
  }

  reset(): void {
    this.#x = null;
  }

  update(fighter: FighterObservation, distance: number, time: number, followRate: number): void {
    const goal: number = fighter.position / CENTIMETERS_PER_METER;
    this.#x = this.#x === null ? goal : this.#x + (goal - this.#x) * followRate;

    const segment: TimelineSegment | undefined = fighter.timeline.at(-1);
    if (fighter.isChoosing || segment?.kind !== 'action' || segment.action !== 'large') {
      this.#lunge = 0;
      return;
    }
    const elapsed: number = time - segment.startFrame;
    if (elapsed < LUNGE_PEAK) {
      // 当たると相手が吹き飛んで距離が変わるため、斬る瞬間までの距離で踏み込みの深さを決める
      this.#lungeDepth = clamp(distance / CENTIMETERS_PER_METER - STANDING_REACH, MIN_LUNGE, MAX_LUNGE);
    }
    this.#lunge = this.#lungeDepth * ramp(elapsed, LUNGE_START, LUNGE_PEAK) * (1 - ramp(elapsed, LUNGE_RETURN, LUNGE_END));
  }
}

function ramp(value: number, start: number, end: number): number {
  const rate: number = clamp((value - start) / (end - start), 0, 1);
  return rate * rate * (3 - 2 * rate);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
