import { describe, expect, it } from 'vitest';
import type { ActionKind } from '../battle/index.ts';
import { Match, PLAYER } from '../match/index.ts';
import { adviseNext, findWinningMatch } from './index.ts';
import type { Advice } from './index.ts';

/** CPUが必ず「待つ」を選ぶ乱数 */
const ALWAYS_WAIT: () => number = () => 0;

/** 値を順に返し、尽きたら最初に戻る乱数 */
function cycling(...values: readonly number[]): () => number {
  let index: number = 0;
  return (): number => values[index++ % values.length] as number;
}

function advisedAfter(...actions: readonly ActionKind[]): Advice {
  const match: Match = new Match(ALWAYS_WAIT);
  for (const action of actions) {
    match.perform(action);
  }
  return adviseNext(match);
}

describe('次の一手のおすすめ', () => {
  /** 開始時の3.2mでは何も届かないので、空振りせずに待つ */
  it('どちらの攻撃も届かなければ、待つ', () => {
    expect(advisedAfter()).toEqual({ action: 'wait', reason: 'outOfReach' });
  });

  /** 自分の大攻撃が届くなら相手のも届くので、すり抜けられる前転を選ぶ */
  it('大攻撃だけが届く距離なら、前転する', () => {
    expect(advisedAfter('forward', 'forward', 'forward', 'forward')).toEqual({ action: 'rollForward', reason: 'largeReaches' });
  });

  /** 近ければ、出の速い小攻撃を選ぶ */
  it('小攻撃が届く距離なら、小攻撃を出す', () => {
    const near: readonly ActionKind[] = Array.from({ length: 6 }, (): ActionKind => 'forward');
    expect(advisedAfter(...near)).toEqual({ action: 'small', reason: 'smallReaches' });
  });

  /** 必ず当たると分かっているときは、距離だけで決める手より優先する */
  it('確定の攻撃があれば、距離より優先する', () => {
    const reasons: Set<string> = new Set();
    for (let seed: number = 1; seed <= 20; seed++) {
      const match: Match = new Match(cycling(seed / 21, (seed * 7 % 21) / 21, (seed * 11 % 21) / 21));
      for (let turn: number = 0; turn < 40 && !match.isFinished; turn++) {
        const { action, reason }: Advice = adviseNext(match);
        const isLargeSure: boolean = match.forecastPerforming('large')?.attack?.isSure ?? false;
        const isSmallSure: boolean = match.forecastPerforming('small')?.attack?.isSure ?? false;
        expect(reason === 'largeSure').toBe(isLargeSure);
        expect(reason === 'smallSure').toBe(!isLargeSure && isSmallSure);
        reasons.add(reason);
        match.perform(action);
      }
    }
    expect(reasons).toContain('largeSure');
    expect(reasons).toContain('smallSure');
  });
});

describe('お手本の試合', () => {
  /** お手本が負けて終わると手本にならないので、最後まで打って確かめる */
  it('おすすめどおりに打つと、必ず勝つ', () => {
    for (let trial: number = 0; trial < 8; trial++) {
      const match: Match = findWinningMatch(cycling((trial + 0.5) / 8, 0.37, 0.81, 0.13, 0.59));
      expect(match.observe().frame).toBe(0);
      let turns: number = 0;
      while (!match.isFinished) {
        match.perform(adviseNext(match).action);
        turns++;
      }
      expect(match.observe().outcome?.winner).toBe(PLAYER);
      expect(turns).toBeLessThanOrEqual(30);
    }
  });
});
