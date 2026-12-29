import { attackSpecOf, isMovementKind } from '../battle/index.ts';
import type {
  ActionKind,
  AttackKind,
  BattleEvent,
  BattleObservation,
  FighterObservation,
  Stance,
  TimelineSegment,
} from '../battle/index.ts';

/** 隠れていた相手の動きが、まとめて明らかになったこと */
export interface Reveal {
  /** 明らかになる直前に見えていた戦況 */
  readonly before: BattleObservation;
  readonly after: BattleObservation;
  /** 隠れていたのは、この時刻から */
  readonly from: number;
  /** この時刻まで */
  readonly to: number;
}

/** 相手に届かず終わった、自分の攻撃 */
export interface Whiff {
  readonly move: AttackKind;
  /** 判定が消えるときの、相手との距離 */
  readonly distance: number;
  readonly isBehind: boolean;
  /** そのとき相手がしていたこと。のけぞりや振り向きならnull */
  readonly opponentAction: ActionKind | null;
}

/** 始めた時刻も含む、自分の攻撃 */
export interface Swing {
  readonly move: AttackKind;
  readonly startFrame: number;
}

/**
 * 1フレーム進んだ前後を比べて、隠れていた動きが明らかになったかを調べる。なっていなければnull。
 * 歩きや待ちは遅れて少しずつ見えていくので、技が見えたときと、隠れている間に攻撃が当たったときだけを数える。
 */
export function revealBetween(
  before: BattleObservation,
  after: BattleObservation,
  events: readonly BattleEvent[],
): Reveal | null {
  const hidden: TimelineSegment | undefined = before.opponent.timeline.at(-1);
  if (hidden?.kind !== 'hidden') {
    return null;
  }
  const isStruck: boolean = events.some(({ type }: BattleEvent): boolean => type === 'hit');
  const isSighted: boolean = countSighted(after) > countSighted(before);
  const from: number = hidden.startFrame;
  if ((!isStruck && !isSighted) || hasOnlyWaited(after.opponent, from)) {
    return null;
  }
  return { before, after, from, to: after.frame };
}

/** 正体の見えている、相手の技の数 */
export function countSighted({ opponent }: BattleObservation): number {
  return opponent.timeline.filter(
    (segment: TimelineSegment): boolean => segment.kind === 'action' && !isMovementKind(segment.action),
  ).length;
}

/** 時間を止めたまま、frameの時刻の相手だけを映した戦況 */
export function sceneOf({ before, after }: Reveal, frame: number): BattleObservation {
  const { position, facing }: Stance = stanceAt(after.opponent, frame);
  const opponent: FighterObservation = {
    ...before.opponent,
    position,
    facing,
    timeline: after.opponent.timeline
      // 当たった瞬間ののけぞりは、たどり終えてから見せる
      .filter(({ kind, startFrame }: TimelineSegment): boolean => startFrame <= frame && (kind !== 'stun' || startFrame < after.frame))
      .map(withoutInterruption),
  };
  return { ...before, opponent, distance: Math.abs(position - before.self.position) };
}

/** 攻撃の判定が消えたときの相手がもう見えていて、届いていなければ、その様子。まだ分からなければnull */
export function whiffOf({ move, startFrame }: Swing, { self, opponent }: BattleObservation): Whiff | null {
  const lastActive: number = startFrame + attackSpecOf(move).active.last;
  if (lastActive >= opponent.path.length) {
    return null;
  }
  const { position, facing }: Stance = stanceAt(self, lastActive);
  const gap: number = (stanceAt(opponent, lastActive).position - position) * facing;
  const doing: TimelineSegment | undefined = opponent.timeline.findLast(
    (segment: TimelineSegment): boolean => segment.startFrame < lastActive,
  );
  return {
    move,
    distance: Math.abs(gap),
    isBehind: gap < 0,
    opponentAction: doing?.kind === 'action' ? doing.action : null,
  };
}

function stanceAt({ path }: FighterObservation, frame: number): Stance {
  const stance: Stance | undefined = path[frame];
  if (stance === undefined) {
    throw new Error(`the stance at frame ${frame} is unknown`);
  }
  return stance;
}

function hasOnlyWaited({ timeline }: FighterObservation, from: number): boolean {
  return timeline
    .filter((segment: TimelineSegment): boolean => segment.kind === 'hidden' || segment.endFrame > from)
    .every((segment: TimelineSegment): boolean =>
      segment.kind === 'stun' || (segment.kind === 'action' && segment.action === 'wait'),
    );
}

/** 打ち切られる前の時刻を映すときは、まだ続いているものとして見せる */
function withoutInterruption(segment: TimelineSegment): TimelineSegment {
  if (segment.kind !== 'action' || !segment.isInterrupted) {
    return segment;
  }
  return { ...segment, endFrame: segment.startFrame + segment.total, isInterrupted: false };
}
