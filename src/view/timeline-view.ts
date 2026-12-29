import { actionSpecOf, phasesOf } from '../battle/index.ts';
import type { ActionKind, BattleObservation, PhaseSpan, TimelineSegment } from '../battle/index.ts';
import { CanvasSurface } from './canvas-surface.ts';
import type { ClashFocus, ComparedSegment } from './hit-explanation.ts';
import { ACCENT_COLOR, BAND_COLORS, BAND_LABELS, CPU_COLOR, FONT_FAMILY, PLAYER_COLOR } from './theme.ts';
import type { BandKind } from './theme.ts';

const MAX_VISIBLE_FRAMES: number = 130;
const MIN_VISIBLE_FRAMES: number = 90;
/** 10Fの帯に、行動の名前がぎりぎり入る幅 */
const MIN_FRAME_WIDTH: number = 3.6;
const NOW_RATIO: number = 0.45;
const LANE_LABEL_WIDTH: number = 46;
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

export interface TimelineFrame {
  readonly observation: BattleObservation;
  /** 描画用の時刻（フレーム）。小数を含む */
  readonly time: number;
  readonly preview: ActionKind | null;
  /** 斬られた理由として見比べる2つの行動 */
  readonly focus: ClashFocus | null;
}

/** お互いの行動を上下に並べ、隙の長さと、これから出す技の当たる時刻を見比べられるようにする */
export class TimelineView {
  readonly #surface: CanvasSurface;

  constructor(canvas: HTMLCanvasElement) {
    this.#surface = new CanvasSurface(canvas);
  }

  draw(frame: TimelineFrame): void {
    this.#surface.beginFrame();
    const { width, height }: CanvasSurface = this.#surface;
    const context: CanvasRenderingContext2D = this.#surface.context;
    const laneHeight: number = (height - HEADER_HEIGHT - LANE_GAP) / 2;
    const playerLane: Lane = { y: HEADER_HEIGHT, height: laneHeight };
    const cpuLane: Lane = { y: HEADER_HEIGHT + laneHeight + LANE_GAP, height: laneHeight };

    context.save();
    context.beginPath();
    context.rect(LANE_LABEL_WIDTH, 0, width - LANE_LABEL_WIDTH, height);
    context.clip();
    this.#drawGrid(playerLane, frame.time);
    this.#drawGrid(cpuLane, frame.time);
    this.#drawLane(playerLane, frame.observation.self.timeline, frame.focus, frame.focus?.self ?? null, frame.time);
    this.#drawLane(cpuLane, frame.observation.opponent.timeline, frame.focus, frame.focus?.opponent ?? null, frame.time);
    this.#drawPreview(playerLane, frame);
    this.#drawMissedImpact(frame);
    this.#drawNow(frame.time);
    context.restore();

    this.#drawLaneLabel(playerLane, 'あなた', PLAYER_COLOR);
    this.#drawLaneLabel(cpuLane, 'CPU', CPU_COLOR);
  }

  #toX(frame: number, time: number): number {
    const laneWidth: number = this.#surface.width - LANE_LABEL_WIDTH;
    const visibleFrames: number = Math.min(MAX_VISIBLE_FRAMES, Math.max(MIN_VISIBLE_FRAMES, laneWidth / MIN_FRAME_WIDTH));
    return LANE_LABEL_WIDTH + laneWidth * NOW_RATIO + ((frame - time) * laneWidth) / visibleFrames;
  }

  #drawLaneLabel(lane: Lane, text: string, color: string): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = color;
    context.font = `700 13px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(text, 4, lane.y + lane.height / 2);
  }

  #drawGrid(lane: Lane, time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.fillStyle = '#1c1f2e';
    context.fillRect(LANE_LABEL_WIDTH, lane.y, this.#surface.width, lane.height);
    context.fillStyle = '#2d3147';
    const first: number = Math.max(0, Math.ceil((time - MAX_VISIBLE_FRAMES) / GRID_FRAMES) * GRID_FRAMES);
    for (let frame: number = first; frame <= time + MAX_VISIBLE_FRAMES; frame += GRID_FRAMES) {
      context.fillRect(this.#toX(frame, time), lane.y, 1, lane.height);
    }
  }

  #drawLane(
    lane: Lane,
    timeline: readonly TimelineSegment[],
    focus: ClashFocus | null,
    compared: ComparedSegment | null,
    time: number,
  ): void {
    if (focus === null) {
      this.#drawSegments(lane, timeline, time);
      return;
    }
    const context: CanvasRenderingContext2D = this.#surface.context;
    const others: readonly TimelineSegment[] = timeline.filter(
      ({ startFrame }: TimelineSegment): boolean => compared === null || startFrame < compared.startFrame,
    );
    context.globalAlpha = UNFOCUSED_ALPHA;
    this.#drawSegments(lane, others, time);
    context.globalAlpha = 1;
    if (compared !== null) {
      this.#drawSegments(lane, [compared], time);
      this.#drawOutline(lane, compared, time);
    }
  }

  #drawOutline(lane: Lane, segment: ComparedSegment, time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(segment.startFrame, time);
    const width: number = this.#toX(segment.endFrame, time) - x;
    context.strokeStyle = ACCENT_COLOR;
    context.lineWidth = 3;
    context.strokeRect(x + 0.5, lane.y + 1.5, width - 2, lane.height - 3);
  }

  #drawSegments(lane: Lane, segments: readonly TimelineSegment[], time: number): void {
    for (const segment of segments) {
      const end: number = segment.kind === 'hidden' ? time : segment.endFrame;
      if (end < time - MAX_VISIBLE_FRAMES) {
        continue;
      }
      const bands: readonly Band[] = bandsOf(segment, end);
      for (const band of bands) {
        this.#drawBand(lane, band, time);
      }
      if (lane.height >= TWO_LINE_HEIGHT) {
        this.#drawTitle(lane, segment, end, time);
        this.#drawBandLabels(lane, bands, time);
        continue;
      }
      const isTitled: boolean = this.#drawTitle(lane, segment, bands[0]?.end ?? end, time);
      this.#drawBandLabels(lane, isTitled ? bands.slice(1) : bands, time);
    }
  }

  #drawBand(lane: Lane, band: Band, time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(band.start, time);
    const width: number = this.#toX(band.end, time) - x;
    context.fillStyle = BAND_COLORS[band.kind];
    context.fillRect(x, lane.y, Math.max(0, width - 1), lane.height);
  }

  #drawBandLabels(lane: Lane, bands: readonly Band[], time: number): void {
    for (const band of bands.filter(({ kind }: Band): boolean => kind !== 'hidden')) {
      this.#drawBandLabel(lane, band, time);
    }
  }

  #drawBandLabel(lane: Lane, band: Band, time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(band.start, time);
    const width: number = this.#toX(band.end, time) - x;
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
  #drawTitle(lane: Lane, segment: TimelineSegment, end: number, time: number): boolean {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = Math.max(LANE_LABEL_WIDTH, this.#toX(segment.startFrame, time));
    const width: number = this.#toX(end, time) - x;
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

  #drawPreview(lane: Lane, { observation, time, preview }: TimelineFrame): void {
    if (preview === null || !observation.self.isChoosing) {
      return;
    }
    const context: CanvasRenderingContext2D = this.#surface.context;
    context.globalAlpha = 0.55;
    const segment: TimelineSegment = {
      kind: 'action',
      action: preview,
      startFrame: observation.frame,
      endFrame: observation.frame + actionSpecOf(preview).total,
      isInterrupted: false,
    };
    this.#drawSegments(lane, [segment], time);
    context.globalAlpha = 1;
    const startup: number | undefined = actionSpecOf(preview).attack?.active.first;
    if (startup !== undefined) {
      this.#drawImpactLine(observation.frame + startup, `${startup}F後に当たる`, time);
    }
  }

  /** 潰された攻撃が、あとどれだけで当たっていたかを示す */
  #drawMissedImpact({ focus, time }: TimelineFrame): void {
    const mine: ComparedSegment | null = focus?.self ?? null;
    if (mine?.kind !== 'action') {
      return;
    }
    const startup: number | undefined = actionSpecOf(mine.action).attack?.active.first;
    const impact: number = mine.startFrame + (startup ?? 0);
    if (impact > time) {
      this.#drawImpactLine(impact, `あと${impact - time}Fで命中`, time);
    }
  }

  /** 攻撃の当たる時刻を両方の段に引き、相手の行動と見比べられるようにする */
  #drawImpactLine(impact: number, label: string, time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(impact, time);
    context.fillStyle = BAND_COLORS.active;
    context.fillRect(x - 1, HEADER_HEIGHT - 4, 2, this.#surface.height);
    context.fillStyle = '#ff8f92';
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'left';
    context.textBaseline = 'alphabetic';
    context.fillText(label, x + 4, HEADER_HEIGHT - 6);
  }

  #drawNow(time: number): void {
    const context: CanvasRenderingContext2D = this.#surface.context;
    const x: number = this.#toX(time, time);
    context.fillStyle = ACCENT_COLOR;
    context.fillRect(x - 1.5, HEADER_HEIGHT - 4, 3, this.#surface.height);
    context.font = `700 12px ${FONT_FAMILY}`;
    context.textAlign = 'right';
    context.textBaseline = 'alphabetic';
    context.fillText(`今 ${Math.floor(time)}F`, x - 4, HEADER_HEIGHT - 6);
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
  return phasesOf(segment.action)
    .map((span: PhaseSpan): Band => ({
      kind: span.phase,
      start: segment.startFrame + span.first - 1,
      end: Math.min(end, segment.startFrame + span.last),
    }))
    .filter((band: Band): boolean => band.end > band.start);
}
