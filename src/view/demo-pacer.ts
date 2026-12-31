import type { AdviceReason } from '../coach/index.ts';

const FIRST_TIME_MS: number = 2400;
const REPEATED_MS: number = 700;

/** お手本が行動する前に、理由を読める間を取る。同じ理由の2回目からは短くする */
export class DemoPacer {
  readonly #told: Set<AdviceReason> = new Set();
  /** 行動する時刻。間を取っていなければnull */
  #actsAt: number | null = null;

  /** 行動を選ぶ番の間、毎フレーム呼ぶ。行動する時になったら1度だけtrueを返す */
  isReady(reason: AdviceReason, now: number): boolean {
    if (this.#actsAt === null) {
      this.#actsAt = now + (this.#told.has(reason) ? REPEATED_MS : FIRST_TIME_MS);
      this.#told.add(reason);
    }
    if (now < this.#actsAt) {
      return false;
    }
    this.#actsAt = null;
    return true;
  }
}
