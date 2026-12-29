import { Fighter } from './fighter.ts';
import type { ActionSegment, Direction, FighterRecord, FighterSegment, Motion, StunSegment } from './fighter.ts';
import {
  BODY_SPACING,
  DEFAULT_HP,
  DEFAULT_START_DISTANCE,
  HIT_ADVANTAGE,
  KNOCKBACK_FRAMES,
  REACTION_FRAMES,
  ROLL_BACK_DISTANCE,
  ROLL_BEHIND_DISTANCE,
  ROLL_FORWARD_LIMIT,
  ROLL_FRAMES,
  WALK_DISTANCE,
  actionSpecOf,
  phaseAt,
} from './moves.ts';
import type { ActionKind, AttackKind, AttackSpec, FramePhase } from './moves.ts';

export type FighterId = 'p1' | 'p2';
export type BattlePhase = 'awaitingInput' | 'running' | 'finished';

/** まだ見えていない間の相手。続けて何をしたかも、もう終わったかも分からない */
export interface HiddenSegment {
  readonly kind: 'hidden';
  readonly startFrame: number;
}

export type TimelineSegment = ActionSegment | StunSegment | HiddenSegment;

export interface FighterObservation {
  readonly position: number;
  readonly facing: Direction;
  readonly hp: number;
  /** 硬直が解けて、行動を選べる状態か。相手については、確実に分かるときだけtrue */
  readonly isChoosing: boolean;
  /** 古い順。isChoosingでなければ、最後の要素が今の行動 */
  readonly timeline: readonly TimelineSegment[];
}

/** 勝者がnullなら引き分け */
export interface Outcome {
  readonly winner: FighterId | null;
}

/** 片方の立場から見える戦況。隠れている情報は含まない */
export interface BattleObservation {
  readonly frame: number;
  readonly self: FighterObservation;
  readonly opponent: FighterObservation;
  readonly distance: number;
  /** 今すぐ出せば、見えている隙に必ず当たる攻撃 */
  readonly sureHits: readonly AttackKind[];
  readonly outcome: Outcome | null;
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
  /** 当てたことで潰した相手の行動。のけぞり中に当てた場合はnull */
  readonly interrupted: InterruptedAction | null;
}

export interface EvadedEvent {
  readonly type: 'evaded';
  readonly attacker: FighterId;
  readonly move: AttackKind;
}

export type BattleEvent = HitEvent | EvadedEvent;

export interface BattleSetup {
  readonly positions?: Readonly<Record<FighterId, number>>;
  readonly hp?: number;
}

interface PendingHit {
  readonly attackerId: FighterId;
  readonly move: AttackKind;
  readonly stunEndFrame: number;
}

const FIGHTER_IDS: readonly FighterId[] = ['p1', 'p2'];

function opponentOf(id: FighterId): FighterId {
  return id === 'p1' ? 'p2' : 'p1';
}

/**
 * 1試合の進行役。
 *
 * 使い方: phaseがawaitingInputなら、awaiting()の全員分の行動をsubmit()へ渡す。
 * runningの間はstep()で1フレームずつ進める。表示やCPUの判断にはobserve()の結果だけを使う。
 */
export class Battle {
  readonly #fighters: Readonly<Record<FighterId, Fighter>>;
  #frame: number = 0;
  #outcome: Outcome | null = null;
  /** 最後に攻撃が当たったフレーム。まだ当たっていなければ、どの行動の開始よりも前 */
  #lastHitFrame: number = -1;

  constructor(setup: BattleSetup = {}) {
    const positions: Readonly<Record<FighterId, number>> = setup.positions ?? {
      p1: -DEFAULT_START_DISTANCE / 2,
      p2: DEFAULT_START_DISTANCE / 2,
    };
    const hp: number = setup.hp ?? DEFAULT_HP;
    this.#fighters = { p1: new Fighter(positions.p1, 1, hp), p2: new Fighter(positions.p2, -1, hp) };
  }

  get phase(): BattlePhase {
    if (this.#outcome !== null) {
      return 'finished';
    }
    return this.awaiting().length > 0 ? 'awaitingInput' : 'running';
  }

  /** 硬直が解けて、行動を選ぶ必要がある側 */
  awaiting(): readonly FighterId[] {
    if (this.#outcome !== null) {
      return [];
    }
    return FIGHTER_IDS.filter((id: FighterId): boolean => this.#fighters[id].current === null);
  }

  /**
   * 選ばれた行動を同時に始める。
   * 片方だけ先に受け付けると後出しができてしまうため、awaiting()の全員分をまとめて渡す必要がある。
   */
  submit(choices: Readonly<Partial<Record<FighterId, ActionKind>>>): void {
    const awaiting: readonly FighterId[] = this.awaiting();
    for (const id of FIGHTER_IDS) {
      if (awaiting.includes(id) !== (choices[id] !== undefined)) {
        throw new Error(`choices must cover exactly the awaiting fighters: ${awaiting.join(', ')}`);
      }
    }
    for (const id of awaiting) {
      this.#begin(id, choices[id] as ActionKind);
    }
  }

  /** 1フレーム進め、そのフレームに起きたことを返す */
  step(): readonly BattleEvent[] {
    if (this.phase !== 'running') {
      throw new Error(`cannot step while ${this.phase}`);
    }
    this.#frame++;
    this.#moveFighters();
    this.#keepSpacing();
    const events: readonly BattleEvent[] = this.#resolveAttacks();
    this.#outcome = this.#judge();
    for (const id of FIGHTER_IDS) {
      this.#fighters[id].finishIfDone(this.#frame);
    }
    return events;
  }

  /** idの側から見える戦況を返す */
  observe(id: FighterId): BattleObservation {
    const self: FighterObservation = this.#observeOpenly(id);
    const opponent: FighterObservation = this.#observeAsOpponent(opponentOf(id));
    return {
      frame: this.#frame,
      self,
      opponent,
      distance: Math.abs(opponent.position - self.position),
      sureHits: this.#sureHitsOf(id),
      outcome: this.#outcome,
    };
  }

  #begin(id: FighterId, action: ActionKind): void {
    const fighter: Fighter = this.#fighters[id];
    const gap: number = this.#fighters[opponentOf(id)].position - fighter.position;
    const facing: Direction = this.#facingToOpponent(id);
    fighter.begin(action, this.#frame, facing, motionOf(action, facing, Math.abs(gap)));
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
          ? { action: target.action, phase: phaseAt(target.action, this.#frame - target.startFrame) }
          : null,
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

  #observeOpenly(id: FighterId): FighterObservation {
    const fighter: Fighter = this.#fighters[id];
    return {
      position: fighter.position,
      facing: fighter.facing,
      hp: fighter.hp,
      isChoosing: fighter.current === null,
      timeline: segmentsOf(fighter.records),
    };
  }

  #observeAsOpponent(id: FighterId): FighterObservation {
    const open: FighterObservation = this.#observeOpenly(id);
    const records: readonly FighterRecord[] = this.#fighters[id].records;
    const firstHiddenIndex: number = records.findIndex(({ segment }: FighterRecord): boolean => this.#isHidden(segment));
    const firstHidden: FighterRecord | undefined = records[firstHiddenIndex];
    if (firstHidden === undefined) {
      return open;
    }
    // 位置の変化や、行動が終わったことだけでも正体の見当がつくため、見えなくなる直前の姿を見せる
    const visible: readonly FighterSegment[] = segmentsOf(records.slice(0, firstHiddenIndex));
    return {
      ...open,
      ...firstHidden.startStance,
      isChoosing: false,
      timeline: [...visible, { kind: 'hidden', startFrame: firstHidden.segment.startFrame }],
    };
  }

  /** 攻撃が当たると、そこまでの動きはすべて明らかになる */
  #isHidden(segment: FighterSegment): boolean {
    const visibleUntil: number = Math.max(this.#frame - REACTION_FRAMES, this.#lastHitFrame);
    return this.#outcome === null && segment.startFrame > visibleUntil;
  }

  #sureHitsOf(id: FighterId): readonly AttackKind[] {
    const opponentAction: FighterSegment | null = this.#fighters[opponentOf(id)].current;
    if (this.#fighters[id].current !== null || opponentAction === null || this.#isHidden(opponentAction)) {
      return [];
    }
    const attacks: readonly AttackKind[] = ['small', 'large'];
    return attacks.filter((move: AttackKind): boolean => this.#willLand(id, move));
  }

  #willLand(id: FighterId, move: AttackKind): boolean {
    const opponent: Fighter = this.#fighters[opponentOf(id)];
    const facing: Direction = this.#facingToOpponent(id);
    const spec: AttackSpec = attackSpecOf(move);
    const endFrame: number = opponent.current?.endFrame ?? this.#frame;
    const lastFrame: number = Math.min(this.#frame + spec.active.last, endFrame);
    for (let frame: number = this.#frame + spec.active.first; frame <= lastFrame; frame++) {
      const gap: number = (opponent.projectedPosition(this.#frame, frame) - this.#fighters[id].position) * facing;
      // 振り始めた向きは変えられないので、前転で背後へ抜けられたら当たらない
      if (!opponent.isInvincibleAt(frame) && gap > 0 && gap <= spec.reach) {
        return true;
      }
    }
    return false;
  }
}

function segmentsOf(records: readonly FighterRecord[]): readonly FighterSegment[] {
  return records.map(({ segment }: FighterRecord): FighterSegment => segment);
}

function attackSpecOf(move: AttackKind): AttackSpec {
  const attack: AttackSpec | null = actionSpecOf(move).attack;
  if (attack === null) {
    throw new Error(`${move} has no attack data`);
  }
  return attack;
}

function motionOf(action: ActionKind, facing: Direction, distanceToOpponent: number): Motion | null {
  const backward: Direction = facing === 1 ? -1 : 1;
  switch (action) {
    case 'forward':
      return { direction: facing, distance: WALK_DISTANCE, frames: { first: 1, last: actionSpecOf(action).total } };
    case 'back':
      return { direction: backward, distance: WALK_DISTANCE, frames: { first: 1, last: actionSpecOf(action).total } };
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
