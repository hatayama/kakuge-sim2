import { attackSpecOf, isMovementKind } from '../battle/index.ts';
import type { ActionKind, ActionSegment, AttackKind, BattleObservation, Choice, TimelineSegment } from '../battle/index.ts';

type Weights = Readonly<Partial<Record<ActionKind, number>>>;

/** 見えている隙を狩る確率。1にすると機械的に狩り続けて、人が勝てなくなる */
const PUNISH_RATE: number = 0.75;

/** 小攻撃が届く間合い */
const NEAR_WEIGHTS: Weights = { wait: 12, small: 42, large: 10, spotDodge: 18, rollForward: 8, back: 7, rollBack: 3 };
/** 大攻撃だけが届く間合いと、その一歩外。不用意に歩くと斬られるので、すり抜けを混ぜる */
const MIDDLE_WEIGHTS: Weights = { wait: 22, large: 28, spotDodge: 8, rollForward: 26, back: 8, forward: 8 };
const EDGE_WEIGHTS: Weights = { wait: 30, rollForward: 30, back: 6, forward: 34 };
const FAR_WEIGHTS: Weights = { wait: 22, back: 4, forward: 74 };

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
  large: ['rollForward'],
  spotDodge: ['large', 'wait'],
  rollForward: ['wait'],
  rollBack: ['forward'],
};
const EDGE_COUNTERS: Counters = {
  small: ['forward'],
  large: ['rollForward'],
  spotDodge: ['forward'],
  rollForward: ['wait'],
  rollBack: ['forward'],
};
/** 相手が一歩踏み込めば大攻撃が届く、間合いのすぐ外の幅 */
const EDGE_MARGIN: number = 40;
const HABIT_MEMORY: number = 6;
const HABIT_MIN_SAMPLES: number = 2;
/** 癖への対策に割く割合。1にすると対策そのものが読まれて、裏をかかれ続ける */
const COUNTER_RATE: number = 0.7;
/** 待つ・歩くの長さの幅。毎回同じ長さだと、終わりの隙を狙われる */
const SHORTEST_MOVEMENT: number = 5;
const LONGEST_MOVEMENT: number = 16;

/**
 * CPUの次の行動を決める。
 * 人間側と同じ見え方の戦況だけを受け取るので、隠れている行動を見て反応することはない。
 * randomは0以上1未満を返す関数。
 */
export function chooseCpuAction(observation: BattleObservation, random: () => number): Choice {
  const punish: AttackKind | null = strongestOf(observation.sureHits);
  if (punish !== null && random() < PUNISH_RATE) {
    return { action: punish };
  }
  const action: ActionKind = pickWeighted(weightsFor(observation), random());
  if (!isMovementKind(action)) {
    return { action };
  }
  const variety: number = LONGEST_MOVEMENT - SHORTEST_MOVEMENT + 1;
  return { action, frames: SHORTEST_MOVEMENT + Math.floor(random() * variety) };
}

/** 待つ・歩くの途中で、見えた隙を狩るために切り上げるか */
export function shouldCpuCutShort({ runningMovement, sureHits }: BattleObservation): boolean {
  return runningMovement !== null && runningMovement.elapsed > 0 && sureHits.length > 0;
}

function strongestOf(attacks: readonly AttackKind[]): AttackKind | null {
  if (attacks.includes('large')) {
    return 'large';
  }
  return attacks[0] ?? null;
}

function weightsFor({ distance, opponent }: BattleObservation): Weights {
  const habits: readonly HabitKind[] = recentHabitsOf(opponent.timeline);
  if (distance <= attackSpecOf('small').reach) {
    return withCounters(NEAR_WEIGHTS, NEAR_COUNTERS, habits);
  }
  if (distance <= attackSpecOf('large').reach) {
    return withCounters(MIDDLE_WEIGHTS, MIDDLE_COUNTERS, habits);
  }
  if (distance <= attackSpecOf('large').reach + EDGE_MARGIN) {
    return withCounters(EDGE_WEIGHTS, EDGE_COUNTERS, habits);
  }
  return FAR_WEIGHTS;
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
    .filter((segment: TimelineSegment): segment is ActionSegment => segment.kind === 'action')
    .map((segment: ActionSegment): ActionKind => segment.action)
    .filter((action: ActionKind): action is HabitKind => action in NEAR_COUNTERS)
    .slice(-HABIT_MEMORY);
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
