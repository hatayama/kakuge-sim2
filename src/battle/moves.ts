/**
 * 技の性能表。時間はフレーム（1/60秒）、長さはセンチメートル。
 * 駆け引きの調整はこのファイルの数字だけで済むようにする。
 */

export type AttackKind = 'small' | 'large';
export type MovementKind = 'back' | 'wait' | 'forward';
export type DodgeKind = 'spotDodge' | 'rollForward' | 'rollBack';
export type TechniqueKind = AttackKind | DodgeKind;
export type ActionKind = TechniqueKind | MovementKind;

/** 待つ・歩く。続ける長さを自由に決められる */
export interface MovementChoice {
  readonly action: MovementKind;
  /** 終わりの隙を含まない、続けるフレーム数 */
  readonly frames: number;
}

/** 攻撃・回避。長さは技ごとに決まっている */
export interface TechniqueChoice {
  readonly action: TechniqueKind;
}

export type Choice = MovementChoice | TechniqueChoice;

export type FramePhase = 'startup' | 'active' | 'recovery' | 'invincible' | 'move' | 'wait';

/** 行動の開始を0としたとき、firstフレーム目からlastフレーム目まで（両端を含む） */
export interface FrameRange {
  readonly first: number;
  readonly last: number;
}

export interface AttackSpec {
  readonly active: FrameRange;
  readonly reach: number;
  readonly damage: number;
  readonly knockback: number;
}

export interface ActionSpec {
  readonly label: string;
  /** 隙まで含めた全体の長さ。自由に決められる行動ではnull */
  readonly total: number | null;
  readonly attack: AttackSpec | null;
  readonly invincible: FrameRange | null;
}

export interface PhaseSpan extends FrameRange {
  readonly phase: FramePhase;
}

export const STAGE_HALF_WIDTH: number = 500;
export const BODY_SPACING: number = 50;
export const DEFAULT_HP: number = 100;
export const DEFAULT_START_DISTANCE: number = 320;

/** 人間の反応速度の代わり。相手の動きは、このフレーム数だけ遅れて伝わる */
export const REACTION_FRAMES: number = 20;

/**
 * 攻撃を当てた側が、当てられた側より何フレーム先に動けるか。
 * ガードがないので、4以上にすると最速の小攻撃をその場回避でもかわせず、永久コンボになる。
 */
export const HIT_ADVANTAGE: number = 2;

/**
 * 背後に回られた側が、次の行動を選ぶ前に向き直る時間。
 * 小攻撃を前転でかわしたとき、回り込んだ側と同時に動けるようになる長さにしてある。
 */
export const TURN_FRAMES: number = 8;

export const KNOCKBACK_FRAMES: number = 8;
/** 歩きが1フレームに進む長さ */
export const WALK_SPEED: number = 4;
export const MAX_MOVEMENT_FRAMES: number = 60;
/** 待つ・歩くのあとの隙。様子見だけで得をしないように、途中で切り上げたときにも必ず払わせる */
export const MOVEMENT_RECOVERY: number = 3;
export const ROLL_FRAMES: FrameRange = { first: 3, last: 22 };
export const ROLL_BACK_DISTANCE: number = 160;
/** 前転は、相手をこれだけ通り過ぎた背後まで転がる */
export const ROLL_BEHIND_DISTANCE: number = 80;
/** 前転で動ける上限。試合開始の間合いからでも、背後まで届く長さにする */
export const ROLL_FORWARD_LIMIT: number = DEFAULT_START_DISTANCE + ROLL_BEHIND_DISTANCE;

const ACTION_SPECS: Readonly<Record<ActionKind, ActionSpec>> = {
  back: { label: '後退', total: null, attack: null, invincible: null },
  wait: { label: '待つ', total: null, attack: null, invincible: null },
  forward: { label: '前進', total: null, attack: null, invincible: null },
  small: {
    label: '小攻撃',
    total: 30,
    attack: { active: { first: 5, last: 7 }, reach: 100, damage: 10, knockback: 30 },
    invincible: null,
  },
  large: {
    label: '大攻撃',
    total: 70,
    attack: { active: { first: 18, last: 21 }, reach: 220, damage: 30, knockback: 140 },
    invincible: null,
  },
  spotDodge: { label: 'その場回避', total: 22, attack: null, invincible: { first: 2, last: 14 } },
  rollForward: { label: '前転', total: 38, attack: null, invincible: ROLL_FRAMES },
  rollBack: { label: '後転', total: 38, attack: null, invincible: ROLL_FRAMES },
};

export const ATTACK_KINDS: readonly AttackKind[] = ['small', 'large'];

export function actionSpecOf(kind: ActionKind): ActionSpec {
  return ACTION_SPECS[kind];
}

export function attackSpecOf(move: AttackKind): AttackSpec {
  const attack: AttackSpec | null = actionSpecOf(move).attack;
  if (attack === null) {
    throw new Error(`${move} has no attack data`);
  }
  return attack;
}

export function contains(range: FrameRange, frame: number): boolean {
  return range.first <= frame && frame <= range.last;
}

export function isAttack(kind: ActionKind): kind is AttackKind {
  return kind === 'small' || kind === 'large';
}

export function isMovementKind(kind: ActionKind): kind is MovementKind {
  return actionSpecOf(kind).total === null;
}

export function isMovement(choice: Choice): choice is MovementChoice {
  return 'frames' in choice;
}

/** 隙まで含めた全体の長さ */
export function totalFramesOf(choice: Choice): number {
  if (isMovement(choice)) {
    return choice.frames + MOVEMENT_RECOVERY;
  }
  const { total }: ActionSpec = actionSpecOf(choice.action);
  if (total === null) {
    throw new Error(`${choice.action} needs frames`);
  }
  return total;
}

/** 全体でtotalフレームの行動を、発生・持続・無敵・隙などの区間に分ける */
export function phasesOf(kind: ActionKind, total: number): readonly PhaseSpan[] {
  const spec: ActionSpec = actionSpecOf(kind);
  if (spec.attack !== null) {
    return splitAround('active', spec.attack.active, total);
  }
  if (spec.invincible !== null) {
    return splitAround('invincible', spec.invincible, total);
  }
  const lastMovingFrame: number = total - MOVEMENT_RECOVERY;
  return [
    { phase: kind === 'wait' ? 'wait' : 'move', first: 1, last: lastMovingFrame },
    { phase: 'recovery', first: lastMovingFrame + 1, last: total },
  ];
}

export function phaseAt(kind: ActionKind, total: number, frame: number): FramePhase {
  const span: PhaseSpan | undefined = phasesOf(kind, total).find((phase: PhaseSpan): boolean => contains(phase, frame));
  if (span === undefined) {
    throw new Error(`frame ${frame} is outside of ${kind}`);
  }
  return span.phase;
}

function splitAround(phase: FramePhase, range: FrameRange, total: number): readonly PhaseSpan[] {
  return [
    { phase: 'startup', first: 1, last: range.first - 1 },
    { phase, first: range.first, last: range.last },
    { phase: 'recovery', first: range.last + 1, last: total },
  ];
}
