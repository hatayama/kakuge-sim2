import { ACTION_KINDS, BODY_SPACING, TURN_FRAMES, WALK_DISTANCE, actionSpecOf, attackSpecOf } from './moves.ts';
import type { ActionKind, ActionSpec, AttackKind, AttackSpec } from './moves.ts';

const ATTACK_KINDS: readonly AttackKind[] = ['small', 'large'];

/** 相手が隠れて行動を1つ終えるまでの、かかる時間と近づく量 */
interface Step {
  readonly frames: number;
  readonly approach: number;
}

/** 行動のあとに振り向いたかどうかは隠れていて分からないため、両方の場合を数える */
const STEPS: readonly Step[] = ACTION_KINDS.flatMap((kind: ActionKind): readonly Step[] => {
  const { total }: ActionSpec = actionSpecOf(kind);
  const approach: number = kind === 'forward' ? WALK_DISTANCE : 0;
  return [{ frames: total, approach }, { frames: total + TURN_FRAMES, approach }];
});

/** 相手が次の行動を選べる、最も早い場面。まだ見えていない相手なら、見えなくなった瞬間 */
export interface Opening {
  readonly frame: number;
  /** そのときの、お互いの距離 */
  readonly distance: number;
}

/** nowに出した攻撃が当たるより先に、相手の攻撃が届く可能性があるものを選ぶ */
export function riskyAttacksAgainst(opening: Opening, now: number): readonly AttackKind[] {
  return ATTACK_KINDS.filter((move: AttackKind): boolean =>
    canLandBetween(opening, now, now + attackSpecOf(move).active.first),
  );
}

/** 相手がどんな行動をつないだとしても、afterとbeforeの間に攻撃が届きうるか（両端は含まない） */
function canLandBetween(opening: Opening, after: number, before: number): boolean {
  if (opening.frame >= before) {
    return false;
  }
  const canLandNow: boolean = ATTACK_KINDS.some((move: AttackKind): boolean => {
    const { active, reach }: AttackSpec = attackSpecOf(move);
    const impact: number = opening.frame + active.first;
    return after < impact && impact < before && opening.distance <= reach;
  });
  if (canLandNow) {
    return true;
  }
  return STEPS.some((step: Step): boolean =>
    canLandBetween(
      { frame: opening.frame + step.frames, distance: approached(opening.distance, step.approach) },
      after,
      before,
    ),
  );
}

/** 離れる行動は危険を減らすだけなので数えない。前転は長く、つないでも間に合わない */
function approached(distance: number, approach: number): number {
  return Math.min(distance, Math.max(BODY_SPACING, distance - approach));
}
