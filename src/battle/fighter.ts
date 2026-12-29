import { STAGE_HALF_WIDTH, TURN_FRAMES, actionSpecOf, contains } from './moves.ts';
import type { ActionKind, ActionSpec, AttackKind, AttackSpec, FrameRange } from './moves.ts';

/** 1は右、-1は左 */
export type Direction = 1 | -1;

export interface ActionSegment {
  readonly kind: 'action';
  readonly action: ActionKind;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly isInterrupted: boolean;
}

export interface StunSegment {
  readonly kind: 'stun';
  readonly startFrame: number;
  readonly endFrame: number;
  readonly isInterrupted: boolean;
}

/** 背後に回られて、向き直っている間 */
export interface TurnSegment {
  readonly kind: 'turn';
  readonly startFrame: number;
  readonly endFrame: number;
  readonly isInterrupted: boolean;
}

/** 立ち位置と向き。行動を隠している間、相手には始めた瞬間のものを見せる */
export interface Stance {
  readonly position: number;
  readonly facing: Direction;
}

export type FighterSegment = ActionSegment | StunSegment | TurnSegment;

/** 行動と、それを始めた瞬間の姿の組 */
export interface FighterRecord {
  readonly segment: FighterSegment;
  readonly startStance: Stance;
}

/** 行動や、のけぞりに伴う等速の移動 */
export interface Motion {
  readonly direction: Direction;
  readonly distance: number;
  readonly frames: FrameRange;
}

/** 1人分の状態。相手との関係（当たり判定や押し合い）は扱わない */
export class Fighter {
  #position: number;
  #facing: Direction;
  #hp: number;
  #current: FighterRecord | null = null;
  #motion: Motion | null = null;
  #hasLanded: boolean = false;
  readonly #finished: FighterRecord[] = [];

  constructor(position: number, facing: Direction, hp: number) {
    this.#position = position;
    this.#facing = facing;
    this.#hp = hp;
  }

  get position(): number {
    return this.#position;
  }

  get facing(): Direction {
    return this.#facing;
  }

  get hp(): number {
    return this.#hp;
  }

  get current(): FighterSegment | null {
    return this.#current?.segment ?? null;
  }

  /** 古い順の行動。今の行動があれば最後に含む */
  get records(): readonly FighterRecord[] {
    return this.#current === null ? [...this.#finished] : [...this.#finished, this.#current];
  }

  begin(action: ActionKind, frame: number, facing: Direction, motion: Motion | null): void {
    this.#facing = facing;
    this.#motion = motion;
    this.#hasLanded = false;
    this.#record({
      kind: 'action',
      action,
      startFrame: frame,
      endFrame: frame + actionSpecOf(action).total,
      isInterrupted: false,
    });
  }

  /** 向き直り始める。向きが変わるのは終わったとき */
  beginTurn(frame: number): void {
    this.#motion = null;
    this.#record({ kind: 'turn', startFrame: frame, endFrame: frame + TURN_FRAMES, isInterrupted: false });
  }

  face(facing: Direction): void {
    this.#facing = facing;
  }

  /** 攻撃を食らい、今の行動を打ち切って、斬った相手の方を向いてのけぞる */
  sufferHit(damage: number, frame: number, stunEndFrame: number, knockback: Motion): void {
    if (this.#current !== null) {
      const interrupted: FighterSegment = { ...this.#current.segment, endFrame: frame, isInterrupted: true };
      this.#finished.push({ ...this.#current, segment: interrupted });
    }
    this.#hp = Math.max(0, this.#hp - damage);
    this.#facing = knockback.direction === 1 ? -1 : 1;
    this.#motion = knockback;
    this.#record({ kind: 'stun', startFrame: frame, endFrame: stunEndFrame, isInterrupted: false });
  }

  markLanded(): void {
    this.#hasLanded = true;
  }

  /** 今の行動が終わっていれば片付けて、終わったものを返す。続いていればnull */
  finishIfDone(frame: number): FighterSegment | null {
    if (this.#current === null || frame < this.#current.segment.endFrame) {
      return null;
    }
    const { segment }: FighterRecord = this.#current;
    this.#finished.push(this.#current);
    this.#current = null;
    this.#motion = null;
    return segment;
  }

  /** このフレームに動く量（右が正） */
  displacementAt(frame: number): number {
    if (this.current === null || this.#motion === null) {
      return 0;
    }
    if (!contains(this.#motion.frames, frame - this.current.startFrame)) {
      return 0;
    }
    const frameCount: number = this.#motion.frames.last - this.#motion.frames.first + 1;
    return (this.#motion.direction * this.#motion.distance) / frameCount;
  }

  /** 壁を越えないように動き、壁に阻まれて動けなかった量を返す */
  moveBy(displacement: number): number {
    const desired: number = this.#position + displacement;
    this.#position = clampToStage(desired);
    return desired - this.#position;
  }

  /** 今の行動を続けた場合の、将来の位置 */
  projectedPosition(fromFrame: number, toFrame: number): number {
    let position: number = this.#position;
    for (let frame: number = fromFrame + 1; frame <= toFrame; frame++) {
      position = clampToStage(position + this.displacementAt(frame));
    }
    return position;
  }

  isInvincibleAt(frame: number): boolean {
    if (this.current?.kind !== 'action') {
      return false;
    }
    const invincible: FrameRange | null = actionSpecOf(this.current.action).invincible;
    return invincible !== null && contains(invincible, frame - this.current.startFrame);
  }

  /** 前転で相手をすり抜けている最中か */
  isPassingAt(frame: number): boolean {
    return this.isDoing('rollForward') && this.isInvincibleAt(frame);
  }

  isDoing(action: ActionKind): boolean {
    return this.current?.kind === 'action' && this.current.action === action;
  }

  /** このフレームに判定が出ていて、まだ当てていない攻撃 */
  activeAttackAt(frame: number): AttackKind | null {
    if (this.current?.kind !== 'action' || this.#hasLanded) {
      return null;
    }
    const action: ActionKind = this.current.action;
    if (action !== 'small' && action !== 'large') {
      return null;
    }
    const spec: ActionSpec = actionSpecOf(action);
    const attack: AttackSpec | null = spec.attack;
    return attack !== null && contains(attack.active, frame - this.current.startFrame) ? action : null;
  }

  #record(segment: FighterSegment): void {
    this.#current = { segment, startStance: { position: this.#position, facing: this.#facing } };
  }
}

function clampToStage(position: number): number {
  return Math.min(STAGE_HALF_WIDTH, Math.max(-STAGE_HALF_WIDTH, position));
}
