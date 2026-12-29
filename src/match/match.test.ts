import { describe, expect, it } from 'vitest';
import type { BattleEvent } from '../battle/index.ts';
import { Match } from './index.ts';

/** CPUが必ず「待つ」を選ぶ乱数 */
const ALWAYS_WAIT: () => number = () => 0;

function advanceTimes(match: Match, frames: number, times: number): readonly BattleEvent[] {
  return Array.from({ length: times }, (): readonly BattleEvent[] => match.advance(frames)).flat();
}

describe('試合の進行', () => {
  /** スロー再生で1回の更新が1フレームに満たなくても、CPUだけの番で止まらないことを確かめる */
  it('1フレーム未満ずつ進めても、CPUの番をまたいで自分の番まで進む', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    match.choose('small');
    advanceTimes(match, 0.4, 80);
    expect(match.observe().frame).toBe(30);
    expect(match.isPlayerTurn).toBe(true);
  });

  /** 同じ描画コマの間に連打されても、硬直中の入力として無視されることを確かめる */
  it('自分の番でなければ、選んでも何も起きない', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    match.choose('small');
    match.choose('large');
    match.advance(1);
    expect(match.observe().self.timeline).toMatchObject([{ kind: 'action', action: 'small' }]);
  });

  /** 自分の番の間は、いくら時間が経っても進まず、溜まった時間で早送りにもならないことを確かめる */
  it('自分の番で待たせた時間は、次の行動に持ち越されない', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    advanceTimes(match, 5, 10);
    match.choose('wait');
    match.advance(1);
    expect(match.observe().frame).toBe(1);
  });

  /** 命中の瞬間で画面を止められるように、出来事の起きたフレームで止まることを確かめる */
  it('攻撃が当たったフレームで進行が止まる', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    for (let step: number = 0; step < 6; step++) {
      match.choose('forward');
      match.advance(10);
    }
    match.choose('small');
    expect(match.advance(30)).toMatchObject([{ type: 'hit', attacker: 'p1', move: 'small', interrupted: { action: 'wait' } }]);
    expect(match.observe().frame).toBe(65);
  });
});
