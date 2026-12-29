import { describe, expect, it } from 'vitest';
import { Battle, TURN_FRAMES } from '../battle/index.ts';
import type { BattleObservation, Choice } from '../battle/index.ts';
import { layoutPlan, turnsBetween } from './plan-layout.ts';
import type { PlannedBar } from './plan-layout.ts';

describe('予定の帯', () => {
  /** 続けている途中の待ちを縮めた結果と、背後に回られた振り向きが、帯の並びに出ることを確かめる */
  it('途中の待ちは変えたあとの長さで並び、振り向きの分だけ次が遅れる', () => {
    const battle: Battle = new Battle({ positions: { p1: -45, p2: 45 } });
    battle.submit({ p1: { action: 'wait', frames: 60 }, p2: { action: 'rollForward' } });
    for (let frame: number = 1; frame <= 20; frame++) {
      battle.step();
    }
    const observation: BattleObservation = battle.observe('p1');
    const attack: Choice = { action: 'small' };
    const bars: readonly PlannedBar[] = layoutPlan(observation, {
      items: [{ choice: { action: 'wait', frames: 20 }, elapsed: 20 }, { choice: attack, elapsed: null }],
      steps: battle.forecast('p1', [attack], 20),
      selected: 0,
    });
    expect(bars).toMatchObject([
      { index: 0, isStretchable: true, segment: { action: 'wait', startFrame: 0, endFrame: 23 } },
      { index: 1, isStretchable: false, segment: { action: 'small', startFrame: 23 + TURN_FRAMES }, attack: { isSure: true } },
    ]);
    expect(turnsBetween(bars)).toMatchObject([{ kind: 'turn', startFrame: 23, endFrame: 23 + TURN_FRAMES }]);
  });
});
