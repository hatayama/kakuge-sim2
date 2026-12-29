import type { ActionSegment, FighterSegment } from './fighter.ts';
import { MOVEMENT_RECOVERY, actionSpecOf } from './moves.ts';

/** 遅れて見ている側が、相手について分かっていること */
export interface Glimpse {
  /** 古い順。続いている途中の待つ・歩くは、見えた所までで切ってある */
  readonly timeline: readonly FighterSegment[];
  /** ここまでの動きが分かっている。長さの決まった行動が見えていれば、今より先になりうる */
  readonly knownUntil: number;
  /** 分かっている最後の時刻に、まだ続いていた待つ・歩く */
  readonly runningMovement: ActionSegment | null;
}

/**
 * 相手の本当の行動の列から、seenUntilまでを見て分かることだけを取り出す。
 * 先まで伝えてよいのは、長さの決まった行動だけ。待つ・歩くの長さは本人の予定なので、いつ終わるかを伝えない。
 */
export function glimpseOf(segments: readonly FighterSegment[], seenUntil: number): Glimpse {
  const timeline: FighterSegment[] = [];
  let knownUntil: number = 0;
  for (const segment of segments) {
    // 見えている行動の直後の振り向きは、お互いの立ち位置から必ず分かる
    if (segment.kind !== 'turn' && segment.startFrame > seenUntil) {
      break;
    }
    if (segment.kind !== 'action' || !isStillMovingAt(segment, seenUntil)) {
      timeline.push(segment);
      knownUntil = segment.endFrame;
      continue;
    }
    const elapsed: number = seenUntil - segment.startFrame;
    if (elapsed === 0) {
      break;
    }
    const seen: ActionSegment = { ...segment, endFrame: seenUntil, total: elapsed + MOVEMENT_RECOVERY };
    return { timeline: [...timeline, seen], knownUntil: seenUntil, runningMovement: seen };
  }
  return { timeline, knownUntil, runningMovement: null };
}

function isStillMovingAt(segment: ActionSegment, frame: number): boolean {
  const isFixedLength: boolean = actionSpecOf(segment.action).total !== null;
  // 終わりの隙に入る瞬間までは、本人がまだ長さを延ばせる
  return !isFixedLength && !segment.isInterrupted && frame <= segment.endFrame - MOVEMENT_RECOVERY;
}
