import { ATTACK_KINDS, MOVEMENT_RECOVERY, ROLL_BEHIND_DISTANCE, ROLL_FORWARD_LIMIT, WALK_SPEED, actionSpecOf, attackSpecOf } from './moves.ts';
import type { AttackKind, AttackSpec, MovementKind } from './moves.ts';

/** いちばん短い待ち。これを挟めば、それ以降の好きな時刻に攻撃を合わせられる */
const SHORTEST_WAIT: number = 1 + MOVEMENT_RECOVERY;

/** 相手が次の行動を選べる、最も早い場面。まだ見えていない相手なら、見えなくなった瞬間 */
export interface Opening {
  readonly frame: number;
  readonly position: number;
  /** 続いている途中を最後に見た、待つ・歩く。いつまで続けたかは分からない */
  readonly runningMovement: MovementKind | null;
}

/** 当てられうる時刻。onceのちょうどその時と、from以降のいつでも */
interface ThreatTimes {
  readonly once: number;
  readonly from: number;
}

/** 相手がどんな行動をつないだとしても、afterとbeforeの間に攻撃が届きうるか（両端は含まない） */
export function canBeHitBetween(opening: Opening, distance: number, after: number, before: number): boolean {
  return ATTACK_KINDS.some((move: AttackKind): boolean => {
    const { once, from }: ThreatTimes = threatTimesOf(opening, distance, attackSpecOf(move));
    return (after < once && once < before) || Math.max(from, after + 1) < before;
  });
}

function threatTimesOf(opening: Opening, distance: number, { active, reach }: AttackSpec): ThreatTimes {
  const isInReach: boolean = distance <= reach;
  const once: number = opening.frame + active.first + (isInReach ? 0 : Infinity);
  if (isInReach) {
    // 待ちの途中なら、続ける長さを変えるだけで1フレーム単位に合わせられる
    return { once, from: opening.runningMovement === null ? once + SHORTEST_WAIT : once };
  }
  const walkFrames: number = Math.ceil((distance - reach) / WALK_SPEED);
  const recovery: number = opening.runningMovement === 'forward' ? 0 : MOVEMENT_RECOVERY;
  const byWalking: number = opening.frame + walkFrames + recovery + active.first;
  return { once, from: Math.min(byWalking, opening.frame + rollFramesFor(distance) + active.first) };
}

/** 前転で背後まで回り込むのにかかる時間。届かない距離なら無限大 */
function rollFramesFor(distance: number): number {
  const isRollInReach: boolean = distance + ROLL_BEHIND_DISTANCE <= ROLL_FORWARD_LIMIT;
  return isRollInReach ? (actionSpecOf('rollForward').total ?? Infinity) : Infinity;
}
