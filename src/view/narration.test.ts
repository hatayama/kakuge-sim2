import { describe, expect, it } from 'vitest';
import { Match } from '../match/index.ts';
import type { Footage, Whiff } from '../match/index.ts';
import type { ActionKind, Travel } from '../battle/index.ts';
import { describeTravel, narratePassing, narrateWhiff, summarizeTravel } from './narration.ts';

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

describe('行き先の説明', () => {
  const roll: Travel = { from: -160, to: 240, opponentPosition: 160, isBehind: true, isEstimate: true };
  const walk: Travel = { from: -160, to: -120, opponentPosition: 160, isBehind: false, isEstimate: false };

  /** 言い切れない距離には必ず「約」が付き、途中の歩きは残りだと分かることを確かめる */
  it('距離と、着いたときの相手との位置関係を伝える', () => {
    expect(describeTravel('rollForward', roll, false)).toEqual(['前転 約4.0m', '相手の背後0.8m']);
    expect(describeTravel('rollForward', { ...roll, isEstimate: false }, false)[0]).toBe('前転 4.0m');
    expect(describeTravel('forward', walk, true)).toEqual(['前進 あと0.4m', '相手まで2.8m']);
  });

  /** 長さの選べる歩きは、何フレームでの距離なのかも分かることを確かめる */
  it('ボタンには、短くまとめる', () => {
    expect(summarizeTravel({ action: 'rollForward' }, roll)).toBe('約4.0m背後へ');
    expect(summarizeTravel({ action: 'forward', frames: 10 }, walk)).toBe('10Fで0.4m');
  });

  /** 壁や相手の体に当たっているときに「0.0m」と出しても、なぜ動かないのか分からない */
  it('壁や相手で進めないときは、動けないと伝える', () => {
    const blocked: Travel = { ...walk, to: walk.from + 2 };
    expect(describeTravel('forward', blocked, true)[0]).toBe('前進 動けない');
    expect(summarizeTravel({ action: 'back', frames: 10 }, blocked)).toBe('動けない');
  });
});

describe('すれ違いの説明', () => {
  /** どちらが回り込んだのかを取り違えると、次に何をすべきかも逆になる */
  it.each<[string, ActionKind, string]>([
    ['相手の前転', 'wait', '相手が前転で背後に回った！'],
    ['自分の前転', 'rollForward', '前転で相手の背後に回った！'],
  ])('%sですれ違ったフレームで、1回だけ伝える', (_name: string, action: ActionKind, text: string) => {
    // 0.5はCPUが28F目に前転を始め、0はCPUが待ち続ける乱数
    const match: Match = new Match((): number => (action === 'wait' ? 0.5 : 0));
    match.add(action);
    match.resize(0, 60);
    const footage: Footage | null = match.run();
    if (footage === null) {
      throw new Error('nothing was planned');
    }
    const messages: string[] = [];
    for (let frame: number = footage.from + 1; frame <= footage.to; frame++) {
      const message: string | null = narratePassing(footage.sceneAt(frame - 1), footage.sceneAt(frame));
      messages.push(...(message === null ? [] : [message]));
    }
    expect(messages).toEqual([text]);
  });
});
