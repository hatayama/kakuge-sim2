import { attackSpecOf, isAttack } from '../battle/index.ts';
import type {
  ActionKind,
  AttackKind,
  BattleEvent,
  BattleObservation,
  FighterObservation,
  Stance,
  TimelineSegment,
} from '../battle/index.ts';

/** 相手に届かず終わった、自分の攻撃 */
export interface Whiff {
  readonly move: AttackKind;
  /** 判定が消えるときの、相手との距離 */
  readonly distance: number;
  readonly isBehind: boolean;
  /** そのとき相手がしていたこと。のけぞりや振り向きならnull */
  readonly opponentAction: ActionKind | null;
}

/** その時刻に起きて、プレイヤーに知らせること */
export interface News {
  readonly events: readonly BattleEvent[];
  readonly whiff: Whiff | null;
}

/** 立ち位置や行動の列からはたどれない、1フレームぶんの記録 */
export interface Moment {
  readonly selfHp: number;
  readonly opponentHp: number;
  readonly events: readonly BattleEvent[];
}

const NO_NEWS: News = { events: [], whiff: null };

/**
 * 1回の実行で起きたことの記録。
 *
 * 使い方: fromからtoまで、sceneAt()を順に映しながら、newsAt()を知らせる。
 * 見せるのは、次に行動を選ぶ時点で分かっていることだけ。流している間は予定を変えられないので、
 * 後で分かる動きを早めに見せても有利にはならないが、選ぶ時点で隠れているはずの動きまで見せると読み合いが壊れる。
 */
export class Footage {
  /** 流し始める時刻。隠れている間に相手が動いていたら、実行した時刻より前になる */
  readonly from: number;
  /** 実行した時刻 */
  readonly startedAt: number;
  readonly to: number;
  readonly #end: BattleObservation;
  readonly #moments: readonly Moment[];
  readonly #whiffs: ReadonlyMap<number, Whiff>;

  /** startは実行する直前の、endは次に選べるようになったときの戦況。momentsの添字は時刻 */
  constructor(start: BattleObservation, end: BattleObservation, moments: readonly Moment[]) {
    this.startedAt = start.frame;
    this.to = end.frame;
    this.#end = end;
    this.#moments = moments;
    const shownUntil: number = lastKnownFrameOf(start.opponent);
    this.from = hasMovedBetween(end.opponent, shownUntil, start.frame) ? shownUntil : start.frame;
    this.#whiffs = this.#findWhiffs();
  }

  sceneAt(frame: number): BattleObservation {
    if (frame === this.to) {
      return this.#end;
    }
    const { selfHp, opponentHp }: Moment = this.#momentAt(frame);
    const self: FighterObservation = { ...appearanceAt(this.#end.self, frame), hp: selfHp };
    const opponent: FighterObservation = { ...appearanceAt(this.#end.opponent, frame), hp: opponentHp };
    return {
      frame,
      self,
      opponent,
      distance: Math.abs(opponent.position - self.position),
      runningMovement: null,
      sureHits: [],
      outcome: null,
    };
  }

  newsAt(frame: number): News {
    if (frame <= this.from || frame > lastKnownFrameOf(this.#end.opponent)) {
      return NO_NEWS;
    }
    return { events: this.#momentAt(frame).events, whiff: this.#whiffs.get(frame) ?? null };
  }

  #momentAt(frame: number): Moment {
    const moment: Moment | undefined = this.#moments[frame];
    if (moment === undefined || frame > this.to) {
      throw new Error(`frame ${frame} is not recorded`);
    }
    return moment;
  }

  /** 当たる・避けられる・潰されるのどれでもなく終わった攻撃を、判定が消えた時刻ごとに集める */
  #findWhiffs(): ReadonlyMap<number, Whiff> {
    const whiffs: Map<number, Whiff> = new Map();
    for (const segment of this.#end.self.timeline) {
      if (segment.kind !== 'action' || !isAttack(segment.action) || segment.startFrame < this.startedAt) {
        continue;
      }
      const lastActive: number = segment.startFrame + attackSpecOf(segment.action).active.last;
      const isSettled: boolean = this.#moments
        .slice(segment.startFrame + 1, lastActive + 1)
        .some(({ events }: Moment): boolean => events.length > 0);
      if (!isSettled && lastActive <= Math.min(this.to, lastKnownFrameOf(this.#end.opponent))) {
        whiffs.set(lastActive, describeWhiff(segment.action, lastActive, this.#end));
      }
    }
    return whiffs;
  }
}

/** その人の動きが、いつまで分かっているか */
function lastKnownFrameOf({ path }: FighterObservation): number {
  return path.length - 1;
}

/** 分からなかった間に、待つ以外のことをしていたと、後から分かったか */
function hasMovedBetween({ timeline }: FighterObservation, from: number, to: number): boolean {
  return timeline.some((segment: TimelineSegment): boolean =>
    segment.kind !== 'hidden' &&
    segment.startFrame < to &&
    segment.endFrame > from &&
    !(segment.kind === 'action' && segment.action === 'wait'),
  );
}

/** 後から分かったことを使って、frameの時刻の姿を映す。分かっていない時刻なら、最後に分かっている姿で止めておく */
function appearanceAt(fighter: FighterObservation, frame: number): FighterObservation {
  const known: number = Math.min(frame, lastKnownFrameOf(fighter));
  const { position, facing }: Stance = stanceAt(fighter, known);
  return {
    ...fighter,
    position,
    facing,
    isChoosing: false,
    timeline: fighter.timeline
      .filter(({ startFrame }: TimelineSegment): boolean => startFrame <= frame)
      .map((segment: TimelineSegment): TimelineSegment => asSeenAt(segment, frame)),
    path: fighter.path.slice(0, known + 1),
  };
}

/** 打ち切られる前の時刻を映すときは、まだ続いているものとして見せる */
function asSeenAt(segment: TimelineSegment, frame: number): TimelineSegment {
  if (segment.kind !== 'action' || !segment.isInterrupted || frame >= segment.endFrame) {
    return segment;
  }
  return { ...segment, endFrame: segment.startFrame + segment.total, isInterrupted: false };
}

function describeWhiff(move: AttackKind, lastActive: number, { self, opponent }: BattleObservation): Whiff {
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
