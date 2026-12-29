import { describe, expect, it } from 'vitest';
import { Match } from '../match/index.ts';
import type { MatchUpdate, Whiff } from '../match/index.ts';
import { narrateReveal, narrateWhiff } from './narration.ts';

describe('空振りの理由', () => {
  const near: Whiff = { move: 'small', distance: 120, isBehind: false, opponentAction: 'wait' };

  /** 間合いの読み違いか、逃げられたのか、背後に回られたのかを言い分けられることを確かめる */
  it.each<[string, Whiff]>([
    ['小攻撃は空振り：相手は1.2m先にいた（届くのは1.0m）', near],
    ['小攻撃は空振り：相手は下がって1.2m先にいた（届くのは1.0m）', { ...near, opponentAction: 'back' }],
    ['大攻撃は空振り：相手は後転で離れて2.5m先にいた（届くのは2.2m）', { move: 'large', distance: 250, isBehind: false, opponentAction: 'rollBack' }],
    ['小攻撃は空振り：相手は前転で背後にいた', { ...near, isBehind: true, opponentAction: 'rollForward' }],
    ['小攻撃は空振り：相手は背後にいた', { ...near, isBehind: true }],
  ])('%s', (text: string, whiff: Whiff) => {
    expect(narrateWhiff(whiff)).toBe(text);
  });
});

describe('見えていなかった動きの説明', () => {
  /** 技の名前だけでなく、背後に回られたことまで伝わることを確かめる */
  it('すれ違う前転は、背後に回ったと伝える', () => {
    // CPUが歩いて近づき、28F目に前転を始める乱数
    const match: Match = new Match((): number => 0.5);
    match.add('large');
    match.run();
    let update: MatchUpdate = match.advance(300);
    while (update.reveal === null && !match.isPlayerTurn) {
      update = match.advance(300);
    }
    expect(update.reveal === null ? null : narrateReveal(update.reveal)).toBe('相手は前転で背後に回っていた！');
  });
});
