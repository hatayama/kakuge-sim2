import type { Point, Pose } from './poses.ts';

const TORSO_LENGTH: number = 0.5;
const ARM_SEGMENT: number = 0.31;
const LEG_SEGMENT: number = 0.44;
const HEAD_RADIUS: number = 0.145;
const BLADE_LENGTH: number = 0.82;
const HILT_LENGTH: number = 0.22;
const OUTLINE_WIDTH: number = 0.035;
const OUTLINE_COLOR: string = '#0c0e15';

export interface FighterLook {
  readonly body: string;
  readonly limb: string;
  readonly skin: string;
  readonly accent: string;
  readonly steel: string;
}

/** 予定どおりに動いた場合の、これからの自分の姿 */
export const GHOST_LOOK: FighterLook = { body: '#8fbdf2', limb: '#8fbdf2', skin: '#b5d3f7', accent: '#5aa9ff', steel: '#d5e6fb' };

/** 行動を隠している間の姿。体の色も消して、手がかりを残さない */
export const SILHOUETTE_LOOK: FighterLook = { body: '#2b3047', limb: '#2b3047', skin: '#343a55', accent: '#4a5175', steel: '#4a5175' };

/**
 * 姿勢から人型を描く。
 * contextは、足元を原点、前を+x、上を+y、1を1メートルとする座標に変換しておく。
 */
export function paintFighter(context: CanvasRenderingContext2D, pose: Pose, look: FighterLook): void {
  context.save();
  context.lineCap = 'round';
  context.lineJoin = 'round';
  rotateAround(context, { x: pose.hip.x + 0.06, y: pose.hip.y + 0.08 }, -pose.spin);

  const shoulder: Point = along(pose.hip, pose.lean, TORSO_LENGTH);
  const head: Point = along(shoulder, pose.lean + pose.headTilt, HEAD_RADIUS + 0.1);

  paintLimb(context, shoulder, pose.backHand, ARM_SEGMENT, -1, 0.1, shade(look.limb));
  paintLimb(context, pose.hip, pose.backFoot, LEG_SEGMENT, 1, 0.14, shade(look.limb));
  paintJointEnd(context, pose.backFoot, 0.08, shade(look.accent));

  paintStroke(context, [pose.hip, shoulder], 0.27, look.body);
  paintStroke(context, [offset(pose.hip, -0.1, 0.04), offset(pose.hip, 0.1, 0.04)], 0.06, look.accent);
  paintHead(context, head, pose.lean + pose.headTilt, look);

  paintLimb(context, pose.hip, pose.frontFoot, LEG_SEGMENT, 1, 0.15, look.limb);
  paintJointEnd(context, pose.frontFoot, 0.085, look.accent);
  paintSword(context, pose.frontHand, pose.blade, look);
  paintJointEnd(context, pose.backHand, 0.065, shade(look.skin));
  paintLimb(context, shoulder, pose.frontHand, ARM_SEGMENT, -1, 0.11, look.limb);
  paintJointEnd(context, pose.frontHand, 0.07, look.skin);
  context.restore();
}

/** 刀が通った跡を帯で描く。posesは古い順で、paintFighterと同じ座標を使う */
export function paintBladeTrail(context: CanvasRenderingContext2D, poses: readonly Pose[], color: string): void {
  context.save();
  context.fillStyle = color;
  for (const [index, pose] of poses.entries()) {
    const previous: Pose | undefined = poses[index - 1];
    if (previous === undefined) {
      continue;
    }
    context.globalAlpha = (0.6 * index) / poses.length;
    context.beginPath();
    for (const { x, y } of [bladePoint(previous, 0.35), bladePoint(previous, 1), bladePoint(pose, 1), bladePoint(pose, 0.35)]) {
      context.lineTo(x, y);
    }
    context.fill();
  }
  context.restore();
}

/** 刀身の上の点。rateは0が根元、1が切っ先 */
function bladePoint({ frontHand, blade }: Pose, rate: number): Point {
  return {
    x: frontHand.x + Math.cos(blade) * BLADE_LENGTH * rate,
    y: frontHand.y + Math.sin(blade) * BLADE_LENGTH * rate,
  };
}

function paintSword(context: CanvasRenderingContext2D, hand: Point, angle: number, look: FighterLook): void {
  context.save();
  context.translate(hand.x, hand.y);
  context.rotate(angle);
  paintStroke(context, [{ x: -HILT_LENGTH, y: 0 }, { x: 0.05, y: 0 }], 0.045, look.accent);

  context.beginPath();
  context.moveTo(0.07, -0.024);
  context.quadraticCurveTo(BLADE_LENGTH * 0.6, -0.05, BLADE_LENGTH, 0.03);
  context.quadraticCurveTo(BLADE_LENGTH * 0.6, 0.012, 0.07, 0.024);
  context.closePath();
  context.strokeStyle = OUTLINE_COLOR;
  context.lineWidth = OUTLINE_WIDTH;
  context.stroke();
  context.fillStyle = look.steel;
  context.fill();

  paintStroke(context, [{ x: 0.07, y: -0.06 }, { x: 0.07, y: 0.06 }], 0.03, look.accent);
  context.restore();
}

function paintHead(context: CanvasRenderingContext2D, center: Point, tilt: number, look: FighterLook): void {
  context.save();
  context.translate(center.x, center.y);
  context.rotate(-tilt);
  paintJointEnd(context, { x: 0, y: 0 }, HEAD_RADIUS, look.skin);
  paintStroke(context, [{ x: -HEAD_RADIUS * 0.85, y: 0.05 }, { x: HEAD_RADIUS * 0.85, y: 0.05 }], 0.035, look.accent);
  paintStroke(context, [{ x: -HEAD_RADIUS, y: 0.05 }, { x: -HEAD_RADIUS - 0.13, y: 0.0 }], 0.03, look.accent);
  context.fillStyle = OUTLINE_COLOR;
  context.beginPath();
  context.arc(0.075, -0.015, 0.018, 0, Math.PI * 2);
  context.fill();
  context.restore();
}

/** 根元と先端から関節の位置を求めて、2本の太い線で描く。bendは曲げる向き */
function paintLimb(
  context: CanvasRenderingContext2D,
  root: Point,
  tip: Point,
  segment: number,
  bend: 1 | -1,
  width: number,
  color: string,
): void {
  const dx: number = tip.x - root.x;
  const dy: number = tip.y - root.y;
  const distance: number = Math.max(0.001, Math.hypot(dx, dy));
  const height: number = Math.sqrt(Math.max(0, segment * segment - (distance * distance) / 4));
  const joint: Point = {
    x: root.x + dx / 2 - (dy / distance) * height * bend,
    y: root.y + dy / 2 + (dx / distance) * height * bend,
  };
  paintStroke(context, [root, joint, tip], width, color);
}

function paintStroke(context: CanvasRenderingContext2D, points: readonly Point[], width: number, color: string): void {
  context.beginPath();
  for (const [index, { x, y }] of points.entries()) {
    if (index === 0) {
      context.moveTo(x, y);
    } else {
      context.lineTo(x, y);
    }
  }
  context.strokeStyle = OUTLINE_COLOR;
  context.lineWidth = width + OUTLINE_WIDTH;
  context.stroke();
  context.strokeStyle = color;
  context.lineWidth = width;
  context.stroke();
}

function paintJointEnd(context: CanvasRenderingContext2D, center: Point, radius: number, color: string): void {
  context.beginPath();
  context.arc(center.x, center.y, radius, 0, Math.PI * 2);
  context.fillStyle = color;
  context.fill();
  context.strokeStyle = OUTLINE_COLOR;
  context.lineWidth = OUTLINE_WIDTH / 2;
  context.stroke();
}

function rotateAround(context: CanvasRenderingContext2D, center: Point, angle: number): void {
  context.translate(center.x, center.y);
  context.rotate(angle);
  context.translate(-center.x, -center.y);
}

function along(origin: Point, lean: number, length: number): Point {
  return { x: origin.x + Math.sin(lean) * length, y: origin.y + Math.cos(lean) * length };
}

function offset(origin: Point, x: number, y: number): Point {
  return { x: origin.x + x, y: origin.y + y };
}

/** 奥側の手足を暗くして、前後が見分けられるようにする */
function shade(color: string): string {
  return `color-mix(in srgb, ${color} 68%, #0c0e15)`;
}
