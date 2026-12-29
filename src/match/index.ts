import { Battle } from '../battle/index.ts';
import type { ActionKind, BattleEvent, BattleObservation, FighterId } from '../battle/index.ts';
import { chooseCpuAction } from '../cpu/index.ts';

export const PLAYER: FighterId = 'p1';
const CPU: FighterId = 'p2';

/**
 * プレイヤーとCPUの1試合。
 *
 * 使い方: isPlayerTurnの間はchoose()を待ち、それ以外はadvance()で時間を進める。
 * CPUの番は自動で処理される。randomは0以上1未満を返す関数。
 */
export class Match {
  readonly #battle: Battle = new Battle();
  readonly #random: () => number;
  /** 1フレームに満たない、まだ進めていない時間 */
  #pendingFrames: number = 0;

  constructor(random: () => number) {
    this.#random = random;
  }

  get isPlayerTurn(): boolean {
    return this.#battle.awaiting().includes(PLAYER);
  }

  get isFinished(): boolean {
    return this.#battle.phase === 'finished';
  }

  /** 描画用の時刻（フレーム）。進行中は、次のフレームまでの途中経過を含む */
  get time(): number {
    return this.observe().frame + this.#pendingFrames;
  }

  /** プレイヤーから見える戦況 */
  observe(): BattleObservation {
    return this.#battle.observe(PLAYER);
  }

  /** プレイヤーの行動を決める。自分の番でなければ無視する */
  choose(action: ActionKind): void {
    if (!this.isPlayerTurn) {
      return;
    }
    // 同時に選ぶ番でも、CPUはプレイヤーの選択を反映する前の戦況で決めるので、後出しにならない
    this.#battle.submit({ ...this.#cpuChoice(), [PLAYER]: action });
  }

  /**
   * 時間を進め、起きたことを返す。
   * プレイヤーの番になるか、何かが起きたフレームで止まり、余った時間は捨てる。
   */
  advance(frames: number): readonly BattleEvent[] {
    this.#pendingFrames += frames;
    while (this.#pendingFrames >= 1 && !this.isPlayerTurn && !this.isFinished) {
      this.#pendingFrames--;
      if (this.#battle.phase === 'awaitingInput') {
        this.#battle.submit(this.#cpuChoice());
      }
      const events: readonly BattleEvent[] = this.#battle.step();
      if (events.length > 0) {
        this.#pendingFrames = 0;
        return events;
      }
    }
    if (this.isPlayerTurn || this.isFinished) {
      this.#pendingFrames = 0;
    }
    return [];
  }

  #cpuChoice(): Readonly<Partial<Record<FighterId, ActionKind>>> {
    if (!this.#battle.awaiting().includes(CPU)) {
      return {};
    }
    return { [CPU]: chooseCpuAction(this.#battle.observe(CPU), this.#random) };
  }
}
