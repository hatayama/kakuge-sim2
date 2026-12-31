import { MOVEMENT_RECOVERY, actionSpecOf, phasesOf } from '../battle/index.ts';
import type { AttackForecast, BattleObservation, PhaseSpan, TimelineSegment } from '../battle/index.ts';
import { CanvasSurface } from './canvas-surface.ts';
import type { ClashFocus, ComparedSegment } from './hit-explanation.ts';
import { layoutPlan, turnsBetween } from './plan-layout.ts';
import type { PlanView, PlannedBar } from './plan-layout.ts';
import { ACCENT_COLOR, BAND_COLORS, BAND_LABELS, CPU_COLOR, FONT_FAMILY, PLAYER_COLOR } from './theme.ts';
import type { BandKind } from './theme.ts';

const MAX_VISIBLE_FRAMES: number = 130;
const MIN_VISIBLE_FRAMES: number = 90;
/** 10Fの帯に、行動の名前がぎりぎり入る幅 */
const MIN_FRAME_WIDTH: number = 3.6;
const NOW_RATIO: number = 0.45;
/** 予定を組んでいる間は、過去より先を広く見せる */
const PLANNING_NOW_RATIO: number = 0.3;
/** 予定が長いときに縮める限度。これより詰めると、短い待ちを指で選べない */
const MIN_PLANNING_FRAME_WIDTH: number = 1.7;
const PLAN_END_MARGIN: number = 24;
const VIEW_FOLLOW_SPEED: number = 14;
const LANE_LABEL_WIDTH: number = 46;
const NARROW_LANE_LABEL_WIDTH: number = 18;
/** これより狭い画面では、段の名前を1文字に縮めて、帯の幅を残す */
const NARROW_WIDTH: number = 270;
/** 短い帯でも指で選べるように、帯の外側まで反応させる幅 */
const TOUCH_MARGIN: number = 22;
const HEADER_HEIGHT: number = 20;
const LANE_GAP: number = 6;
const GRID_FRAMES: number = 10;
const TITLE_MARGIN: number = 2;
/** これより低い段では、行動の名前と区間の名前を2行に分けて書けない */
const TWO_LINE_HEIGHT: number = 32;
/** 見比べる行動だけを目立たせるために、ほかの行動を薄くする度合い */
const UNFOCUSED_ALPHA: number = 0.3;

interface Lane {
  readonly y: number;
  readonly height: number;
}

interface Band {
  readonly kind: BandKind;
  readonly start: number;
  readonly end: number;
}

/** 時刻と画面上の位置の対応 */
interface Viewport {
  /** 「今」を置く位置。レーンの幅に対する割合 */
  readonly nowRatio: number;
  readonly frameWidth: number;
  /** 長い予定の先を見せるために、左へ送っているフレーム数 */
  readonly shift: number;
}

/** 引っ張り始めたときの、予定の長さと指の位置 */
interface Drag {
  readonly index: number;
  readonly pointerId: number;
  readonly startX: number;
  readonly startFrames: number;
}

/** 次に押す行動を、いつ出すか */
export interface DelayView {
  readonly startsAt: number;
  /** startsAtの直前に挟まる振り向きの長さ。なければ0 */
  readonly turn: number;
}

export interface TimelineHandlers {
  /** 予定が触られた。帯のない所ならnull */
  readonly onSelect: (index: number | null) => void;
  readonly onStretch: (index: number, frames: number) => void;
}

export interface TimelineFrame {
  readonly observation: BattleObservation;
  /** 描画用の時刻（フレーム）。小数を含む */
  readonly time: number;
  /** 予定を組んでいる間だけ渡す */
  readonly plan: PlanView | null;
  /** 自分の段の、これからの所に書く案内 */
  readonly hint: string | null;
  /** 時間をずらして出すときの、押してから出すまで */
  readonly delay: DelayView | null;
  /** 斬られた理由として見比べる2つの行動 */
  readonly focus: ClashFocus | null;
  readonly deltaSeconds: number;
}

/**
 * お互いの行動を上下に並べ、隙の長さと、これから出す技の当たる時刻を見比べられるようにする。
 * 自分の予定は、触って選び、横に引っ張って長さを変えられる。
 */
export class TimelineView {
  readonly #surface: CanvasSurface;
  readonly #handlers: TimelineHandlers;
  #time: number = 0;
  #viewport: Viewport | null = null;
  /** 最後に描いた予定の帯。指の位置から、どれに触れたかを調べるために使う */
  #bars: readonly PlannedBar[] = [];
  #drag: Drag | null = null;

  constructor(canvas: HTMLCanvasElement, handlers: TimelineHandlers) {
    this.#surface = new CanvasSurface(canvas);
    this.#handlers = handlers;
    canvas.addEventListener('pointerdown', (event: PointerEvent): void => this.#grab(canvas, event));
    canvas.addEventListener('pointermove', (event: PointerEvent): void => this.#pull(event));
    for (const type of ['pointerup', 'pointercancel'] as const) {
      canvas.addEventListener(type, (): void => {
        this.#drag = null;
      });
    }
  }

  draw(frame: TimelineFrame): void {
    this.#surface.beginFrame();
    this.#time = frame.time;
    this.#bars = frame.plan === null ? [] : layoutPlan(frame.observation, frame.plan);
    if (frame.plan === null) {
      this.#drag = null;
    }
    this.#moveViewport(frame);
    const { width, height }: CanvasSurface = this.#surface;
    const context: CanvasRenderingContext2D = this.#surface.context;
    const laneHeight: number = (height - HEADER_HEIGHT - LANE_GAP) / 2;
    const playerLane: Lane = { y: HEADER_HEIGHT, height: laneHeight };
    const cpuLane: Lane = { y: HEADER_HEIGHT + laneHeight + LANE_GAP, height: laneHeight };
    const isRunningPlanned: boolean = this.#bars[0]?.segment.startFrame === frame.observation.self.timeline.at(-1)?.startFrame;
    const past: readonly TimelineSegment[] = isRunningPlanned
      ? frame.observation.self.timeline.slice(0, -1)
      : frame.observation.self.timeline;

    context.save();
    context.beginPath();
    context.rect(this.#labelWidth, 0, width - this.#labelWidth, height);
    context.clip();
    this.#drawGrid(playerLane);
    this.#drawGrid(cpuLane);
    this.#drawLane(playerLane, past, frame.focus, frame.focus?.self ?? null);
    this.#drawLane(cpuLane, frame.observation.opponent.timeline, frame.focus, frame.focus?.opponent ?? null);
    this.#drawPlan(playerLane, frame.plan?.selected ?? null);
    if (frame.delay !== null) {
      this.#drawDelay(playerLane, frame.delay);
    }
    if (frame.hint !== null) {
      this.#drawHint(playerLane, frame.hint);
    }
    this.#drawMissedImpact(frame);
    this.#drawNow();
    context.restore();

    this.#drawLaneLabel(playerLane, this.#isNarrow ? '自' : 'あなた', PLAYER_COLOR);
    this.#drawLaneLabel(cpuLane, this.#isNarrow ? '敵' : 'CPU', CPU_COLOR);
  }

  get #isNarrow(): boolean {
    return this.#surface.width < NARROW_WIDTH;
  }

  get #labelWidth(): number {
    return this.#isNarrow ? NARROW_LANE_LABEL_WIDTH : LANE_LABEL_WIDTH;
  }

  get #laneWidth(): number {
    return this.#surface.width - this.#labelWidth;
  }

  #toX(frame: number): number {
    const { nowRatio, frameWidth, shift }: Viewport = this.#viewport ?? this.#playingViewport();
    return this.#labelWidth + this.#laneWidth * nowRatio + (frame - this.#time - shift) * frameWidth;
  }

  #playingViewport(): Viewport {
    const visibleFrames: number = Math.min(MAX_VISIBLE_FRAMES, Math.max(MIN_VISIBLE_FRAMES, this.#laneWidth / MIN_FRAME_WIDTH));
    return { nowRatio: NOW_RATIO, frameWidth: this.#laneWidth / visibleFrames, shift: 0 };
  }

  /** 予定がなるべく全部見えるように縮め、それでも入らなければ、選んだ予定が見える所まで送る */
  #planningViewport(selected: number | null, startsAt: number | null): Viewport {
    const { frameWidth: usualWidth }: Viewport = this.#playingViewport();
    const room: number = this.#laneWidth * (1 - PLANNING_NOW_RATIO) - PLAN_END_MARGIN;
    const length: number = Math.max(1, (this.#bars.at(-1)?.segment.endFrame ?? startsAt ?? this.#time) - this.#time);
    const frameWidth: number = Math.max(Math.min(usualWidth, MIN_PLANNING_FRAME_WIDTH), Math.min(usualWidth, room / length));
    const target: PlannedBar | undefined = this.#bars.find(({ index }: PlannedBar): boolean => index === selected);
    const targetEnd: number = (target?.segment.endFrame ?? this.#time) - this.#time;
    return { nowRatio: PLANNING_NOW_RATIO, frameWidth, shift: Math.max(0, targetEnd - room / frameWidth) };
  }

  /** 引っ張っている間に縮尺が変わると、指と帯の端がずれていくので動かさない */
  #moveViewport({ plan, delay, deltaSeconds }: TimelineFrame): void {
    if (this.#drag !== null) {
      return;
    }
    const isLookingAhead: boolean = plan !== null || delay !== null;
    const goal: Viewport = isLookingAhead ? this.#planningViewport(plan?.selected ?? null, delay?.startsAt ?? null) : this.#playingViewport();
    const current: Viewport = this.#viewport ?? goal;
    const rate: number = 1 - Math.exp(-VIEW_FOLLOW_SPEED * deltaSeconds);
    this.#viewport = {
      nowRatio: current.nowRatio + (goal.nowRatio - current.nowRatio) * rate,
      frameWidth: current.frameWidth + (goal.frameWidth - current.frameWidth) * rate,
      shift: current.shift + (goal.shift - current.shift) * rate,
    };
  }

  #grab(canvas: HTMLCanvasElement, event: PointerEvent): void {
    if (this.#bars.length === 0 || event.button !== 0) {
      return;
    }
    const cpuLaneY: number = HEADER_HEIGHT + (this.#surface.height - HEADER_HEIGHT + LANE_GAP) / 2;
    const bar: PlannedBar | null = event.offsetY < cpuLaneY ? this.#barNear(event.offsetX) : null;
    this.#handlers.onSelect(bar?.index ?? null);
    if (bar === null || !bar.isStretchable) {
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    this.#drag = {
      index: bar.index,
      pointerId: event.pointerId,
      startX: event.offsetX,
      startFrames: bar.segment.total - MOVEMENT_RECOVERY,
    };
  }

  #pull(event: PointerEvent): void {
    if (this.#drag === null || this.#viewport === null || event.pointerId !== this.#drag.pointerId) {
      return;
    }
    const { index, startX, startFrames }: Drag = this.#drag;
    this.#handlers.onStretch(index, startFrames + Math.round((event.offsetX - startX) / this.#viewport.frameWidth));
  }

  /** 触れた帯。どれにも触れていなければ、指の幅に収まる一番近い帯 */
  #barNear(x: number): PlannedBar | null {
    const distanceTo = ({ segment }: PlannedBar): number =>
      Math.max(this.#toX(segment.startFrame) - x, x - this.#toX(segment.endFrame), 0);
    const [nearest]: readonly PlannedBar[] = this.#bars.toSorted(
      (a: PlannedBar, b: PlannedBar): number => distanceTo(a) - distanceTo(b),
    );
    return nearest !== undefined && distanceTo(nearest) <= TOUCH_MARGIN ? nearest : null;
  }

  #drawLaneLabel(lane: Lane, text: string, color: string): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = color;
    context.font = `700 13px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(text, this.#isNarrow ? 2 : 4, lane.y + lane.height / 2);
  }

  #drawGrid(lane: Lane): void {
    const time: number = this.#time;
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = '#1c1f2e';
    context.fillRect(this.#labelWidth, lane.y, this.#surface.width, lane.height);
    context.fillStyle = '#2d3147';
    const first: number = Math.max(0, Math.ceil((time - MAX_VISIBLE_FRAMES) / GRID_FRAMES) * GRID_FRAMES);
    for (let frame: number = first; frame <= time + MAX_VISIBLE_FRAMES * 3; frame += GRID_FRAMES) {
      context.fillRect(this.#toX(frame), lane.y, 1, lane.height);
    }
  }

  #drawLane(
    lane: Lane,
    timeline: readonly TimelineSegment[],
    focus: ClashFocus | null,
    compared: ComparedSegment | null,
  ): void {
    if (focus === null) {
      this.#drawSegments(lane, timeline);
      return;
    }
    const context: CanvasRenderingContext2D = this.#surface.context;
    const others: readonly TimelineSegment[] = timeline.filter(
      ({ startFrame }: TimelineSegment): boolean => compared === null || startFrame < compared.startFrame,
    );
    context.globalAlpha = UNFOCUSED_ALPHA;
    this.#drawSegments(lane, others);
    context.globalAlpha = 1;
    if (compared !== null) {
      this.#drawSegments(lane, [compared]);
      this.#drawOutline(lane, compared);
    }
  }

  #drawOutline(lane: Lane, segment: ComparedSegment): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(segment.startFrame);
    const width: number = this.#toX(segment.endFrame) - x;
    context.strokeStyle = ACCENT_COLOR;
    context.lineWidth = 3;
    context.strokeRect(x + 0.5, lane.y + 1.5, width - 2, lane.height - 3);
  }

  #drawSegments(lane: Lane, segments: readonly TimelineSegment[]): void {
    for (const segment of segments) {
      const end: number = segment.kind === 'hidden' ? this.#time : segment.endFrame;
      if (end < this.#time - MAX_VISIBLE_FRAMES) {
        continue;
      }
      const bands: readonly Band[] = bandsOf(segment, end);
      for (const band of bands) {
        this.#drawBand(lane, band);
      }
      if (lane.height >= TWO_LINE_HEIGHT) {
        this.#drawTitle(lane, segment, end);
        this.#drawBandLabels(lane, bands);
        continue;
      }
      const isTitled: boolean = this.#drawTitle(lane, segment, bands[0]?.end ?? end);
      this.#drawBandLabels(lane, isTitled ? bands.slice(1) : bands);
    }
  }

  #drawBand(lane: Lane, band: Band): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(band.start);
    const width: number = this.#toX(band.end) - x;
    context.fillStyle = BAND_COLORS[band.kind];
    context.fillRect(x, lane.y, Math.max(0, width - 1), lane.height);
  }

  #drawBandLabels(lane: Lane, bands: readonly Band[]): void {
    for (const band of bands.filter(({ kind }: Band): boolean => kind !== 'hidden')) {
      this.#drawBandLabel(lane, band);
    }
  }

  #drawBandLabel(lane: Lane, band: Band): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(band.start);
    const width: number = this.#toX(band.end) - x;
    context.fillStyle = '#ffffff';
    context.font = `600 12px ${FONT_FAMILY}`;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    const length: string = String(Math.round(band.end - band.start));
    const detailed: string = `${BAND_LABELS[band.kind]} ${length}`;
    const text: string = context.measureText(detailed).width + 6 <= width ? detailed : length;
    if (context.measureText(text).width + 2 <= width) {
      context.fillText(text, x + width / 2, lane.y + lane.height - 7);
    }
  }

  /** 行動の名前を書く。endまでの幅に収まらなければ、何も書かずにfalseを返す */
  #drawTitle(lane: Lane, segment: TimelineSegment, end: number): boolean {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = Math.max(this.#labelWidth, this.#toX(segment.startFrame));
    const width: number = this.#toX(end) - x;
    const title: string = titleOf(segment);
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    if (title === '' || context.measureText(title).width + TITLE_MARGIN * 2 > width) {
      return false;
    }
    context.fillStyle = '#ffffff';
    context.fillText(title, x + TITLE_MARGIN, lane.y + Math.min(15, lane.height - 7));
    return true;
  }

  /** 予定の帯。まだ起きていないので薄く描き、選んでいるものだけをはっきり見せる */
  #drawPlan(lane: Lane, selected: number | null): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.globalAlpha = 0.7;
    this.#drawSegments(lane, turnsBetween(this.#bars));
    context.globalAlpha = 1;
    for (const { index, segment, isStretchable, attack } of this.#bars) {
      context.globalAlpha = index === selected ? 1 : 0.7;
      this.#drawSegments(lane, [segment]);
      context.globalAlpha = 1;
      if (attack !== null) {
        this.#drawForecast(segment.startFrame, attack);
      }
      if (index === selected) {
        this.#drawOutline(lane, segment);
      }
      if (index === selected && isStretchable) {
        this.#drawHandle(lane, segment.endFrame);
      }
    }
  }

  /** 押してから出すまでの間と、出す時刻 */
  #drawDelay(lane: Lane, { startsAt, turn }: DelayView): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const waitEnd: number = startsAt - turn;
    const bands: readonly Band[] = [
      { kind: 'wait', start: this.#time, end: waitEnd },
      ...(turn > 0 ? [{ kind: 'turn', start: waitEnd, end: startsAt } as const] : []),
    ];
    for (const band of bands) {
      this.#drawBand(lane, band);
    }
    this.#drawBandLabels(lane, bands);
    context.fillStyle = ACCENT_COLOR;
    context.fillRect(this.#toX(startsAt) - 1.5, lane.y, 3, lane.height);
    const wait: number = Math.round(waitEnd - this.#time);
    this.#drawHeaderLabel(startsAt, turn > 0 ? `${wait}F＋振り向き${turn}F後` : `${wait}F後に出す`, ACCENT_COLOR);
  }

  #drawHint(lane: Lane, hint: string): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = '#aab0cc';
    context.font = `600 12px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(hint, this.#toX(this.#time) + 8, lane.y + lane.height / 2);
  }

  /** 引っ張れることが分かる、帯の端のつまみ */
  #drawHandle(lane: Lane, endFrame: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const height: number = Math.min(26, lane.height - 4);
    context.fillStyle = ACCENT_COLOR;
    context.beginPath();
    context.roundRect(this.#toX(endFrame) - 6, lane.y + (lane.height - height) / 2, 11, height, 4);
    context.fill();
    context.fillStyle = '#14161f';
    for (const offset of [-3, 1]) {
      context.fillRect(this.#toX(endFrame) + offset, lane.y + lane.height / 2 - 5, 1.5, 10);
    }
  }

  #drawForecast(startFrame: number, { hitFrame, isSure }: AttackForecast): void {
    if (hitFrame === null) {
      this.#drawHeaderLabel(startFrame, '届かない', '#aab0cc');
      return;
    }
    const wait: string = `${Math.round(hitFrame - this.#time)}F後`;
    this.#drawImpactLine(hitFrame, isSure ? `${wait} 確定` : wait);
  }

  /** 潰された攻撃が、あとどれだけで当たっていたかを示す */
  #drawMissedImpact({ focus }: TimelineFrame): void {
    const mine: ComparedSegment | null = focus?.self ?? null;
    if (mine?.kind !== 'action') {
      return;
    }
    const startup: number | undefined = actionSpecOf(mine.action).attack?.active.first;
    const impact: number = mine.startFrame + (startup ?? 0);
    if (impact > this.#time) {
      this.#drawImpactLine(impact, `あと${impact - this.#time}Fで命中`);
    }
  }

  /** 攻撃の当たる時刻を両方の段に引き、相手の行動と見比べられるようにする */
  #drawImpactLine(impact: number, label: string): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(impact);
    context.fillStyle = BAND_COLORS.active;
    context.fillRect(x - 1, HEADER_HEIGHT - 4, 2, this.#surface.height);
    this.#drawHeaderLabel(impact, label, '#ff8f92');
  }

  /** 時刻の右上に書く。右端で切れるなら、入る所まで左へ寄せる */
  #drawHeaderLabel(frame: number, label: string, color: string): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = color;
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    const rightmost: number = this.#surface.width - context.measureText(label).width - 2;
    context.fillText(label, Math.min(this.#toX(frame) + 4, rightmost), HEADER_HEIGHT - 6);
  }

  #drawNow(): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(this.#time);
    context.fillStyle = ACCENT_COLOR;
    context.fillRect(x - 1.5, HEADER_HEIGHT - 4, 3, this.#surface.height);
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'right';
    context.textBaseline = 'alphabetic';
    context.fillText(`今 ${Math.floor(this.#time)}F`, x - 4, HEADER_HEIGHT - 6);
  }
}

function titleOf(segment: TimelineSegment): string {
  switch (segment.kind) {
    case 'hidden':
      return BAND_LABELS.hidden;
    case 'stun':
    case 'turn':
      return '';
    case 'action':
      return actionSpecOf(segment.action).label;
  }
}

function bandsOf(segment: TimelineSegment, end: number): readonly Band[] {
  if (segment.kind !== 'action') {
    return [{ kind: segment.kind, start: segment.startFrame, end }];
  }
  return phasesOf(segment.action, segment.total)
    .map((span: PhaseSpan): Band => ({
      kind: span.phase,
      start: segment.startFrame + span.first - 1,
      end: Math.min(end, segment.startFrame + span.last),
    }))
    .filter((band: Band): boolean => band.end > band.start);
}
