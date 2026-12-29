import { actionSpecOf, isMovementKind } from '../battle/index.ts';
import type {
  ActionKind,
  BattleEvent,
  BattleObservation,
  FighterId,
  HiddenSegment,
  HitEvent,
  InterruptedAction,
  Outcome,
  TimelineSegment,
} from '../battle/index.ts';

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

/** 相手の技が見えて止まったことを伝える */
export function narrateSighting({ opponent }: BattleObservation): string | null {
  const sighted: TimelineSegment | undefined = opponent.timeline.findLast(
    (segment: TimelineSegment): boolean => segment.kind === 'action' && !isMovementKind(segment.action),
  );
  return sighted?.kind === 'action' ? `相手の${labelOf(sighted.action)}が見えた！` : null;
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
