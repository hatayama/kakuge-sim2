import { MOVEMENT_RECOVERY, isMovement, totalFramesOf } from '../battle/index.ts';
import type { ActionSegment, AttackForecast, BattleObservation, ForecastStep, TimelineSegment, TurnSegment } from '../battle/index.ts';
import type { PlanItem } from '../match/index.ts';

/** 組んでいる途中の予定と、その見込み */
export interface PlanView {
  readonly items: readonly PlanItem[];
  /** itemsのうち、まだ始まっていないものの見込み */
  readonly steps: readonly ForecastStep[];
  readonly selected: number | null;
}

/** タイムラインに置く、予定の1本 */
export interface PlannedBar {
  readonly index: number;
  readonly segment: ActionSegment;
  readonly isStretchable: boolean;
  readonly attack: AttackForecast | null;
}

/** 予定を、タイムラインに並べる帯にする。続けている途中の待つ・歩くは、変えたあとの長さにする */
export function layoutPlan({ self }: BattleObservation, { items, steps }: PlanView): readonly PlannedBar[] {
  const queuedFrom: number = items.length - steps.length;
  const queued: readonly PlannedBar[] = steps.map(({ choice, startFrame, endFrame, attack }: ForecastStep, at: number): PlannedBar => ({
    index: queuedFrom + at,
    segment: { kind: 'action', action: choice.action, startFrame, endFrame, total: totalFramesOf(choice), isInterrupted: false },
    isStretchable: isMovement(choice),
    attack,
  }));
  const running: TimelineSegment | undefined = self.timeline.at(-1);
  const [first]: readonly PlanItem[] = items;
  if (queuedFrom === 0 || first === undefined || !isMovement(first.choice) || running?.kind !== 'action') {
    return queued;
  }
  const total: number = first.choice.frames + MOVEMENT_RECOVERY;
  const segment: ActionSegment = { ...running, total, endFrame: running.startFrame + total };
  return [{ index: 0, segment, isStretchable: true, attack: null }, ...queued];
}

/** 予定と予定の間に挟まる振り向き。描かないと、なぜ次がすぐ始まらないのか分からない */
export function turnsBetween(bars: readonly PlannedBar[]): readonly TurnSegment[] {
  return bars.flatMap(({ segment }: PlannedBar, at: number): readonly TurnSegment[] => {
    const next: PlannedBar | undefined = bars[at + 1];
    if (next === undefined || next.segment.startFrame === segment.endFrame) {
      return [];
    }
    return [{ kind: 'turn', startFrame: segment.endFrame, endFrame: next.segment.startFrame, isInterrupted: false }];
  });
}
