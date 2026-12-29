import { opponentOf } from './arena.ts';
import type { Arena, BattleEvent, FighterId } from './arena.ts';
import type { Fighter } from './fighter.ts';
import { MAX_MOVEMENT_FRAMES, ROLL_FRAMES, attackSpecOf, isAttack, totalFramesOf } from './moves.ts';
import type { ActionKind, AttackKind, Choice } from './moves.ts';
import { canBeHitBetween } from './risk.ts';
import type { Opening } from './risk.ts';

/** 立ち位置が変わる行動 */
const TRAVELING_ACTIONS: readonly ActionKind[] = ['forward', 'back', 'rollForward', 'rollBack'];

/** 攻撃を予定どおりに出したときの見込み */
export interface AttackForecast {
  /** 相手が見えている動きのあと止まったままなら、当たる時刻。届かないならnull */
  readonly hitFrame: number | null;
  /** 相手が何をしても当たるか */
  readonly isSure: boolean;
  /** 当たる前に、相手の攻撃をもらうかもしれないか */
  readonly isRisky: boolean;
}

/** 歩き・前転・後転で、どこからどこまで動くか。相手は、見えている動きのあと止まったままとする */
export interface Travel {
  readonly from: number;
  readonly to: number;
  /** 着いたときの相手の立ち位置 */
  readonly opponentPosition: number;
  /** 前転で相手とすれ違い、背後に着くか */
  readonly isBehind: boolean;
  /** 動く距離が、相手の出方で変わりうるか。前転は、始めたときの相手との距離だけ転がる */
  readonly isEstimate: boolean;
}

export interface ForecastStep {
  readonly choice: Choice;
  readonly startFrame: number;
  readonly endFrame: number;
  /** 始めるときの自分の立ち位置 */
  readonly position: number;
  /** 攻撃でないか、先の攻撃が当たって予定が変わるはずならnull */
  readonly attack: AttackForecast | null;
  /** その場から動かない行動ならnull */
  readonly travel: Travel | null;
}

/**
 * 予定を順に実行した場合の見込み。
 * arenaは見えている情報だけで作った写しで、この中で進めてしまう。
 * hiddenOpeningは、相手の今の行動が分かっていないときの、最後に分かっている場面。
 */
export function foresee(
  arena: Arena,
  id: FighterId,
  plan: readonly Choice[],
  hiddenOpening: Opening | null,
): readonly ForecastStep[] {
  const rehearsal: Rehearsal = new Rehearsal(arena, id, hiddenOpening);
  return plan.map((choice: Choice): ForecastStep => rehearsal.perform(choice));
}

/** 続けている途中の歩きで、このあとどこまで行くか。歩いていなければnull。arenaの扱いはforeseeと同じ */
export function foreseeRunning(arena: Arena, id: FighterId): Travel | null {
  return new Rehearsal(arena, id, null).finishRunning();
}

interface Strike {
  readonly frame: number;
  readonly isSure: boolean;
}

/** 写しの中で、予定を1つずつ試す */
class Rehearsal {
  readonly #arena: Arena;
  readonly #id: FighterId;
  /** 相手が自由に動けるようになった場面。まだ硬直中ならnull */
  #opening: Opening | null;
  #strike: Strike | null = null;

  constructor(arena: Arena, id: FighterId, hiddenOpening: Opening | null) {
    this.#arena = arena;
    this.#id = id;
    this.#opening = hiddenOpening;
  }

  perform(choice: Choice): ForecastStep {
    const self: Fighter = this.#arena.fighter(this.#id);
    while (self.current !== null) {
      this.#step();
    }
    const hadStruck: boolean = this.#strike !== null;
    const startFrame: number = this.#arena.frame;
    const position: number = self.position;
    const side: number = this.#sideOfOpponent();
    this.#arena.begin(this.#id, choice);
    const endFrame: number = startFrame + totalFramesOf(choice);
    while (this.#arena.frame < endFrame) {
      this.#step();
    }
    const canForesee: boolean = isAttack(choice.action) && !hadStruck;
    const isRollForward: boolean = choice.action === 'rollForward';
    const isBehind: boolean = isRollForward && this.#sideOfOpponent() !== side;
    // 転がり終えた次のフレームに、相手と重なっていれば押し出されて、着く場所が決まる
    const settledFrame: number = startFrame + ROLL_FRAMES.last + 1;
    const isEstimate: boolean = isRollForward && this.#opening !== null && this.#opening.frame < settledFrame;
    return {
      choice,
      startFrame,
      endFrame,
      position,
      attack: canForesee ? this.#describeAttack(choice.action as AttackKind, startFrame, position) : null,
      travel: this.#describeTravel(choice.action, position, isBehind, isEstimate),
    };
  }

  finishRunning(): Travel | null {
    const self: Fighter = this.#arena.fighter(this.#id);
    const action: ActionKind | undefined = self.runningMovementAt(this.#arena.frame)?.action;
    if (action === undefined) {
      return null;
    }
    const from: number = self.position;
    while (self.current !== null) {
      this.#step();
    }
    return this.#describeTravel(action, from, false, false);
  }

  #describeTravel(action: ActionKind, from: number, isBehind: boolean, isEstimate: boolean): Travel | null {
    if (!TRAVELING_ACTIONS.includes(action)) {
      return null;
    }
    const to: number = this.#arena.fighter(this.#id).position;
    return { from, to, opponentPosition: this.#opponentPosition(), isBehind, isEstimate };
  }

  #opponentPosition(): number {
    return this.#arena.fighter(opponentOf(this.#id)).position;
  }

  /** 自分から見て、相手がどちら側にいるか */
  #sideOfOpponent(): number {
    return Math.sign(this.#opponentPosition() - this.#arena.fighter(this.#id).position);
  }

  #describeAttack(move: AttackKind, startFrame: number, position: number): AttackForecast {
    const strike: Strike | null = this.#strike;
    const opening: Opening | null = this.#opening;
    const impact: number = startFrame + attackSpecOf(move).active.first;
    const isSure: boolean = strike?.isSure ?? false;
    return {
      hitFrame: strike?.frame ?? null,
      isSure,
      isRisky:
        !isSure && opening !== null && canBeHitBetween(opening, Math.abs(opening.position - position), startFrame, impact),
    };
  }

  #step(): void {
    const opponent: Fighter = this.#arena.fighter(opponentOf(this.#id));
    if (opponent.current === null) {
      this.#opening ??= { frame: this.#arena.frame, position: opponent.position, runningMovement: null };
      this.#arena.begin(opponentOf(this.#id), { action: 'wait', frames: MAX_MOVEMENT_FRAMES });
    }
    const hasLanded: boolean = this.#arena
      .step()
      .some((event: BattleEvent): boolean => event.type === 'hit' && event.attacker === this.#id);
    if (hasLanded) {
      this.#strike ??= { frame: this.#arena.frame, isSure: this.#opening === null };
    }
  }
}
