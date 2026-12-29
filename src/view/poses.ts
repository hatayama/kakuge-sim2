import { MOVEMENT_RECOVERY, isMovementKind } from '../battle/index.ts';
import type { ActionKind } from '../battle/index.ts';

/** 足元の中心を原点、前を+x、上を+yとしたメートル座標 */
export interface Point {
  readonly x: number;
  readonly y: number;
}

/** 手足の先の位置だけを決めた姿勢。ひじとひざは描くときに求める */
export interface Pose {
  readonly hip: Point;
  /** 上体の傾き（ラジアン）。正なら前かがみ */
  readonly lean: number;
  readonly headTilt: number;
  readonly frontHand: Point;
  readonly backHand: Point;
  /** 刀の向き（ラジアン）。0なら前へ水平、正なら切っ先が上 */
  readonly blade: number;
  readonly frontFoot: Point;
  readonly backFoot: Point;
  /** 体全体の回転（ラジアン）。正なら前回り */
  readonly spin: number;
}

/** 柄を握る両手の間隔 */
const HILT_GRIP_SPACING: number = 0.15;

/**
 * のけぞりから構えに戻る時間。
 * 当てた側が動けるようになる前に戻り始めると、相手が立ち直るのを待っているように見える。
 */
const STUN_RISE_FRAMES: number = 2;

/** 歩き1歩ぶんの長さ。長く歩くときはくり返す */
const STRIDE_FRAMES: number = 10;

interface Keyframe {
  readonly at: number;
  readonly pose: Pose;
}

function point(x: number, y: number): Point {
  return { x, y };
}

/** 両手で柄を握ったときの、手の位置と刀の向き。奥の手は柄の端を握る */
function wield(x: number, y: number, bladeDegrees: number): Pick<Pose, 'frontHand' | 'backHand' | 'blade'> {
  const blade: number = (bladeDegrees * Math.PI) / 180;
  return {
    frontHand: point(x, y),
    backHand: point(x - Math.cos(blade) * HILT_GRIP_SPACING, y - Math.sin(blade) * HILT_GRIP_SPACING),
    blade,
  };
}

/** 中段の構え */
export const STANCE: Pose = {
  hip: point(0, 0.8),
  lean: 0.1,
  headTilt: 0,
  ...wield(0.36, 1.0, 58),
  frontFoot: point(0.22, 0),
  backFoot: point(-0.26, 0),
  spin: 0,
};

function from(base: Pose, changes: Partial<Pose>): Pose {
  return { ...base, ...changes };
}

/** 小攻撃：踏み込まず、手首で返す小さな斬り */
const QUICK_CUT_RAISED: Pose = from(STANCE, { lean: 0.02, ...wield(0.24, 1.2, 112) });
const QUICK_CUT: Pose = from(STANCE, { hip: point(0.08, 0.77), lean: 0.24, ...wield(0.36, 1.1, 4), frontFoot: point(0.34, 0) });
const QUICK_CUT_END: Pose = from(QUICK_CUT, wield(0.36, 0.98, -20));
const QUICK_CUT_RECOVERY: Pose = from(QUICK_CUT, { hip: point(0.08, 0.72), lean: 0.34, ...wield(0.34, 0.8, -38) });

/** 大攻撃：上段に振りかぶり、大きく踏み込んで振り下ろす */
const HEAVY_CUT_RAISED: Pose = from(STANCE, { hip: point(-0.08, 0.76), lean: -0.12, ...wield(0.04, 1.6, 148) });
const HEAVY_CUT_STEP: Pose = from(STANCE, {
  hip: point(0.14, 0.78), lean: 0.02, ...wield(0.22, 1.64, 140), frontFoot: point(0.5, 0.12), backFoot: point(-0.2, 0),
});
const HEAVY_CUT: Pose = from(STANCE, {
  hip: point(0.44, 0.7), lean: 0.4, ...wield(0.92, 1.02, 6), frontFoot: point(0.84, 0), backFoot: point(-0.04, 0),
});
const HEAVY_CUT_END: Pose = from(HEAVY_CUT, { hip: point(0.44, 0.66), lean: 0.5, ...wield(0.92, 0.78, -28) });
/** 振り下ろした刀が地面近くに残り、すぐには構え直せない */
const HEAVY_CUT_RECOVERY: Pose = from(HEAVY_CUT, {
  hip: point(0.42, 0.6), lean: 0.62, headTilt: 0.2, ...wield(0.88, 0.54, -36),
});

const SIDESTEP: Pose = from(STANCE, {
  hip: point(-0.22, 0.66), lean: -0.4, headTilt: -0.15, ...wield(-0.02, 0.96, 82), frontFoot: point(0.1, 0), backFoot: point(-0.42, 0),
});
const CROUCH: Pose = from(STANCE, {
  hip: point(0, 0.54), lean: 0.6, headTilt: 0.2, ...wield(0.5, 0.52, -24), frontFoot: point(0.24, 0), backFoot: point(-0.26, 0),
});
const CURL: Pose = from(STANCE, {
  hip: point(-0.08, 0.36), lean: 1.15, headTilt: 0.7, ...wield(0.3, 0.34, 172), frontFoot: point(0.22, 0.1), backFoot: point(0.12, 0.06),
});

const FLINCH: Pose = from(STANCE, {
  hip: point(-0.1, 0.76), lean: -0.55, headTilt: -0.45, ...wield(0.2, 1.4, 96), backHand: point(-0.5, 1.02),
  frontFoot: point(0.26, 0.06), backFoot: point(-0.3, 0),
});
const HUNCH: Pose = from(STANCE, {
  hip: point(-0.06, 0.7), lean: 0.45, headTilt: 0.35, ...wield(0.34, 0.74, -30),
});

export const DOWN: Pose = from(STANCE, {
  hip: point(-0.1, 0.13), lean: -1.48, ...wield(-1.05, 0.08, 178), backHand: point(-0.35, 0.08),
  frontFoot: point(0.72, 0.08), backFoot: point(0.66, 0.05),
});
export const VICTORY: Pose = from(STANCE, {
  lean: 0, ...wield(0.3, 1.66, 74), backHand: point(-0.2, 0.92), frontFoot: point(0.16, 0), backFoot: point(-0.16, 0),
});

function rollKeyframes(turn: number): readonly Keyframe[] {
  return [
    { at: 0, pose: STANCE },
    { at: 3, pose: from(CURL, { spin: 0 }) },
    { at: 21, pose: from(CURL, { spin: turn }) },
    { at: 24, pose: from(CROUCH, { spin: turn }) },
    { at: 34, pose: from(CROUCH, { spin: turn }) },
    { at: 38, pose: from(STANCE, { spin: turn }) },
  ];
}

const KEYFRAMES: Readonly<Record<ActionKind, readonly Keyframe[]>> = {
  wait: [
    { at: 0, pose: STANCE },
    { at: 5, pose: from(STANCE, { hip: point(0, 0.77), ...wield(0.36, 0.96, 54) }) },
    { at: 10, pose: STANCE },
  ],
  forward: [
    { at: 0, pose: STANCE },
    { at: 5, pose: from(STANCE, { lean: 0.2, frontFoot: point(0.36, 0.08), backFoot: point(-0.08, 0) }) },
    { at: 10, pose: STANCE },
  ],
  back: [
    { at: 0, pose: STANCE },
    { at: 5, pose: from(STANCE, { lean: -0.05, frontFoot: point(0.06, 0), backFoot: point(-0.4, 0.08) }) },
    { at: 10, pose: STANCE },
  ],
  small: [
    { at: 0, pose: STANCE },
    { at: 3, pose: QUICK_CUT_RAISED },
    { at: 5, pose: QUICK_CUT },
    { at: 7, pose: QUICK_CUT_END },
    { at: 11, pose: QUICK_CUT_RECOVERY },
    { at: 25, pose: QUICK_CUT_RECOVERY },
    { at: 30, pose: STANCE },
  ],
  large: [
    { at: 0, pose: STANCE },
    { at: 10, pose: HEAVY_CUT_RAISED },
    { at: 15, pose: HEAVY_CUT_STEP },
    { at: 18, pose: HEAVY_CUT },
    { at: 21, pose: HEAVY_CUT_END },
    { at: 26, pose: HEAVY_CUT_RECOVERY },
    { at: 60, pose: HEAVY_CUT_RECOVERY },
    { at: 70, pose: STANCE },
  ],
  spotDodge: [
    { at: 0, pose: STANCE },
    { at: 3, pose: SIDESTEP },
    { at: 13, pose: SIDESTEP },
    { at: 16, pose: CROUCH },
    { at: 19, pose: CROUCH },
    { at: 22, pose: STANCE },
  ],
  rollForward: rollKeyframes(Math.PI * 2),
  rollBack: rollKeyframes(-Math.PI * 2),
};

/** totalは、終わりの隙まで含めた全体の長さ */
export function poseOfAction(action: ActionKind, elapsed: number, total: number): Pose {
  if (!isMovementKind(action)) {
    return sample(KEYFRAMES[action], elapsed);
  }
  const lastMovingFrame: number = total - MOVEMENT_RECOVERY;
  const pose: Pose = sample(KEYFRAMES[action], Math.min(elapsed, lastMovingFrame) % STRIDE_FRAMES);
  const settled: number = (elapsed - lastMovingFrame) / MOVEMENT_RECOVERY;
  return settled <= 0 ? pose : blend(pose, STANCE, Math.min(1, settled));
}

export function poseOfStun(elapsed: number, total: number): Pose {
  return sample(
    [
      { at: 0, pose: FLINCH },
      { at: total * 0.35, pose: FLINCH },
      { at: total * 0.6, pose: HUNCH },
      { at: total - STUN_RISE_FRAMES, pose: HUNCH },
      { at: total, pose: STANCE },
    ],
    elapsed,
  );
}

function sample(keyframes: readonly Keyframe[], elapsed: number): Pose {
  const nextIndex: number = keyframes.findIndex((keyframe: Keyframe): boolean => keyframe.at > elapsed);
  const next: Keyframe | undefined = keyframes[nextIndex];
  const previous: Keyframe | undefined = keyframes[nextIndex - 1];
  if (next === undefined || previous === undefined) {
    return keyframes.at(-1)?.pose ?? STANCE;
  }
  const linear: number = (elapsed - previous.at) / (next.at - previous.at);
  return blend(previous.pose, next.pose, linear * linear * (3 - 2 * linear));
}

function blend(a: Pose, b: Pose, rate: number): Pose {
  return {
    hip: blendPoint(a.hip, b.hip, rate),
    lean: mix(a.lean, b.lean, rate),
    headTilt: mix(a.headTilt, b.headTilt, rate),
    frontHand: blendPoint(a.frontHand, b.frontHand, rate),
    backHand: blendPoint(a.backHand, b.backHand, rate),
    blade: mix(a.blade, b.blade, rate),
    frontFoot: blendPoint(a.frontFoot, b.frontFoot, rate),
    backFoot: blendPoint(a.backFoot, b.backFoot, rate),
    spin: mix(a.spin, b.spin, rate),
  };
}

function blendPoint(a: Point, b: Point, rate: number): Point {
  return point(mix(a.x, b.x, rate), mix(a.y, b.y, rate));
}

function mix(a: number, b: number, rate: number): number {
  return a + (b - a) * rate;
}
