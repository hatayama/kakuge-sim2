import { describe, expect, it } from 'vitest';
import { Battle } from '../battle/index.ts';
import type { ActionKind, BattleEvent, FighterId } from '../battle/index.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { HitExplanation } from './hit-explanation.ts';

type Plan = readonly ActionKind[];

/** p1が斬られるまで進め、そのときの説明を返す */
function explainFirstSuffering(distance: number, p1: Plan, p2: Plan): HitExplanation | null {
  const battle: Battle = new Battle({ positions: { p1: -distance / 2, p2: distance / 2 } });
  const plans: Record<FighterId, ActionKind[]> = { p1: [...p1], p2: [...p2] };
  for (let frame: number = 1; frame <= 120; frame++) {
    const choices: Partial<Record<FighterId, ActionKind>> = {};
    for (const id of battle.awaiting()) {
      choices[id] = plans[id].shift() ?? 'wait';
    }
    battle.submit(choices);
    const events: readonly BattleEvent[] = battle.step();
    const explanation: HitExplanation | null = explainSufferedHit(events, battle.observe('p1'), 'p1');
    if (explanation !== null) {
      return explanation;
    }
  }
  return null;
}

describe('斬られた理由', () => {
  /** 技の速さだけでなく、出した時刻の差まで含めて、なぜ負けたのかが伝わることを確かめる */
  it.each<[string, number, Plan, Plan, string]>([
    [
      '同時に出して速さで負けた', 90, ['large'], ['small'],
      '18Fで当たる大攻撃より、同時に出た相手の小攻撃（5F）が13F先に届いた',
    ],
    [
      '背後に回ったが、振り向いた相手の小攻撃に負けた', 90, ['rollForward', 'large'], ['small', 'wait', 'small'],
      '18Fで当たる大攻撃より、10F遅れて出た相手の小攻撃（5F）が3F先に届いた',
    ],
    [
      '相手が先に振っていた', 200, ['wait', 'large'], ['large'],
      '18Fで当たる大攻撃より、10F早く出た相手の大攻撃（18F）が10F先に届いた',
    ],
    ['空振りの隙を斬られた', 200, ['large'], ['back', 'wait', 'forward', 'large'], '大攻撃のあとの隙は49F。動けるまであと22Fのところに、相手の大攻撃が届いた'],
    ['前転の隙を斬られた', 90, ['rollForward'], ['wait', 'wait', 'small'], '前転のあとの隙は16F。動けるまであと5Fのところに、相手の小攻撃が届いた'],
    ['振り向く前に斬られた', 90, ['wait', 'small'], ['rollForward', 'small'], '背後に回られると、振り向くのに8Fかかる。その間に、相手の小攻撃が届いた'],
    ['リーチの外から斬られた', 150, ['spotDodge', 'small'], ['wait', 'large'], '小攻撃は1.0mまで。1.5m先の相手には届かず、2.2m届く大攻撃をもらった'],
    ['待っていて斬られた', 90, ['wait'], ['small'], '「待つ」の間は無防備。同時に出た相手の小攻撃（5F）が届いた'],
    [
      '回避の出始めを斬られた', 90, ['spotDodge', 'spotDodge', 'spotDodge'], ['wait', 'wait', 'wait', 'wait', 'small'],
      'その場回避が無敵になるのは2F目から。その前に、4F早く出た相手の小攻撃（5F）が届いた',
    ],
    ['相打ち', 90, ['small'], ['small'], 'お互いの攻撃が、同じフレームに届いた'],
  ])('%s', (_name: string, distance: number, p1: Plan, p2: Plan, reason: string) => {
    expect(explainFirstSuffering(distance, p1, p2)?.reason).toBe(reason);
  });

  /** 自分が斬ったときまで止めると、攻めの流れが切れるので、説明を出さないことを確かめる */
  it('自分だけが当てたときは、説明しない', () => {
    expect(explainFirstSuffering(90, ['small', 'spotDodge'], ['wait'])).toBeNull();
  });

  /** 斬られなければ技がどう続いていたかを、タイムラインで見比べられることを確かめる */
  it('見比べる技は、打ち切られる前の長さで伝える', () => {
    expect(explainFirstSuffering(90, ['large'], ['small'])?.focus).toMatchObject({
      self: { action: 'large', startFrame: 0, endFrame: 70 },
      opponent: { action: 'small', startFrame: 0, endFrame: 30 },
    });
  });
});
