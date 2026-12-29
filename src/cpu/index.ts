import { actionSpecOf } from '../battle/index.ts';
import type { ActionKind, AttackKind, BattleObservation, TimelineSegment } from '../battle/index.ts';

type Weights = Readonly<Partial<Record<ActionKind, number>>>;

/** 見えている隙を狩る確率。1にすると機械的に狩り続けて、人が勝てなくなる */
const PUNISH_RATE: number = 0.75;

const NEAR_WEIGHTS: Weights = { small: 40, large: 14, spotDodge: 18, wait: 12, rollForward: 8, back: 7, rollBack: 3 };
const MIDDLE_WEIGHTS: Weights = { large: 26, spotDodge: 6, wait: 20, rollForward: 10, back: 10, forward: 28 };
const FAR_WEIGHTS: Weights = { wait: 22, rollForward: 10, back: 4, forward: 64 };

/** 相手が何かの途中で、まだ小攻撃が来ていない。残る候補は大攻撃か回避なので、隙を狙いにいく */
const NEAR_COMMITTED_WEIGHTS: Weights = { small: 50, wait: 28, large: 10, spotDodge: 12 };
/** 相手が何かの途中で、小攻撃の届かない所にいる。空振りの隙に長い大攻撃を狙う */
const MIDDLE_COMMITTED_WEIGHTS: Weights = { large: 55, wait: 25, back: 10, forward: 10 };

/** 癖として数える技。歩きと待ちは間合いの調整なので数えない */
type HabitKind = Exclude<ActionKind, 'back' | 'wait' | 'forward'>;
type Counters = Readonly<Record<HabitKind, readonly ActionKind[]>>;

/** 相手の癖に勝てる行動。小攻撃が届くかどうかで変わる */
const NEAR_COUNTERS: Counters = {
  small: ['spotDodge'],
  large: ['small', 'rollForward'],
  spotDodge: ['large', 'wait'],
  rollForward: ['small', 'wait'],
  rollBack: ['forward', 'wait'],
};
const MIDDLE_COUNTERS: Counters = {
  small: ['large', 'back'],
  large: ['rollForward', 'forward'],
  spotDodge: ['large', 'wait'],
  rollForward: ['wait'],
  rollBack: ['forward'],
};
const HABIT_MEMORY: number = 6;
const HABIT_MIN_SAMPLES: number = 2;
/** 癖への対策に割く割合。1にすると対策そのものが読まれて、裏をかかれ続ける */
const COUNTER_RATE: number = 0.7;

/**
 * CPUの次の行動を決める。
 * 人間側と同じ見え方の戦況だけを受け取るので、隠れている行動を見て反応することはない。
 * randomは0以上1未満を返す関数。
 */
export function chooseCpuAction(observation: BattleObservation, random: () => number): ActionKind {
  const punish: AttackKind | null = strongestOf(observation.sureHits);
  if (punish !== null && random() < PUNISH_RATE) {
    return punish;
  }
  return pickWeighted(weightsFor(observation), random());
}

function strongestOf(attacks: readonly AttackKind[]): AttackKind | null {
  if (attacks.includes('large')) {
    return 'large';
  }
  return attacks[0] ?? null;
}

function weightsFor(observation: BattleObservation): Weights {
  const isNear: boolean = observation.distance <= reachOf('small');
  if (!isNear && observation.distance > reachOf('large')) {
    return FAR_WEIGHTS;
  }
  if (isOpponentCommitted(observation)) {
    return isNear ? NEAR_COMMITTED_WEIGHTS : MIDDLE_COMMITTED_WEIGHTS;
  }
  const habits: readonly HabitKind[] = recentHabitsOf(observation.opponent.timeline);
  return isNear
    ? withCounters(NEAR_WEIGHTS, NEAR_COUNTERS, habits)
    : withCounters(MIDDLE_WEIGHTS, MIDDLE_COUNTERS, habits);
}

/** 正体の分からない行動が、小攻撃の発生より長く続いているか */
function isOpponentCommitted(observation: BattleObservation): boolean {
  const current: TimelineSegment | undefined = observation.opponent.timeline.at(-1);
  const smallStartup: number = actionSpecOf('small').attack?.active.first ?? 0;
  return current?.kind === 'hidden' && observation.frame - current.startFrame >= smallStartup;
}

function withCounters(base: Weights, counters: Counters, habits: readonly HabitKind[]): Weights {
  if (habits.length < HABIT_MIN_SAMPLES) {
    return base;
  }
  const weights: Partial<Record<ActionKind, number>> = {};
  for (const [kind, weight] of entriesOf(base)) {
    weights[kind] = ((1 - COUNTER_RATE) * weight) / totalOf(base);
  }
  for (const habit of habits) {
    const answers: readonly ActionKind[] = counters[habit];
    for (const answer of answers) {
      weights[answer] = (weights[answer] ?? 0) + COUNTER_RATE / habits.length / answers.length;
    }
  }
  return weights;
}

function recentHabitsOf(timeline: readonly TimelineSegment[]): readonly HabitKind[] {
  return timeline
    .filter((segment: TimelineSegment) => segment.kind === 'action')
    .map((segment): ActionKind => segment.action)
    .filter((action: ActionKind): action is HabitKind => action in NEAR_COUNTERS)
    .slice(-HABIT_MEMORY);
}

function reachOf(kind: AttackKind): number {
  return actionSpecOf(kind).attack?.reach ?? 0;
}

function entriesOf(weights: Weights): readonly [ActionKind, number][] {
  return Object.entries(weights) as [ActionKind, number][];
}

function totalOf(weights: Weights): number {
  return entriesOf(weights).reduce((sum: number, [, weight]: [ActionKind, number]): number => sum + weight, 0);
}

function pickWeighted(weights: Weights, roll: number): ActionKind {
  let remaining: number = roll * totalOf(weights);
  for (const [kind, weight] of entriesOf(weights)) {
    remaining -= weight;
    if (remaining < 0) {
      return kind;
    }
  }
  return 'wait';
}
