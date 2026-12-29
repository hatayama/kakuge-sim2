import { describe, expect, it } from 'vitest';
import { Battle } from '../battle/index.ts';
import type { BattleEvent, Choice, FighterId, MovementChoice, TechniqueKind } from '../battle/index.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { HitExplanation } from './hit-explanation.ts';

type Step = TechniqueKind | MovementChoice;
type Plan = readonly Step[];

function wait(frames: number): MovementChoice {
  return { action: 'wait', frames };
}

function choiceOf(step: Step | undefined): Choice {
  if (step === undefined) {
    return wait(60);
  }
  return typeof step === 'string' ? { action: step } : step;
}

/** p1が斬られるまで進め、そのときの説明を返す */
function explainFirstSuffering(distance: number, p1: Plan, p2: Plan): HitExplanation | null {
  const battle: Battle = new Battle({ positions: { p1: -distance / 2, p2: distance / 2 } });
  const plans: Record<FighterId, Step[]> = { p1: [...p1], p2: [...p2] };
  for (let frame: number = 1; frame <= 120; frame++) {
    const choices: Partial<Record<FighterId, Choice>> = {};
    for (const id of battle.awaiting()) {
      choices[id] = choiceOf(plans[id].shift());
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
      '背後に回ったが、振り向いた相手の小攻撃に負けた', 90, ['rollForward', 'large'], ['small', wait(7), 'small'],
      '18Fで当たる大攻撃より、10F遅れて出た相手の小攻撃（5F）が3F先に届いた',
    ],
    [
      '相手が先に振っていた', 200, [wait(7), 'large'], ['large'],
      '18Fで当たる大攻撃より、10F早く出た相手の大攻撃（18F）が10F先に届いた',
    ],
    ['空振りの隙を斬られた', 200, ['large'], [{ action: 'back', frames: 7 }, wait(10), { action: 'forward', frames: 2 }, 'large'], '大攻撃のあとの隙は49F。動けるまであと24Fのところに、相手の大攻撃が届いた'],
    ['前転の隙を斬られた', 90, ['rollForward'], [wait(20), 'small'], '前転のあとの隙は16F。動けるまであと2Fのところに、相手の小攻撃が届いた'],
    ['振り向く前に斬られた', 90, [wait(7), 'small'], ['rollForward', 'small'], '背後に回られると、振り向くのに8Fかかる。その間に、相手の小攻撃が届いた'],
    ['リーチの外から斬られた', 150, ['spotDodge', 'small'], [wait(7), 'large'], '小攻撃は1.0mまで。1.5m先の相手には届かず、2.2m届く大攻撃をもらった'],
    ['待っていて斬られた', 90, [wait(20)], ['small'], '「待つ」の間は無防備。同時に出た相手の小攻撃（5F）が届いた'],
    [
      '回避の出始めを斬られた', 90, ['spotDodge', 'spotDodge', 'spotDodge'], [wait(37), 'small'],
      'その場回避が無敵になるのは2F目から。その前に、4F早く出た相手の小攻撃（5F）が届いた',
    ],
    ['歩いたあとの隙を斬られた', 90, [wait(3), 'spotDodge'], ['small'], '待つのあとの隙は3F。動けるまであと1Fのところに、相手の小攻撃が届いた'],
    ['相打ち', 90, ['small'], ['small'], 'お互いの攻撃が、同じフレームに届いた'],
  ])('%s', (_name: string, distance: number, p1: Plan, p2: Plan, reason: string) => {
    expect(explainFirstSuffering(distance, p1, p2)?.reason).toBe(reason);
  });

  /** 自分が斬ったときまで止めると、攻めの流れが切れるので、説明を出さないことを確かめる */
  it('自分だけが当てたときは、説明しない', () => {
    expect(explainFirstSuffering(90, ['small', 'spotDodge'], [wait(60)])).toBeNull();
  });

  /** 斬られなければ技がどう続いていたかを、タイムラインで見比べられることを確かめる */
  it('見比べる技は、打ち切られる前の長さで伝える', () => {
    expect(explainFirstSuffering(90, ['large'], ['small'])?.focus).toMatchObject({
      self: { action: 'large', startFrame: 0, endFrame: 70 },
      opponent: { action: 'small', startFrame: 0, endFrame: 30 },
    });
  });
});
