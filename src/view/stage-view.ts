import { REACTION_FRAMES, STAGE_HALF_WIDTH, actionSpecOf, phaseAt } from '../battle/index.ts';
import type { AttackSpec, BattleObservation, FighterObservation, ForecastStep, TimelineSegment } from '../battle/index.ts';
import { CanvasSurface } from './canvas-surface.ts';
import { describeFreed } from './narration.ts';
import { SILHOUETTE_LOOK, paintBladeTrail, paintFighter } from './fighter-painter.ts';
import type { FighterLook } from './fighter-painter.ts';
import { Puppet } from './puppet.ts';
import { DOWN, STANCE, VICTORY, poseOfAction, poseOfStun } from './poses.ts';
import type { Pose } from './poses.ts';
import { ACCENT_COLOR, BAND_COLORS, BAND_LABELS, CPU_COLOR, FONT_FAMILY, PLAYER_COLOR } from './theme.ts';
import type { BandKind } from './theme.ts';

const PLAYER_LOOK: FighterLook = { body: '#e8edf7', limb: '#cfd8ea', skin: '#f0c39c', accent: PLAYER_COLOR, steel: '#eef3fb' };
const CPU_LOOK: FighterLook = { body: '#4a3230', limb: '#6b4540', skin: '#d79a6e', accent: CPU_COLOR, steel: '#eef3fb' };

const CENTIMETERS_PER_METER: number = 100;
const FOLLOW_SPEED: number = 16;
/** 体力や番の表示と、キャラの頭が重ならないように空ける高さ */
const MAX_HEADROOM: number = 84;
/** 大攻撃の命中だけ、画面を横切る一太刀と強い揺れで重さを出す */
const HEAVY_DAMAGE: number = 20;
const SHAKE_DURATION_MS: number = 260;
const TRAIL_FRAMES: number = 3;
const TRAIL_SAMPLES: number = 10;
const SPARK_DURATION_MS: number = 320;
const TAG_HEIGHT: number = 18;
const TAG_GAP: number = 4;
const FREED_COLOR: string = '#23784a';
/** 上の体力や番の表示が占める高さ。低い画面では1段に詰めて表示している */
const HUD_BOTTOM: number = 74;
const COMPACT_HUD_BOTTOM: number = 40;
const COMPACT_STAGE_HEIGHT: number = 300;

interface Spark {
  readonly x: number;
  readonly color: string;
  readonly damage: number;
  readonly bornAt: number;
}

/** 動けるまでの残りか、動けるようになったことを、頭上に出す札 */
interface RemainingTag {
  readonly x: number;
  readonly width: number;
  readonly text: string;
  readonly color: string;
}

interface Camera {
  readonly centerX: number;
  readonly scale: number;
  readonly floorY: number;
}

export interface StageFrame {
  readonly observation: BattleObservation;
  /** 描画用の時刻（フレーム）。小数を含む */
  readonly time: number;
  /** 選ぼうとしている行動。リーチを床に示す */
  /** 予定の中で最初に出す攻撃。なければnull */
  readonly plannedAttack: ForecastStep | null;
  readonly now: number;
  /** 相手だけを過去の時刻で見せるときの、その時刻。ふだんはtimeと同じ */
  readonly opponentTime: number;
  readonly deltaSeconds: number;
}

/** 2人の姿と間合いを描く。位置はすべて、プレイヤーから見える戦況に従う */
export class StageView {
  readonly #surface: CanvasSurface;
  readonly #isMotionReduced: boolean = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly #player: Puppet = new Puppet();
  readonly #cpu: Puppet = new Puppet();
  #cameraX: number = 0;
  #span: number = 5;
  #sparks: readonly Spark[] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.#surface = new CanvasSurface(canvas);
  }

  /** 新しい試合の立ち位置へ、滑らせずに切り替える */
  reset(): void {
    this.#player.reset();
    this.#cpu.reset();
    this.#sparks = [];
  }

  showHit(target: 'player' | 'cpu', damage: number, now: number): void {
    const { x }: Puppet = target === 'player' ? this.#player : this.#cpu;
    const color: string = target === 'player' ? CPU_COLOR : PLAYER_COLOR;
    this.#sparks = [...this.#sparks, { x, color, damage, bornAt: now }];
  }

  draw(frame: StageFrame): void {
    const { observation }: StageFrame = frame;
    const follow: number = 1 - Math.exp(-FOLLOW_SPEED * frame.deltaSeconds);
    this.#player.update(observation.self, observation.distance, frame.time, follow);
    this.#cpu.update(observation.opponent, observation.distance, frame.opponentTime, follow);

    this.#surface.beginFrame();
    const camera: Camera = this.#updateCamera(this.#player.x, this.#cpu.x, follow * 0.5);
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.save();
    this.#shake(context, frame.now);
    this.#drawBackdrop(context, camera);
    this.#drawFloor(context, camera);
    this.#drawReach(context, camera, frame);
    this.#drawFighter(context, camera, observation.opponent, this.#cpu, CPU_LOOK, frame, frame.opponentTime);
    this.#drawFighter(context, camera, observation.self, this.#player, PLAYER_LOOK, frame, frame.time);
    this.#drawRemainingTags(context, camera, frame);
    this.#drawSparks(context, camera, frame.now);
    context.restore();
  }

  #updateCamera(playerX: number, cpuX: number, rate: number): Camera {
    const desiredSpan: number = Math.min(9.5, Math.max(4.6, Math.abs(cpuX - playerX) + 3.2));
    this.#span += (desiredSpan - this.#span) * rate;
    this.#cameraX += ((playerX + cpuX) / 2 - this.#cameraX) * rate;
    const { width, height }: CanvasSurface = this.#surface;
    const floorY: number = height * 0.84;
    const headroom: number = Math.min(MAX_HEADROOM, height * 0.22);
    return { centerX: this.#cameraX, scale: Math.min(width / this.#span, (floorY - headroom) / 1.75), floorY };
  }

  #shake(context: CanvasRenderingContext2D, now: number): void {
    const latest: Spark | undefined = this.#sparks.at(-1);
    if (this.#isMotionReduced || latest === undefined || now - latest.bornAt > SHAKE_DURATION_MS) {
      return;
    }
    const strength: number = (latest.damage >= HEAVY_DAMAGE ? 14 : 4) * (1 - (now - latest.bornAt) / SHAKE_DURATION_MS);
    context.translate(Math.sin(now * 0.09) * strength, Math.cos(now * 0.12) * strength * 0.5);
  }

  #toScreenX(camera: Camera, x: number): number {
    return this.#surface.width / 2 + (x - camera.centerX) * camera.scale;
  }

  #drawBackdrop(context: CanvasRenderingContext2D, camera: Camera): void {
    const { width, height }: CanvasSurface = this.#surface;
    const sky: CanvasGradient = context.createLinearGradient(0, 0, 0, camera.floorY);
    sky.addColorStop(0, '#141a33');
    sky.addColorStop(0.65, '#2c2f55');
    sky.addColorStop(1, '#5b4364');
    context.fillStyle = sky;
    context.fillRect(-10, -10, width + 20, height + 20);

    context.fillStyle = '#f0b67a';
    context.beginPath();
    context.arc(width / 2 - camera.centerX * 14, camera.floorY - 66, 46, 0, Math.PI * 2);
    context.fill();

    this.#drawHills(context, camera, 30, 92, '#353457');
    this.#drawHills(context, camera, 60, 46, '#25274a');
  }

  /** 遠い山ほどゆっくり動かし、左右の移動が分かるようにする */
  #drawHills(context: CanvasRenderingContext2D, camera: Camera, parallax: number, height: number, color: string): void {
    const { width }: CanvasSurface = this.#surface;
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(-10, camera.floorY);
    for (let x: number = -10; x <= width + 10; x += 10) {
      const worldX: number = (x + camera.centerX * parallax) / 130 + parallax;
      const ridge: number = 0.62 + 0.24 * Math.sin(worldX) + 0.14 * Math.sin(worldX * 2.7 + 1);
      context.lineTo(x, camera.floorY - ridge * height);
    }
    context.lineTo(width + 10, camera.floorY);
    context.fill();
  }

  #drawFloor(context: CanvasRenderingContext2D, camera: Camera): void {
    const { width, height }: CanvasSurface = this.#surface;
    context.fillStyle = '#1d1c2e';
    context.fillRect(-10, camera.floorY, width + 20, height - camera.floorY + 10);
    context.fillStyle = '#4a4768';
    context.fillRect(-10, camera.floorY, width + 20, 2);

    const halfWidth: number = STAGE_HALF_WIDTH / CENTIMETERS_PER_METER;
    for (let half: number = -halfWidth * 2; half <= halfWidth * 2; half++) {
      const isWholeMeter: boolean = half % 2 === 0;
      context.fillRect(this.#toScreenX(camera, half / 2) - 1, camera.floorY, 2, isWholeMeter ? 12 : 6);
    }
    for (const side of [-1, 1]) {
      const wallX: number = this.#toScreenX(camera, side * (halfWidth + 0.3));
      context.fillStyle = '#0f101c';
      context.fillRect(side === 1 ? wallX : -10, -10, side === 1 ? width - wallX + 20 : wallX + 10, height + 20);
      context.fillStyle = '#6b6590';
      context.fillRect(wallX - 3, -10, 6, camera.floorY + 10);
    }
  }

  /** 予定した攻撃を出す場所から、どこまで届くか */
  #drawReach(context: CanvasRenderingContext2D, camera: Camera, frame: StageFrame): void {
    const { observation, plannedAttack }: StageFrame = frame;
    const reach: number | undefined = plannedAttack === null ? undefined : actionSpecOf(plannedAttack.choice.action).attack?.reach;
    if (plannedAttack === null || reach === undefined) {
      return;
    }
    const direction: number = observation.opponent.position >= plannedAttack.position ? 1 : -1;
    const startX: number = this.#toScreenX(camera, plannedAttack.position / CENTIMETERS_PER_METER);
    const length: number = (reach / CENTIMETERS_PER_METER) * camera.scale * direction;
    context.fillStyle = plannedAttack.attack?.hitFrame !== null ? BAND_COLORS.active : '#6b6f88';
    context.fillRect(Math.min(startX, startX + length), camera.floorY + 16, Math.abs(length), 6);
  }

  #drawFighter(
    context: CanvasRenderingContext2D,
    camera: Camera,
    fighter: FighterObservation,
    puppet: Puppet,
    look: FighterLook,
    frame: StageFrame,
    time: number,
  ): void {
    const segment: TimelineSegment | undefined = fighter.isChoosing ? undefined : fighter.timeline.at(-1);
    const elapsed: number = segment === undefined ? 0 : Math.max(0, time - segment.startFrame);
    const band: BandKind | null = bandAt(segment, elapsed);
    const facing: number = facingOf(fighter, frame.observation);
    const screenX: number = this.#toScreenX(camera, puppet.x + puppet.lunge * facing);

    this.#drawRing(context, screenX, camera, band);
    context.save();
    context.translate(screenX, camera.floorY);
    context.scale(camera.scale * facing, -camera.scale);
    if (band === 'invincible') {
      context.globalAlpha = 0.55;
      context.shadowColor = BAND_COLORS.invincible;
      context.shadowBlur = 26;
    }
    paintBladeTrail(context, swingPosesOf(segment, elapsed), look.accent);
    const pose: Pose = poseFor(fighter, segment, elapsed, frame.observation.outcome !== null);
    paintFighter(context, pose, segment?.kind === 'hidden' ? SILHOUETTE_LOOK : look);
    context.restore();

    if (segment?.kind === 'hidden') {
      this.#drawQuestionMark(context, screenX, camera, elapsed);
    }
  }

  #drawRing(context: CanvasRenderingContext2D, x: number, camera: Camera, band: BandKind | null): void {
    context.beginPath();
    context.ellipse(x, camera.floorY + 3, camera.scale * 0.36, camera.scale * 0.06, 0, 0, Math.PI * 2);
    context.fillStyle = band === null ? 'rgb(0 0 0 / 35%)' : BAND_COLORS[band];
    context.fill();
  }

  /** どちらが先に動けるかを、キャラを見たまま比べられるようにする */
  #drawRemainingTags(context: CanvasRenderingContext2D, camera: Camera, { observation, time, opponentTime }: StageFrame): void {
    if (observation.outcome !== null) {
      return;
    }
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const tags: readonly RemainingTag[] = [
      this.#remainingTagOf(context, camera, observation.opponent, this.#cpu, opponentTime),
      this.#remainingTagOf(context, camera, observation.self, this.#player, time),
    ].filter((tag: RemainingTag | null): tag is RemainingTag => tag !== null);
    const hudBottom: number = this.#surface.height < COMPACT_STAGE_HEIGHT ? COMPACT_HUD_BOTTOM : HUD_BOTTOM;
    const y: number = Math.max(hudBottom + TAG_HEIGHT / 2, camera.floorY - camera.scale * 1.62 - TAG_HEIGHT / 2);
    for (const { x, width, text, color } of spreadApart(tags, this.#surface.width)) {
      context.fillStyle = color;
      context.beginPath();
      context.roundRect(x - width / 2, y - TAG_HEIGHT / 2, width, TAG_HEIGHT, 5);
      context.fill();
      context.fillStyle = '#ffffff';
      context.fillText(text, x, y + 1);
    }
  }

  #remainingTagOf(
    context: CanvasRenderingContext2D,
    camera: Camera,
    fighter: FighterObservation,
    puppet: Puppet,
    time: number,
  ): RemainingTag | null {
    const segment: TimelineSegment | undefined = fighter.timeline.at(-1);
    if (segment === undefined || segment.kind === 'hidden') {
      return null;
    }
    const x: number = this.#toScreenX(camera, puppet.x);
    if (fighter.isChoosing) {
      const freed: string = describeFreed(segment);
      return { x, width: context.measureText(freed).width + 12, text: freed, color: FREED_COLOR };
    }
    const band: BandKind | null = bandAt(segment, time - segment.startFrame);
    if (band !== 'recovery' && band !== 'stun' && band !== 'turn') {
      return null;
    }
    const text: string = `${BAND_LABELS[band]} あと${Math.ceil(segment.endFrame - time)}F`;
    return { x, width: context.measureText(text).width + 12, text, color: BAND_COLORS[band] };
  }

  /** 正体が見えるまでの残り時間を、輪の減り方で示す */
  #drawQuestionMark(context: CanvasRenderingContext2D, x: number, camera: Camera, elapsed: number): void {
    const radius: number = Math.min(20, Math.max(12, camera.scale * 0.2));
    const y: number = camera.floorY - camera.scale * 1.62 - radius * 0.7;
    context.fillStyle = '#12141c';
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = ACCENT_COLOR;
    context.lineWidth = 3;
    context.beginPath();
    context.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, elapsed / REACTION_FRAMES));
    context.stroke();
    context.fillStyle = '#ffffff';
    context.font = `700 ${radius * 1.1}px ${FONT_FAMILY}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText('？', x, y + 1);
  }

  #drawSparks(context: CanvasRenderingContext2D, camera: Camera, now: number): void {
    this.#sparks = this.#sparks.filter((spark: Spark): boolean => now - spark.bornAt < SPARK_DURATION_MS * 3);
    for (const spark of this.#sparks) {
      const age: number = (now - spark.bornAt) / SPARK_DURATION_MS;
      const x: number = this.#toScreenX(camera, spark.x);
      const y: number = camera.floorY - camera.scale * 1.15;
      const isHeavy: boolean = spark.damage >= HEAVY_DAMAGE;
      if (age < 1) {
        this.#drawSlash(context, x, y, age, camera.scale * (isHeavy ? 1.5 : 0.5));
      }
      context.globalAlpha = Math.max(0, 1 - age / 3);
      context.fillStyle = spark.color;
      const isCramped: boolean = camera.scale < 100;
      context.font = `800 ${(isHeavy ? 48 : 28) * (isCramped ? 0.6 : 1)}px ${FONT_FAMILY}`;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(`-${spark.damage}`, x, y - (isCramped ? 40 : 92) - age * 14);
      context.globalAlpha = 1;
    }
  }

  /** 斬られた所を斜めに走る一太刀。細くなりながら消える */
  #drawSlash(context: CanvasRenderingContext2D, x: number, y: number, age: number, length: number): void {
    const width: number = length * 0.09 * (1 - age);
    context.save();
    context.translate(x, y);
    context.rotate(-Math.PI / 5);
    context.fillStyle = '#ffffff';
    context.shadowColor = ACCENT_COLOR;
    context.shadowBlur = 18;
    context.beginPath();
    context.moveTo(-length, 0);
    context.quadraticCurveTo(0, -width, length, 0);
    context.quadraticCurveTo(0, width, -length, 0);
    context.fill();
    context.restore();
  }
}

/** 密着していても両方の札が読めるように、重なるぶんだけ左右へ離す */
function spreadApart(tags: readonly RemainingTag[], stageWidth: number): readonly RemainingTag[] {
  const [left, right]: readonly RemainingTag[] = tags.toSorted((a: RemainingTag, b: RemainingTag): number => a.x - b.x);
  if (left === undefined || right === undefined) {
    return tags;
  }
  const overlap: number = Math.max(0, (left.width + right.width) / 2 + TAG_GAP - (right.x - left.x));
  const leftX: number = Math.max(left.width / 2 + TAG_GAP, left.x - overlap / 2);
  const rightX: number = Math.min(stageWidth - right.width / 2 - TAG_GAP, right.x + overlap / 2);
  return [{ ...left, x: leftX }, { ...right, x: rightX }];
}

/** 次の行動は必ず相手を向いて始まるので、選んでいる間も相手の方を向かせておく */
function facingOf(fighter: FighterObservation, { self, opponent }: BattleObservation): number {
  const target: FighterObservation = fighter === self ? opponent : self;
  if (!fighter.isChoosing || target.position === fighter.position) {
    return fighter.facing;
  }
  return target.position > fighter.position ? 1 : -1;
}

function poseFor(
  fighter: FighterObservation,
  segment: TimelineSegment | undefined,
  elapsed: number,
  isFinished: boolean,
): Pose {
  if (isFinished) {
    return fighter.hp === 0 ? DOWN : VICTORY;
  }
  switch (segment?.kind) {
    case 'action':
      return poseOfAction(segment.action, elapsed, segment.total);
    case 'stun':
      return poseOfStun(elapsed, segment.endFrame - segment.startFrame);
    default:
      return STANCE;
  }
}

/** 斬っている間の、直前から今までの姿勢。刀の軌跡に使う */
function swingPosesOf(segment: TimelineSegment | undefined, elapsed: number): readonly Pose[] {
  if (segment?.kind !== 'action') {
    return [];
  }
  const { action, total }: typeof segment = segment;
  const attack: AttackSpec | null = actionSpecOf(action).attack;
  if (attack === null || elapsed < attack.active.first - TRAIL_FRAMES || elapsed > attack.active.last + TRAIL_FRAMES) {
    return [];
  }
  return Array.from({ length: TRAIL_SAMPLES }, (_: unknown, index: number): Pose => {
    const age: number = TRAIL_FRAMES * (1 - index / (TRAIL_SAMPLES - 1));
    return poseOfAction(action, Math.max(0, elapsed - age), total);
  });
}

function bandAt(segment: TimelineSegment | undefined, elapsed: number): BandKind | null {
  if (segment === undefined) {
    return null;
  }
  if (segment.kind !== 'action') {
    return segment.kind;
  }
  return phaseAt(segment.action, segment.total, Math.min(segment.total, Math.max(1, Math.ceil(elapsed))));
}
