import { describe, expect, it } from 'vitest';
import type { ActionKind, FramePhase, HitEvent, InterruptedAction } from '../battle/index.ts';
import { summarizeDefeat } from './defeat-summary.ts';
import type { DefeatSummary, SufferedHit } from './defeat-summary.ts';

function during(action: ActionKind, phase: FramePhase): InterruptedAction {
  return { action, phase };
}

function suffered(interrupted: InterruptedAction | null, lost: number, options: Partial<HitEvent> = {}): SufferedHit {
  const hit: HitEvent = { type: 'hit', attacker: 'p2', move: 'large', damage: lost, interrupted, isTurning: false, ...options };
  return { hit, lost, isTrade: false };
}

function labelsOf(summary: DefeatSummary | null): readonly string[] {
  return summary?.causes.map(({ label }: { label: string }): string => label) ?? [];
}

describe('敗因のまとめ', () => {
  /** 回数ではなく減った体力の順に並べないと、一番直すべきことが分からない */
  it('同じ原因をまとめて、減った体力の多い順に並べる', () => {
    const summary: DefeatSummary | null = summarizeDefeat([
      suffered(during('small', 'startup'), 10),
      suffered(during('large', 'recovery'), 30),
      suffered(during('small', 'startup'), 10),
      suffered(during('large', 'recovery'), 30),
      suffered(during('wait', 'wait'), 20),
    ]);
    expect(summary?.causes).toEqual([
      { label: '大攻撃のあとの隙', count: 2, lost: 60 },
      { label: '小攻撃を出している途中', count: 2, lost: 20 },
      { label: '待っている途中', count: 1, lost: 20 },
    ]);
    expect(summary?.advice).toContain('大攻撃は外すと49F動けない');
  });

  /** 直し方が違うものを、同じ原因にまとめてしまわないことを確かめる */
  it.each<[string, SufferedHit]>([
    ['大攻撃を出している途中', suffered(during('large', 'startup'), 10)],
    ['大攻撃を出している途中', suffered(during('large', 'active'), 10)],
    ['その場回避が無敵になる前', suffered(during('spotDodge', 'startup'), 10)],
    ['前転のあとの隙', suffered(during('rollForward', 'recovery'), 10)],
    ['前進の途中', suffered(during('forward', 'move'), 10)],
    ['歩き終わりや待ち終わりの隙', suffered(during('back', 'recovery'), 10)],
    ['背後に回られて、振り向く前', suffered(null, 10, { isTurning: true })],
    ['のけぞっている間', suffered(null, 10)],
    ['相打ち', { ...suffered(during('small', 'active'), 10), isTrade: true }],
  ])('%s', (label: string, hit: SufferedHit) => {
    const summary: DefeatSummary | null = summarizeDefeat([hit]);
    expect(labelsOf(summary)).toEqual([label]);
    expect(summary?.advice).not.toBe('');
  });

  /** 原因が並びすぎると、どれを直せばよいのか分からなくなる */
  it('4つ目からの原因は、ひとつにまとめる', () => {
    const summary: DefeatSummary | null = summarizeDefeat([
      suffered(during('large', 'recovery'), 40),
      suffered(during('small', 'recovery'), 30),
      suffered(during('wait', 'wait'), 20),
      suffered(during('forward', 'move'), 6),
      suffered(during('back', 'move'), 4),
    ]);
    expect(summary?.causes.at(-1)).toEqual({ label: 'ほか', count: 2, lost: 10 });
    expect(summary?.causes).toHaveLength(4);
  });

  /** 斬られていないのに、原因を作り出さないことを確かめる */
  it('一度も斬られていなければ、まとめない', () => {
    expect(summarizeDefeat([])).toBeNull();
  });
});
