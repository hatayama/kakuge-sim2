import { describe, expect, it } from 'vitest';
import { MOVEMENT_RECOVERY, TURN_FRAMES } from '../battle/index.ts';
import type { ActionKind, TimelineSegment } from '../battle/index.ts';
import { Match } from './index.ts';
import type { Footage, PlanItem } from './index.ts';

/** CPUが必ず「待つ」を選ぶ乱数 */
const ALWAYS_WAIT: () => number = () => 0;

/** CPUが2回歩いて近づき、28F目に前転を始める乱数。正体が見えるのは48F目 */
const ROLL_AT_28: () => number = () => 0.5;

function matchWith(random: () => number, ...actions: readonly ActionKind[]): Match {
  const match: Match = new Match(random);
  for (const action of actions) {
    match.add(action);
  }
  return match;
}

function framesOf(match: Match): readonly (number | null)[] {
  return match.plan.map(({ choice }: PlanItem): number | null => ('frames' in choice ? choice.frames : null));
}

function actionsOf(match: Match): readonly ActionKind[] {
  return match.plan.map(({ choice }: PlanItem): ActionKind => choice.action);
}

/** 予定を実行し、次に選べるようになるまでの記録を返す */
function play(match: Match): Footage {
  const footage: Footage | null = match.run();
  if (footage === null) {
    throw new Error('nothing was planned');
  }
  return footage;
}

describe('予定を組む', () => {
  /** 置いた順に実行され、尽きたところで止まることを確かめる */
  it('並べた予定を順に実行し、尽きたら自分の番に戻る', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'spotDodge', 'back', 'spotDodge');
    play(match);
    expect(match.isPlayerTurn).toBe(true);
    expect(match.pauseReason).toBe('empty');
    expect(match.observe().frame).toBe(22 + 13 + 22);
    expect(match.observe().self.timeline).toMatchObject([{ action: 'spotDodge' }, { action: 'back' }, { action: 'spotDodge' }]);
  });

  /** 実行した順が変わることで、並べ替えを確かめる */
  it('予定を入れ替えたり、外したりできる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'small', 'forward', 'large');
    match.swap(1, -1);
    expect(actionsOf(match)).toEqual(['forward', 'small', 'large']);
    match.swap(0, -1);
    match.swap(2, 1);
    expect(actionsOf(match)).toEqual(['forward', 'small', 'large']);
    match.remove(1);
    expect(actionsOf(match)).toEqual(['forward', 'large']);
    match.clear();
    expect(match.canRun).toBe(false);
  });

  /** 指で大きく引っ張っても、対戦ルールの範囲を外れないことを確かめる */
  it.each<[number, number]>([[25, 25], [0, 1], [-10, 1], [500, 60], [12.4, 12]])(
    '待つ・歩くの長さを%fにすると、%dになる',
    (frames: number, expected: number) => {
      const match: Match = matchWith(ALWAYS_WAIT, 'wait');
      match.resize(0, frames);
      expect(framesOf(match)).toEqual([expected]);
    },
  );

  /** 攻撃や回避の隙を縮められると、大攻撃の重さがなくなってしまう */
  it('長さの決まった技の長さは変えられない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'large');
    match.resize(0, 5);
    expect(match.forecast()).toMatchObject([{ startFrame: 0, endFrame: 70 }]);
  });

  /** ボタンに出す見込みが、置いた歩きを踏まえていることを確かめる */
  it('最後に足した場合の見込みは、それまでの予定を踏まえる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward');
    expect(match.forecastAdding('large')?.attack?.hitFrame).toBeNull();
    expect(match.forecastAdding('rollBack')?.travel).toMatchObject({ from: -120, to: -280 });
    match.resize(0, 25);
    expect(match.forecastAdding('large')?.attack?.hitFrame).toBe(28 + 18);
    expect(match.forecastAdding('wait')?.attack).toBeNull();
  });

  /** 舞台に出す行き先が、どの予定のものか取り違えないことを確かめる */
  it('行き先は、予定と同じ順に並ぶ', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'back', 'small', 'rollBack');
    expect(match.travels()).toMatchObject([{ from: -160, to: -200 }, null, { from: -200, to: -360 }]);
  });
});

describe('すぐに動く', () => {
  /** 並べてあった予定が残っていると、押した行動が後回しになってしまう */
  it('予定を捨てて、その行動だけを実行する', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'back', 'large');
    expect(match.perform('spotDodge')?.to).toBe(22);
    expect(match.observe().self.timeline).toMatchObject([{ action: 'spotDodge' }]);
    expect(match.plan).toEqual([]);
  });

  /** 途中の待ちを切り上げた隙と、背後に回られた分の振り向きのあとに、押した行動が始まる */
  it('途中の待ちを切り上げてから動き、見込みもその時刻になる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait');
    match.resize(0, 60);
    play(match);
    const forecastStart: number | undefined = match.forecastPerforming('small')?.startFrame;
    expect(match.observe().frame).toBe(48);
    expect(forecastStart).toBe(48 + MOVEMENT_RECOVERY + TURN_FRAMES);
    match.perform('small');
    expect(match.observe().self.timeline.at(-1)).toMatchObject({ action: 'small', startFrame: forecastStart });
  });

  /** 見込みを調べただけで、待ちが切り上がったり予定が消えたりしない */
  it('見込みを調べても、予定は変わらない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    expect(match.forecastPerforming('large')?.startFrame).toBe(0);
    expect(actionsOf(match)).toEqual(['forward', 'small']);
  });
});

describe('途中で止まる', () => {
  /** 反応できる20F後に止まり、そこから切り上げて予定を組み直せることを確かめる */
  it('待っている途中で相手の技が見えると止まり、切り上げられる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait', 'large');
    match.resize(0, 60);
    play(match);
    expect(match.isPlayerTurn).toBe(true);
    expect(match.pauseReason).toBe('sighted');
    expect(match.observe().frame).toBe(48);
    expect(match.plan).toMatchObject([{ choice: { action: 'wait', frames: 60 }, elapsed: 48 }, { choice: { action: 'large' } }]);

    match.remove(0);
    expect(framesOf(match)).toEqual([48, null]);
    play(match);
    expect(match.observe().self.timeline[0]).toMatchObject({ kind: 'action', action: 'wait', endFrame: 51 });
  });

  /** 切り上げるつもりを取り消したり、過ぎた時間を戻そうとしたりしても、矛盾しないことを確かめる */
  it('途中の待ちは、過ぎた長さより短くならず、実行するまで取り消せる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait');
    match.resize(0, 60);
    play(match);
    match.resize(0, 5);
    expect(framesOf(match)).toEqual([48]);
    match.resize(0, 52);
    expect(framesOf(match)).toEqual([52]);
    match.swap(0, 1);
    play(match);
    expect(match.observe().self.timeline[0]).toMatchObject({ kind: 'action', action: 'wait', endFrame: 55 });
  });

  /** 技の途中では何も変えられないので、硬直が解けるまで止まらないことを確かめる */
  it('技を出している途中で相手の技が見えたら、硬直が解けてから止まる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'small', 'small', 'small');
    play(match);
    // 2回目の小攻撃が60Fに終わり、背後に回られているので振り向いてから止まる
    expect(match.observe().frame).toBe(60 + TURN_FRAMES);
    expect(match.pauseReason).toBe('sighted');
    expect(actionsOf(match)).toEqual(['small']);
  });

  /** 吹き飛んで間合いが変わったのに、古い予定を続けてしまわないことを確かめる */
  it('攻撃が当たると、残りの予定を実行せずに止まる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small', 'small');
    match.resize(0, 60);
    play(match);
    expect(match.isPlayerTurn).toBe(true);
    expect(match.pauseReason).toBe('landed');
    expect(actionsOf(match)).toEqual(['small']);
  });
});

describe('試合の進行', () => {
  /** 予定が空のまま進めようとして、壊れないことを確かめる */
  it('予定がなければ、実行しても進まない', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    expect(match.run()).toBeNull();
    expect(match.observe().frame).toBe(0);
  });

  /** 予定をいくつ並べても、CPUの選び方が変わらないことを確かめる（予定を読まれていない） */
  it('CPUの動きは、プレイヤーが置いた予定に左右されない', () => {
    const cpuTimelineWith = (...later: readonly ActionKind[]): readonly TimelineSegment[] => {
      let seed: number = 5;
      const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
      const match: Match = matchWith(random, 'spotDodge', ...later);
      const footage: Footage = play(match);
      return footage.sceneAt(22).opponent.timeline.filter(({ startFrame }: TimelineSegment): boolean => startFrame < 22);
    };
    expect(cpuTimelineWith('large')).toEqual(cpuTimelineWith('rollBack'));
  });
});
