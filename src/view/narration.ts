import { actionSpecOf, attackSpecOf, isMovementKind } from '../battle/index.ts';
import type {
  ActionKind,
  BattleEvent,
  BattleObservation,
  Choice,
  FighterId,
  HiddenSegment,
  HitEvent,
  InterruptedAction,
  Outcome,
  TimelineSegment,
  Travel,
} from '../battle/index.ts';
import type { Reveal, Whiff } from '../match/index.ts';

/** 0.1m刻みで表示すると、0.0mになってしまう距離 */
const SMALLEST_SHOWN_DISTANCE: number = 5;

/** 起きたことを、プレイヤーから見た一言にする。伝えることがなければnull */
export function narrateEvents(events: readonly BattleEvent[], player: FighterId): string | null {
  const hits: readonly HitEvent[] = events.filter((event: BattleEvent): event is HitEvent => event.type === 'hit');
  const [first]: readonly HitEvent[] = hits;
  if (hits.length > 1) {
    return '相打ち！';
  }
  if (first !== undefined) {
    return first.attacker === player ? narrateLanding(first) : narrateSuffering(first);
  }
  const evaded: BattleEvent | undefined = events[0];
  if (evaded === undefined) {
    return null;
  }
  return evaded.attacker === player
    ? `${labelOf(evaded.move)}を避けられた！`
    : `相手の${labelOf(evaded.move)}をかわした！`;
}

/** 隠れていた相手の技の正体と、それで立ち位置がどう変わったか */
export function narrateReveal({ before, after }: Reveal): string {
  const sighted: TimelineSegment | undefined = after.opponent.timeline.findLast(
    (segment: TimelineSegment): boolean => segment.kind === 'action' && !isMovementKind(segment.action),
  );
  if (sighted?.kind !== 'action') {
    return '相手はこう動いていた';
  }
  switch (sighted.action) {
    case 'rollForward':
      return isOnOtherSide(before, after) ? '相手は前転で背後に回っていた！' : '相手は前転で近づいていた！';
    case 'rollBack':
      return '相手は後転で離れていた！';
    default:
      return `相手は${labelOf(sighted.action)}を出していた！`;
  }
}

/** 攻撃がなぜ届かなかったか */
export function narrateWhiff({ move, distance, isBehind, opponentAction }: Whiff): string {
  const result: string = `${labelOf(move)}は空振り`;
  if (isBehind) {
    return `${result}：相手は${opponentAction === 'rollForward' ? '前転で' : ''}背後にいた`;
  }
  const escape: string = opponentAction === 'back' ? '下がって' : opponentAction === 'rollBack' ? '後転で離れて' : '';
  return `${result}：相手は${escape}${toMeters(distance)}先にいた（届くのは${toMeters(attackSpecOf(move).reach)}）`;
}

function isOnOtherSide(before: BattleObservation, after: BattleObservation): boolean {
  return sideOfOpponent(before) !== sideOfOpponent(after);
}

function sideOfOpponent({ self, opponent }: BattleObservation): number {
  return Math.sign(opponent.position - self.position);
}

function toMeters(centimeters: number): string {
  return `${(centimeters / 100).toFixed(1)}m`;
}

/** 技ごとに決まった長さが終わり、動けるようになったこと */
export function describeFreed(finished: Exclude<TimelineSegment, HiddenSegment>): string {
  return `${nameOf(finished)}${finished.endFrame - finished.startFrame}F終わり：動ける`;
}

/** 舞台の行き先に添える2行。続けている途中の歩きは、残りの距離で言う */
export function describeTravel(kind: ActionKind, travel: Travel, isRunning: boolean): readonly [string, string] {
  const gap: string = toMeters(Math.abs(travel.opponentPosition - travel.to));
  const distance: string = isBlocked(travel) ? '動けない' : `${isRunning ? 'あと' : ''}${distanceOf(travel)}`;
  return [`${labelOf(kind)} ${distance}`, travel.isBehind ? `相手の背後${gap}` : `相手まで${gap}`];
}

/** ボタンに出す、短い行き先 */
export function summarizeTravel(choice: Choice, travel: Travel): string {
  if (isBlocked(travel)) {
    return '動けない';
  }
  if ('frames' in choice) {
    return `${choice.frames}Fで${distanceOf(travel)}`;
  }
  return `${distanceOf(travel)}${travel.isBehind ? '背後へ' : ''}`;
}

/** 壁や相手の体に当たって、表示できるほどは動かないか */
function isBlocked({ from, to }: Travel): boolean {
  return Math.abs(to - from) < SMALLEST_SHOWN_DISTANCE;
}

function distanceOf({ from, to, isEstimate }: Travel): string {
  return `${isEstimate ? '約' : ''}${toMeters(Math.abs(to - from))}`;
}

/** 今どちらの番で、相手がどんな状態かを説明する */
export function describeTurn(observation: BattleObservation, isPlayerTurn: boolean): string {
  if (observation.outcome !== null) {
    return '決着';
  }
  if (!isPlayerTurn) {
    return '進行中';
  }
  if (observation.self.isChoosing && observation.opponent.isChoosing) {
    return '予定を組もう：相手も同時に動く';
  }
  const current: TimelineSegment | undefined = observation.opponent.timeline.at(-1);
  if (current === undefined || current.kind === 'hidden') {
    return '予定を組もう：相手の動きを読め';
  }
  return `予定を組もう：相手の${nameOf(current)}は残り${current.endFrame - observation.frame}F`;
}

function nameOf(segment: Exclude<TimelineSegment, HiddenSegment>): string {
  switch (segment.kind) {
    case 'action':
      return labelOf(segment.action);
    case 'stun':
      return 'のけぞり';
    case 'turn':
      return '振り向き';
  }
}

export function describeOutcome(outcome: Outcome, player: FighterId): string {
  if (outcome.winner === null) {
    return '引き分け';
  }
  return outcome.winner === player ? 'あなたの勝ち！' : 'CPUの勝ち';
}

function narrateLanding({ move, interrupted, isTurning }: HitEvent): string {
  if (isTurning) {
    return `振り向く前に、背後から${labelOf(move)}が命中！`;
  }
  if (interrupted === null) {
    return `${labelOf(move)}で追撃！`;
  }
  const target: string = `相手の「${labelOf(interrupted.action)}」`;
  return isCrushed(interrupted) ? `${labelOf(move)}で${target}を潰した！` : `${target}${gapOf(interrupted)}に${labelOf(move)}が命中！`;
}

function narrateSuffering({ move, interrupted, isTurning }: HitEvent): string {
  if (isTurning) {
    return `振り向く前に、背後から${labelOf(move)}をもらった…`;
  }
  if (interrupted === null) {
    return `相手の${labelOf(move)}で追撃された…`;
  }
  const target: string = `自分の「${labelOf(interrupted.action)}」`;
  return isCrushed(interrupted) ? `${target}が${labelOf(move)}に潰された…` : `${target}${gapOf(interrupted)}に${labelOf(move)}をもらった…`;
}

/** 技が効果を出す前か、出している最中に止められたか */
function isCrushed({ phase }: InterruptedAction): boolean {
  return phase === 'startup' || phase === 'active';
}

function gapOf({ phase }: InterruptedAction): string {
  return phase === 'recovery' ? 'の隙' : '';
}

function labelOf(kind: ActionKind): string {
  return actionSpecOf(kind).label;
}
