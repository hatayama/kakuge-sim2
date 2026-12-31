import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, parseSettings } from './settings.ts';

describe('設定の読み込み', () => {
  /** 初めて遊ぶ人には、押したらすぐ動き、おすすめが光る状態で始める */
  it('保存がなければ、初めての人向けの設定にする', () => {
    expect(parseSettings(null)).toEqual({ isFast: false, isPlanned: false, isGuided: true });
  });

  /** 保存した値がそのまま戻る */
  it('保存した設定を読み戻す', () => {
    const saved: string = JSON.stringify({ isFast: true, isPlanned: true, isGuided: false });
    expect(parseSettings(saved)).toEqual({ isFast: true, isPlanned: true, isGuided: false });
  });

  /** 壊れた保存が残っていても、ゲームが始まらなくなってはいけない */
  it.each(['', '{', 'null', '3', '[]', '{"isFast":"yes"}'])('壊れた保存「%s」は、使わない', (text: string) => {
    expect(parseSettings(text)).toEqual(DEFAULT_SETTINGS);
  });
});
