import { MOVEMENT_RECOVERY, TURN_FRAMES, WALK_SPEED, actionSpecOf, attackSpecOf, isMovementKind, phasesOf } from '../battle/index.ts';
import type { ActionKind, ActionSpec, HitEvent, InterruptedAction, PhaseSpan } from '../battle/index.ts';

/** 自分が斬られた1回ぶん */
export interface SufferedHit {
  readonly hit: HitEvent;
  /** 実際に減った体力 */
  readonly lost: number;
  /** 同じフレームに、自分も相手を斬っていたか */
  readonly isTrade: boolean;
}

export interface DefeatCause {
  readonly label: string;
  readonly count: number;
  readonly lost: number;
}

export interface DefeatSummary {
  /** 減った体力の多い順 */
  readonly causes: readonly DefeatCause[];
  /** 一番大きい原因への対策 */
  readonly advice: string;
}

/** 斬られた場面の種類と、その直し方 */
interface Diagnosis {
  readonly label: string;
  readonly advice: string;
}

/** 個別に並べる原因の数。残りはまとめる */
const LISTED_CAUSES: number = 3;

/** 1試合で斬られた場面を原因ごとにまとめる。一度も斬られていなければnull */
export function summarizeDefeat(hits: readonly SufferedHit[]): DefeatSummary | null {
  const causes: Map<string, DefeatCause> = new Map();
  const advices: Map<string, string> = new Map();
  for (const suffered of hits) {
    const { label, advice }: Diagnosis = diagnose(suffered);
    const known: DefeatCause = causes.get(label) ?? { label, count: 0, lost: 0 };
    causes.set(label, { label, count: known.count + 1, lost: known.lost + suffered.lost });
    advices.set(label, advice);
  }
  const ranked: readonly DefeatCause[] = [...causes.values()].toSorted((a: DefeatCause, b: DefeatCause): number => b.lost - a.lost);
  const [worst]: readonly DefeatCause[] = ranked;
  if (worst === undefined) {
    return null;
  }
  return { causes: foldTail(ranked), advice: advices.get(worst.label) ?? '' };
}

function foldTail(ranked: readonly DefeatCause[]): readonly DefeatCause[] {
  const tail: readonly DefeatCause[] = ranked.slice(LISTED_CAUSES);
  if (tail.length < 2) {
    return ranked;
  }
  const others: DefeatCause = tail.reduce(
    (sum: DefeatCause, { count, lost }: DefeatCause): DefeatCause => ({ ...sum, count: sum.count + count, lost: sum.lost + lost }),
    { label: 'ほか', count: 0, lost: 0 },
  );
  return [...ranked.slice(0, LISTED_CAUSES), others];
}

function diagnose({ hit, isTrade }: SufferedHit): Diagnosis {
  if (isTrade) {
    return { label: '相打ち', advice: '同じフレームに斬り合っていた。先に当てたいなら、相手の攻撃をかわしてから振る' };
  }
  if (hit.isTurning) {
    return {
      label: '背後に回られて、振り向く前',
      advice: `背後を取られると、振り向くのに${TURN_FRAMES}Fかかる。相手が転がりそうなら、技を出さずに待って小攻撃で狩る`,
    };
  }
  if (hit.interrupted === null) {
    return { label: 'のけぞっている間', advice: 'のけぞっている間は何もできない。その前の一撃をもらわないことが先' };
  }
  return hit.interrupted.phase === 'recovery' ? diagnoseRecovery(hit.interrupted.action) : diagnoseMiddle(hit.interrupted);
}

function diagnoseRecovery(action: ActionKind): Diagnosis {
  if (isMovementKind(action)) {
    return {
      label: '歩き終わりや待ち終わりの隙',
      advice: `歩きや待ちの終わりの${MOVEMENT_RECOVERY}Fは避けられない。大攻撃の届く${reachOf('large')}以内では、細かく刻まない`,
    };
  }
  const { label }: ActionSpec = actionSpecOf(action);
  return { label: `${label}のあとの隙`, advice: adviceOnRecovery(action, label, recoveryOf(action)) };
}

function adviceOnRecovery(action: ActionKind, label: string, recovery: number): string {
  switch (action) {
    case 'large':
      return `${label}は外すと${recovery}F動けない。「届かない」と出ている間は振らず、相手の隙に合わせて使う`;
    case 'small':
      return `${label}は外すと${recovery}F動けない。${reachOf('small')}まで近づいてから振る`;
    case 'rollForward':
      return `${label}は最後の${recovery}Fが無防備。近くで続けて使うと、小攻撃で狩られる`;
    case 'rollBack':
      return `${label}は最後の${recovery}Fが無防備。近すぎる所から下がっても、大攻撃はまだ届く`;
    default:
      return `${label}は最後の${recovery}Fが無防備。相手が攻撃しそうなときだけ使う`;
  }
}

/** 隙に入る前、つまり出している途中で斬られた場合 */
function diagnoseMiddle({ action }: InterruptedAction): Diagnosis {
  const { label, attack, invincible }: ActionSpec = actionSpecOf(action);
  if (invincible !== null) {
    return {
      label: `${label}が無敵になる前`,
      advice: `${label}が無敵になるのは${invincible.first}F目から。攻撃が来ると読んだら、早めに出す`,
    };
  }
  if (attack !== null) {
    return { label: `${label}を出している途中`, advice: adviceOnClash(action, label, attack.active.first) };
  }
  return diagnoseMovement(action, label);
}

function adviceOnClash(action: ActionKind, label: string, startup: number): string {
  if (action === 'large') {
    return `${label}は当たるまで${startup}Fかかる。${reachOf('small')}以内では、${attackSpecOf('small').active.first}Fの小攻撃に先を越される`;
  }
  return '相手の方が先に振っていた。「潰されるかも」と出たら、その場回避か前転でかわしてから斬る';
}

function diagnoseMovement(action: ActionKind, label: string): Diagnosis {
  switch (action) {
    case 'wait':
      return { label: '待っている途中', advice: `${reachOf('large')}以内で待つと、大攻撃が届く。待つならその外まで離れる` };
    case 'back':
      return { label: `${label}の途中`, advice: `${label}は1Fで${WALK_SPEED}cmしか離れない。攻撃が来そうなら、後転かその場回避でかわす` };
    default:
      return { label: `${label}の途中`, advice: `歩いている間は無防備。大攻撃の届く${reachOf('large')}より内側へは、前転で入るとすり抜けられる` };
  }
}

function recoveryOf(action: ActionKind): number {
  const last: PhaseSpan | undefined = phasesOf(action, actionSpecOf(action).total ?? 0).at(-1);
  return last === undefined ? 0 : last.last - last.first + 1;
}

function reachOf(move: 'small' | 'large'): string {
  return `${(attackSpecOf(move).reach / 100).toFixed(1)}m`;
}
