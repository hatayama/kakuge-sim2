import {
  MOVEMENT_RECOVERY,
  STAGE_HALF_WIDTH,
  TURN_FRAMES,
  WALK_SPEED,
  actionSpecOf,
  contains,
  isAttack,
  isMovementKind,
  totalFramesOf,
} from './moves.ts';
import type { ActionKind, ActionSpec, AttackKind, AttackSpec, Choice, FrameRange, MovementKind } from './moves.ts';

/** 1は右、-1は左 */
export type Direction = 1 | -1;

export interface ActionSegment {
  readonly kind: 'action';
  readonly action: ActionKind;
  readonly startFrame: number;
  readonly endFrame: number;
  /** 隙まで含めた全体の長さ。打ち切られた技では、打ち切られなかった場合の長さ */
  readonly total: number;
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

/** 立ち位置と向き */
export interface Stance {
  readonly position: number;
  readonly facing: Direction;
}

export type FighterSegment = ActionSegment | StunSegment | TurnSegment;

/** 行動や、のけぞりに伴う等速の移動 */
export interface Motion {
  readonly direction: Direction;
  readonly distance: number;
  readonly frames: FrameRange;
}

/** 途中で長さを変えられる、待つ・歩くの今の状態 */
export interface RunningMovement {
  readonly action: MovementKind;
  readonly frames: number;
  /** すでに過ぎた長さ。これより短くはできない */
  readonly elapsed: number;
}

/** 1人分の状態。相手との関係（当たり判定や押し合い）は扱わない */
export class Fighter {
  #position: number;
  #facing: Direction;
  #hp: number;
  #current: FighterSegment | null = null;
  #motion: Motion | null = null;
  #hasLanded: boolean = false;
  readonly #finished: FighterSegment[] = [];
  /** 添字のフレームが終わったときの姿。相手には遅れて見せるため、過去のものも残す */
  readonly #stances: Stance[] = [];

  constructor(position: number, facing: Direction, hp: number) {
    this.#position = position;
    this.#facing = facing;
    this.#hp = hp;
    this.rememberStance(0);
  }

  /** 今の行動の続きから始まる写し。過去の行動は持たない */
  copyWithHp(hp: number): Fighter {
    const copy: Fighter = new Fighter(this.#position, this.#facing, hp);
    copy.#current = this.#current;
    copy.#motion = this.#motion;
    copy.#hasLanded = this.#hasLanded;
    return copy;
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
    return this.#current;
  }

  /** 古い順の行動。今の行動があれば最後に含む */
  get segments(): readonly FighterSegment[] {
    return this.#current === null ? [...this.#finished] : [...this.#finished, this.#current];
  }

  rememberStance(frame: number): void {
    this.#stances[frame] = { position: this.#position, facing: this.#facing };
  }

  /** 試合の始めからframeまでの姿。添字が時刻になる */
  pathUntil(frame: number): readonly Stance[] {
    return this.#stances.slice(0, frame + 1);
  }

  stanceAt(frame: number): Stance {
    const stance: Stance | undefined = this.#stances[frame];
    if (stance === undefined) {
      throw new Error(`no stance at frame ${frame}`);
    }
    return stance;
  }

  begin(choice: Choice, frame: number, facing: Direction, motion: Motion | null): void {
    const total: number = totalFramesOf(choice);
    this.#facing = facing;
    this.#motion = motion;
    this.#hasLanded = false;
    this.#current = {
      kind: 'action', action: choice.action, startFrame: frame, endFrame: frame + total, total, isInterrupted: false,
    };
  }

  /** 向き直り始める。向きが変わるのは終わったとき */
  beginTurn(frame: number): void {
    this.#motion = null;
    this.#current = { kind: 'turn', startFrame: frame, endFrame: frame + TURN_FRAMES, isInterrupted: false };
  }

  face(facing: Direction): void {
    this.#facing = facing;
  }

  /** 終わりの隙に入る前の、待つ・歩く。それ以外の最中ならnull */
  runningMovementAt(frame: number): RunningMovement | null {
    if (this.#current?.kind !== 'action') {
      return null;
    }
    const { action, startFrame, total }: ActionSegment = this.#current;
    const frames: number = total - MOVEMENT_RECOVERY;
    const elapsed: number = frame - startFrame;
    if (!isMovementKind(action) || elapsed > frames) {
      return null;
    }
    return { action, frames, elapsed };
  }

  /** 途中の待つ・歩くを、始めから数えてframesフレームの長さに変える */
  resizeMovement(frames: number, frame: number): void {
    const running: RunningMovement | null = this.runningMovementAt(frame);
    if (running === null || this.#current?.kind !== 'action' || frames < running.elapsed || frames < 1) {
      throw new Error(`cannot resize to ${frames} at frame ${frame}`);
    }
    const total: number = frames + MOVEMENT_RECOVERY;
    this.#current = { ...this.#current, total, endFrame: this.#current.startFrame + total };
    if (this.#motion !== null) {
      this.#motion = walkingMotion(this.#motion.direction, frames);
    }
  }

  /** 攻撃を食らい、今の行動を打ち切って、斬った相手の方を向いてのけぞる */
  sufferHit(damage: number, frame: number, stunEndFrame: number, knockback: Motion): void {
    if (this.#current !== null) {
      this.#finished.push(interruptedAt(this.#current, frame, this.runningMovementAt(frame)));
    }
    this.#hp = Math.max(0, this.#hp - damage);
    this.#facing = knockback.direction === 1 ? -1 : 1;
    this.#motion = knockback;
    this.#current = { kind: 'stun', startFrame: frame, endFrame: stunEndFrame, isInterrupted: false };
  }

  markLanded(): void {
    this.#hasLanded = true;
  }

  /** 今の行動が終わっていれば片付けて、終わったものを返す。続いていればnull */
  finishIfDone(frame: number): FighterSegment | null {
    const finished: FighterSegment | null = this.#current;
    if (finished === null || frame < finished.endFrame) {
      return null;
    }
    this.#finished.push(finished);
    this.#current = null;
    this.#motion = null;
    return finished;
  }

  /** このフレームに動く量（右が正） */
  displacementAt(frame: number): number {
    if (this.#current === null || this.#motion === null) {
      return 0;
    }
    if (!contains(this.#motion.frames, frame - this.#current.startFrame)) {
      return 0;
    }
    const frameCount: number = this.#motion.frames.last - this.#motion.frames.first + 1;
    return (this.#motion.direction * this.#motion.distance) / frameCount;
  }

  /** 壁を越えないように動き、壁に阻まれて動けなかった量を返す */
  moveBy(displacement: number): number {
    const desired: number = this.#position + displacement;
    this.#position = Math.min(STAGE_HALF_WIDTH, Math.max(-STAGE_HALF_WIDTH, desired));
    return desired - this.#position;
  }

  isInvincibleAt(frame: number): boolean {
    if (this.#current?.kind !== 'action') {
      return false;
    }
    const invincible: FrameRange | null = actionSpecOf(this.#current.action).invincible;
    return invincible !== null && contains(invincible, frame - this.#current.startFrame);
  }

  /** 前転で相手をすり抜けている最中か */
  isPassingAt(frame: number): boolean {
    return this.isDoing('rollForward') && this.isInvincibleAt(frame);
  }

  isDoing(action: ActionKind): boolean {
    return this.#current?.kind === 'action' && this.#current.action === action;
  }

  /** このフレームに判定が出ていて、まだ当てていない攻撃 */
  activeAttackAt(frame: number): AttackKind | null {
    if (this.#current?.kind !== 'action' || this.#hasLanded) {
      return null;
    }
    const action: ActionKind = this.#current.action;
    if (!isAttack(action)) {
      return null;
    }
    const spec: ActionSpec = actionSpecOf(action);
    const attack: AttackSpec | null = spec.attack;
    return attack !== null && contains(attack.active, frame - this.#current.startFrame) ? action : null;
  }
}

export function walkingMotion(direction: Direction, frames: number): Motion {
  return { direction, distance: frames * WALK_SPEED, frames: { first: 1, last: frames } };
}

/** 打ち切られた行動。歩くつもりだった残りの長さは、相手に予定を明かすことになるので残さない */
function interruptedAt(segment: FighterSegment, frame: number, running: RunningMovement | null): FighterSegment {
  if (segment.kind === 'action' && running !== null) {
    return { ...segment, endFrame: frame, total: running.elapsed + MOVEMENT_RECOVERY, isInterrupted: true };
  }
  return { ...segment, endFrame: frame, isInterrupted: true };
}
