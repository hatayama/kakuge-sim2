import { TURN_FRAMES, actionSpecOf, attackSpecOf, phasesOf } from '../battle/index.ts';
import type {
  ActionSegment,
  ActionSpec,
  AttackKind,
  AttackSpec,
  BattleEvent,
  BattleObservation,
  FighterId,
  FramePhase,
  HitEvent,
  PhaseSpan,
  TimelineSegment,
  TurnSegment,
} from '../battle/index.ts';

/** 見比べる対象。振り向きは、行動と同じように時間を取られるので含める */
export type ComparedSegment = ActionSegment | TurnSegment;

/** 見比べる2つの行動。どちらも、打ち切られなかった場合の長さで持つ */
export interface ClashFocus {
  /** のけぞっている間に斬られたなど、比べる行動がなければnull */
  readonly self: ComparedSegment | null;
  readonly opponent: ActionSegment;
}

export interface HitExplanation {
  readonly reason: string;
  readonly focus: ClashFocus;
}

/** 斬られた瞬間の説明に使う材料 */
interface Clash {
  readonly mine: ActionSegment;
  readonly phase: FramePhase;
  readonly foe: ActionSegment;
  readonly foeMove: AttackKind;
  readonly frame: number;
  readonly distance: number;
}

/** プレイヤーが斬られていれば、なぜ斬られたのかを、実際に技を出した時刻から説明する。斬られていなければnull */
export function explainSufferedHit(
  events: readonly BattleEvent[],
  observation: BattleObservation,
  player: FighterId,
): HitExplanation | null {
  const hits: readonly HitEvent[] = events.filter((event: BattleEvent): event is HitEvent => event.type === 'hit');
  const suffered: HitEvent | undefined = hits.find(({ attacker }: HitEvent): boolean => attacker !== player);
  const foe: ActionSegment | null = lastActionOf(observation.opponent.timeline);
  if (suffered === undefined || foe === null) {
    return null;
  }
  if (suffered.isTurning) {
    return {
      reason: `背後に回られると、振り向くのに${TURN_FRAMES}Fかかる。その間に、相手の${labelOf(foe)}が届いた`,
      focus: { self: lastTurnOf(observation.self.timeline), opponent: foe },
    };
  }
  const mine: ActionSegment | null = suffered.interrupted === null ? null : lastActionOf(observation.self.timeline);
  const focus: ClashFocus = { self: mine, opponent: foe };
  if (hits.length > 1) {
    return { reason: 'お互いの攻撃が、同じフレームに届いた', focus };
  }
  if (suffered.interrupted === null || mine === null) {
    return { reason: 'のけぞっている間は、避けることも斬り返すこともできない', focus };
  }
  const { phase }: { phase: FramePhase } = suffered.interrupted;
  const clash: Clash = {
    mine, phase, foe, foeMove: suffered.move, frame: observation.frame, distance: observation.distance,
  };
  return { reason: reasonOf(clash), focus };
}

function reasonOf(clash: Clash): string {
  const { mine, phase }: Clash = clash;
  const spec: ActionSpec = actionSpecOf(mine.action);
  if (phase === 'recovery') {
    return reasonOfRecovery(clash);
  }
  if (spec.attack !== null) {
    return phase === 'startup' ? reasonOfSlowAttack(clash, spec.attack) : reasonOfMissedAttack(clash, spec.attack);
  }
  if (spec.invincible !== null) {
    return `${spec.label}が無敵になるのは${spec.invincible.first}F目から。その前に、${describeFoe(clash)}が届いた`;
  }
  return `「${spec.label}」の間は無防備。${describeFoe(clash)}が届いた`;
}

function reasonOfSlowAttack(clash: Clash, attack: AttackSpec): string {
  const { mine, frame }: Clash = clash;
  const margin: number = mine.startFrame + attack.active.first - frame;
  return `${attack.active.first}Fで当たる${labelOf(mine)}より、${describeFoe(clash)}が${margin}F先に届いた`;
}

function reasonOfMissedAttack({ mine, foe, foeMove, distance }: Clash, attack: AttackSpec): string {
  if (distance <= attack.reach) {
    return `${labelOf(mine)}は避けられていて、${labelOf(foe)}をもらった`;
  }
  const foeReach: string = toMeters(attackSpecOf(foeMove).reach);
  return `${labelOf(mine)}は${toMeters(attack.reach)}まで。${toMeters(distance)}先の相手には届かず、${foeReach}届く${labelOf(foe)}をもらった`;
}

function reasonOfRecovery({ mine, foe, frame }: Clash): string {
  const recovery: PhaseSpan | undefined = phasesOf(mine.action, mine.total).at(-1);
  const length: number = recovery === undefined ? 0 : recovery.last - recovery.first + 1;
  const remaining: number = mine.endFrame - frame;
  return `${labelOf(mine)}のあとの隙は${length}F。動けるまであと${remaining}Fのところに、相手の${labelOf(foe)}が届いた`;
}

/** 相手の攻撃を、自分とどれだけずれて出たかと合わせて言う。速さの数字だけでは、負けた理由にならないため */
function describeFoe({ mine, foe, foeMove }: Clash): string {
  const lead: number = mine.startFrame - foe.startFrame;
  const timing: string = lead === 0 ? '同時に' : lead > 0 ? `${lead}F早く` : `${-lead}F遅れて`;
  return `${timing}出た相手の${labelOf(foe)}（${attackSpecOf(foeMove).active.first}F）`;
}

function lastActionOf(timeline: readonly TimelineSegment[]): ActionSegment | null {
  const last: TimelineSegment | undefined = timeline.findLast(({ kind }: TimelineSegment): boolean => kind === 'action');
  if (last?.kind !== 'action') {
    return null;
  }
  return { ...last, endFrame: last.startFrame + last.total, isInterrupted: false };
}

function lastTurnOf(timeline: readonly TimelineSegment[]): TurnSegment | null {
  const last: TimelineSegment | undefined = timeline.findLast(({ kind }: TimelineSegment): boolean => kind === 'turn');
  return last?.kind === 'turn' ? { ...last, endFrame: last.startFrame + TURN_FRAMES, isInterrupted: false } : null;
}

function labelOf({ action }: ActionSegment): string {
  return actionSpecOf(action).label;
}

function toMeters(centimeters: number): string {
  return `${(centimeters / 100).toFixed(1)}m`;
}
