import { Fighter, walkingMotion } from './fighter.ts';
import type { Direction, FighterSegment, Motion, Stance } from './fighter.ts';
import {
  BODY_SPACING,
  HIT_ADVANTAGE,
  KNOCKBACK_FRAMES,
  ROLL_BACK_DISTANCE,
  ROLL_BEHIND_DISTANCE,
  ROLL_FORWARD_LIMIT,
  ROLL_FRAMES,
  attackSpecOf,
  phaseAt,
} from './moves.ts';
import type { ActionKind, AttackKind, AttackSpec, Choice, FramePhase } from './moves.ts';

export type FighterId = 'p1' | 'p2';

/** 勝者がnullなら引き分け */
export interface Outcome {
  readonly winner: FighterId | null;
}

/** 当てられて打ち切られた行動と、そのときの段階 */
export interface InterruptedAction {
  readonly action: ActionKind;
  readonly phase: FramePhase;
}

export interface HitEvent {
  readonly type: 'hit';
  readonly attacker: FighterId;
  readonly move: AttackKind;
  readonly damage: number;
  /** 当てたことで潰した相手の行動。のけぞりや振り向きの途中に当てた場合はnull */
  readonly interrupted: InterruptedAction | null;
  /** 背後に回られた相手が、振り向いている途中に当てたか */
  readonly isTurning: boolean;
}

export interface EvadedEvent {
  readonly type: 'evaded';
  readonly attacker: FighterId;
  readonly move: AttackKind;
}

export type BattleEvent = HitEvent | EvadedEvent;

interface PendingHit {
  readonly attackerId: FighterId;
  readonly move: AttackKind;
  readonly stunEndFrame: number;
}

export const FIGHTER_IDS: readonly FighterId[] = ['p1', 'p2'];
/** 見込みを調べる写しが、途中で決着して止まらないだけの体力 */
const IMAGINARY_HP: number = 1000000;

export function opponentOf(id: FighterId): FighterId {
  return id === 'p1' ? 'p2' : 'p1';
}

/** 2人の動きと当たり判定。何が相手に見えるかは扱わない */
export class Arena {
  readonly #fighters: Readonly<Record<FighterId, Fighter>>;
  #frame: number;
  #outcome: Outcome | null = null;
  /** 最後に攻撃が当たったフレーム。まだ当たっていなければ、どの行動の開始よりも前 */
  #lastHitFrame: number = -1;

  constructor(fighters: Readonly<Record<FighterId, Fighter>>, frame: number) {
    this.#fighters = fighters;
    this.#frame = frame;
  }

  get frame(): number {
    return this.#frame;
  }

  get outcome(): Outcome | null {
    return this.#outcome;
  }

  get lastHitFrame(): number {
    return this.#lastHitFrame;
  }

  fighter(id: FighterId): Fighter {
    return this.#fighters[id];
  }

  /**
   * idの見込みを調べるための写し。
   * 相手の今の行動が分かっていないときは、opponentStanceで止まっているものとみなす。
   */
  imagine(id: FighterId, opponentStance: Stance | null): Arena {
    const opponentId: FighterId = opponentOf(id);
    const self: Fighter = this.#fighters[id].copyWithHp(IMAGINARY_HP);
    const opponent: Fighter =
      opponentStance === null
        ? this.#fighters[opponentId].copyWithHp(IMAGINARY_HP)
        : new Fighter(opponentStance.position, opponentStance.facing, IMAGINARY_HP);
    // 相手の攻撃でこちらの予定がずれると、置いた長さと見込みの表示が食い違う
    opponent.markLanded();
    return new Arena(id === 'p1' ? { p1: self, p2: opponent } : { p1: opponent, p2: self }, this.#frame);
  }

  begin(id: FighterId, choice: Choice): void {
    const fighter: Fighter = this.#fighters[id];
    const gap: number = this.#fighters[opponentOf(id)].position - fighter.position;
    const facing: Direction = this.#facingToOpponent(id);
    fighter.begin(choice, this.#frame, facing, motionOf(choice, facing, Math.abs(gap)));
  }

  /** 1フレーム進め、そのフレームに起きたことを返す */
  step(): readonly BattleEvent[] {
    this.#frame++;
    this.#moveFighters();
    this.#keepSpacing();
    const events: readonly BattleEvent[] = this.#resolveAttacks();
    this.#outcome = this.#judge();
    for (const id of FIGHTER_IDS) {
      this.#finish(id);
    }
    for (const id of FIGHTER_IDS) {
      this.#fighters[id].rememberStance(this.#frame);
    }
    return events;
  }

  /** 今行動を始めたら向く方向 */
  #facingToOpponent(id: FighterId): Direction {
    const fighter: Fighter = this.#fighters[id];
    const gap: number = this.#fighters[opponentOf(id)].position - fighter.position;
    if (gap === 0) {
      return fighter.facing;
    }
    return gap > 0 ? 1 : -1;
  }

  /** 行動を終えたときに相手が背後にいれば、次を選ぶ前に向き直らせる */
  #finish(id: FighterId): void {
    const fighter: Fighter = this.#fighters[id];
    const finished: FighterSegment | null = fighter.finishIfDone(this.#frame);
    if (finished === null || this.#outcome !== null) {
      return;
    }
    if (this.#needsTurnAfter(id, finished)) {
      fighter.beginTurn(this.#frame);
      return;
    }
    fighter.face(this.#facingToOpponent(id));
  }

  /** 前転は転がり終わりに相手の方を向くので、回り込んだ側は振り向かなくてよい */
  #needsTurnAfter(id: FighterId, segment: FighterSegment): boolean {
    const isFacingAway: boolean = this.#facingToOpponent(id) !== this.#fighters[id].facing;
    const canFaceFreely: boolean = segment.kind === 'turn' || (segment.kind === 'action' && segment.action === 'rollForward');
    return isFacingAway && !canFaceFreely;
  }

  #moveFighters(): void {
    for (const id of FIGHTER_IDS) {
      const fighter: Fighter = this.#fighters[id];
      const blocked: number = fighter.moveBy(fighter.displacementAt(this.#frame));
      if (fighter.current?.kind === 'stun') {
        // 壁際でのけぞりが消えると密着のまま攻め続けられるので、代わりに攻撃側を下げる
        this.#fighters[opponentOf(id)].moveBy(-blocked);
      }
    }
  }

  #keepSpacing(): void {
    const { p1, p2 }: Readonly<Record<FighterId, Fighter>> = this.#fighters;
    if (p1.isPassingAt(this.#frame) || p2.isPassingAt(this.#frame)) {
      return;
    }
    const overlap: number = BODY_SPACING - Math.abs(p2.position - p1.position);
    if (overlap <= 0) {
      return;
    }
    const p1Side: Direction = this.#sideOfP1();
    const share: number = this.#p1ShareOfRetreat();
    const p1Blocked: number = p1.moveBy(p1Side * overlap * share);
    const p2Blocked: number = p2.moveBy(-p1Side * overlap * (1 - share));
    p2.moveBy(-p1Blocked);
    p1.moveBy(-p2Blocked);
  }

  /** p1が相手のどちら側にいるか。前転でちょうど重なったら、転がった向きの奥側とみなす */
  #sideOfP1(): Direction {
    const { p1, p2 }: Readonly<Record<FighterId, Fighter>> = this.#fighters;
    if (p1.position !== p2.position) {
      return p1.position > p2.position ? 1 : -1;
    }
    if (p1.isDoing('rollForward')) {
      return p1.facing;
    }
    return p2.facing === 1 ? -1 : 1;
  }

  /** 重なりを解消するとき、p1が引き受ける割合。歩いて押した側だけを戻し、押された側は動かさない */
  #p1ShareOfRetreat(): number {
    const isP1Walking: boolean = this.#fighters.p1.isDoing('forward');
    const isP2Walking: boolean = this.#fighters.p2.isDoing('forward');
    if (isP1Walking === isP2Walking) {
      return 0.5;
    }
    return isP1Walking ? 1 : 0;
  }

  #resolveAttacks(): readonly BattleEvent[] {
    // 先に全部の当たりを調べてから反映しないと、相打ちがp1の一方的な勝ちになる
    const hits: PendingHit[] = [];
    const events: BattleEvent[] = [];
    for (const attackerId of FIGHTER_IDS) {
      const attacker: Fighter = this.#fighters[attackerId];
      const move: AttackKind | null = attacker.activeAttackAt(this.#frame);
      if (move === null || attacker.current === null || !this.#isInReach(attackerId, move)) {
        continue;
      }
      if (!this.#fighters[opponentOf(attackerId)].isInvincibleAt(this.#frame)) {
        hits.push({ attackerId, move, stunEndFrame: attacker.current.endFrame + HIT_ADVANTAGE });
        continue;
      }
      if (this.#frame - attacker.current.startFrame === attackSpecOf(move).active.last) {
        events.push({ type: 'evaded', attacker: attackerId, move });
      }
    }
    events.push(...hits.map((hit: PendingHit): HitEvent => this.#describeHit(hit)));
    this.#applyHits(hits);
    return events;
  }

  #describeHit(hit: PendingHit): HitEvent {
    const target: FighterSegment | null = this.#fighters[opponentOf(hit.attackerId)].current;
    return {
      type: 'hit',
      attacker: hit.attackerId,
      move: hit.move,
      damage: attackSpecOf(hit.move).damage,
      interrupted:
        target?.kind === 'action'
          ? { action: target.action, phase: phaseAt(target.action, target.total, this.#frame - target.startFrame) }
          : null,
      isTurning: target?.kind === 'turn',
    };
  }

  #applyHits(hits: readonly PendingHit[]): void {
    if (hits.length > 0) {
      this.#lastHitFrame = this.#frame;
    }
    for (const hit of hits) {
      const attacker: Fighter = this.#fighters[hit.attackerId];
      const spec: AttackSpec = attackSpecOf(hit.move);
      attacker.markLanded();
      this.#fighters[opponentOf(hit.attackerId)].sufferHit(spec.damage, this.#frame, hit.stunEndFrame, {
        direction: attacker.facing,
        distance: spec.knockback,
        frames: { first: 1, last: KNOCKBACK_FRAMES },
      });
    }
  }

  #isInReach(attackerId: FighterId, move: AttackKind): boolean {
    const attacker: Fighter = this.#fighters[attackerId];
    const gap: number = this.#fighters[opponentOf(attackerId)].position - attacker.position;
    return gap * attacker.facing >= 0 && Math.abs(gap) <= attackSpecOf(move).reach;
  }

  #judge(): Outcome | null {
    const isP1Down: boolean = this.#fighters.p1.hp === 0;
    const isP2Down: boolean = this.#fighters.p2.hp === 0;
    if (!isP1Down && !isP2Down) {
      return null;
    }
    if (isP1Down && isP2Down) {
      return { winner: null };
    }
    return { winner: isP1Down ? 'p2' : 'p1' };
  }
}

function motionOf(choice: Choice, facing: Direction, distanceToOpponent: number): Motion | null {
  const backward: Direction = facing === 1 ? -1 : 1;
  switch (choice.action) {
    case 'forward':
      return walkingMotion(facing, choice.frames);
    case 'back':
      return walkingMotion(backward, choice.frames);
    case 'rollForward':
      return { direction: facing, distance: rollForwardDistance(distanceToOpponent), frames: ROLL_FRAMES };
    case 'rollBack':
      return { direction: backward, distance: ROLL_BACK_DISTANCE, frames: ROLL_FRAMES };
    case 'small':
    case 'large':
    case 'spotDodge':
    case 'wait':
      return null;
  }
}

/** 相手の背後まで転がる。遠すぎれば、届くところまで近づく */
function rollForwardDistance(distanceToOpponent: number): number {
  return Math.min(ROLL_FORWARD_LIMIT, distanceToOpponent + ROLL_BEHIND_DISTANCE);
}
