import { describe, expect, it } from 'vitest';
import { Battle } from '../battle/index.ts';
import type { ActionKind, BattleObservation, TimelineSegment } from '../battle/index.ts';
import { chooseCpuAction } from './index.ts';

type Random = () => number;

/** 0以上1未満を均等に巡る、再現できる乱数 */
function evenlySpread(count: number): Random {
  let index: number = 0;
  return (): number => (index++ % count) / count;
}

function choicesFor(observation: BattleObservation, count: number): Set<ActionKind> {
  const random: Random = evenlySpread(count);
  return new Set(Array.from({ length: count }, (): ActionKind => chooseCpuAction(observation, random)));
}

/** 1000回選ばせて、指定した行動が選ばれた回数を数える */
function countOf(kinds: readonly ActionKind[], observation: BattleObservation): number {
  const random: Random = evenlySpread(1000);
  const choices: ActionKind[] = Array.from({ length: 1000 }, (): ActionKind => chooseCpuAction(observation, random));
  return choices.filter((choice: ActionKind): boolean => kinds.includes(choice)).length;
}

describe('CPUの選択', () => {
  /** 見えている隙を見逃さず、間に合う中で一番痛い攻撃を選べることを確かめる */
  it('確定する攻撃があれば、それを選ぶことがある', () => {
    const battle: Battle = new Battle({ positions: { p1: -45, p2: 45 } });
    battle.submit({ p1: 'rollForward', p2: 'wait' });
    for (let frame: number = 1; frame <= 20; frame++) {
      if (battle.phase === 'awaitingInput') {
        battle.submit({ p2: 'wait' });
      }
      battle.step();
    }
    expect(chooseCpuAction(battle.observe('p2'), (): number => 0)).toBe('large');
  });

  /** 届かない間合いで攻撃を振り続けて、試合が進まなくなるのを防ぐ */
  it('大攻撃も届かない間合いでは、攻撃を出さない', () => {
    const observation: BattleObservation = new Battle({ positions: { p1: -150, p2: 150 } }).observe('p2');
    const choices: Set<ActionKind> = choicesFor(observation, 200);
    expect(choices).not.toContain('small');
    expect(choices).not.toContain('large');
  });

  /** 近い間合いで手が偏らず、読み合いの相手になることを確かめる */
  it('小攻撃が届く間合いでは、攻撃・回避・待ちを混ぜる', () => {
    const observation: BattleObservation = new Battle({ positions: { p1: -45, p2: 45 } }).observe('p2');
    const choices: Set<ActionKind> = choicesFor(observation, 200);
    for (const expected of ['small', 'large', 'spotDodge', 'rollForward', 'wait'] satisfies ActionKind[]) {
      expect(choices).toContain(expected);
    }
  });

  /** 同じ攻撃の連打だけで勝てないように、癖を読んで対策を増やすことを確かめる */
  it.each<[ActionKind, ActionKind[]]>([
    ['small', ['spotDodge']],
    ['large', ['small', 'rollForward']],
    ['spotDodge', ['large', 'wait']],
  ])('%sを繰り返す相手には、それに勝つ行動を増やす', (habit: ActionKind, counters: ActionKind[]) => {
    const fresh: BattleObservation = new Battle({ positions: { p1: -45, p2: 45 } }).observe('p2');
    const habitual: BattleObservation = {
      ...fresh,
      opponent: {
        ...fresh.opponent,
        timeline: Array.from({ length: 6 }, (_: unknown, index: number): TimelineSegment => ({
          kind: 'action', action: habit, startFrame: index * 50, endFrame: index * 50 + 50, isInterrupted: false,
        })),
      },
    };
    expect(countOf(counters, habitual)).toBeGreaterThan(countOf(counters, fresh) * 1.4);
  });
});
