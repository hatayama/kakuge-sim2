import { describe, expect, it } from 'vitest';
import { TURN_FRAMES } from '../battle/index.ts';
import type { ActionKind, BattleEvent, BattleObservation, TimelineSegment } from '../battle/index.ts';
import { Match, sceneOf } from './index.ts';
import type { MatchUpdate, PlanItem, Reveal, Whiff } from './index.ts';

/** CPUが必ず「待つ」を選ぶ乱数 */
const ALWAYS_WAIT: () => number = () => 0;

/** CPUが2回歩いて近づき、28F目に前転を始める乱数。正体が見えるのは48F目 */
const ROLL_AT_28: () => number = () => 0.5;

/** CPUが歩いて近づき続ける乱数 */
const WALK_IN: () => number = () => 0.99;

function matchWith(random: () => number, ...actions: readonly ActionKind[]): Match {
  const match: Match = new Match(random);
  for (const action of actions) {
    match.add(action);
  }
  return match;
}

function startedWith(random: () => number, ...actions: readonly ActionKind[]): Match {
  const match: Match = matchWith(random, ...actions);
  match.run();
  return match;
}

function framesOf(match: Match): readonly (number | null)[] {
  return match.plan.map(({ choice }: PlanItem): number | null => ('frames' in choice ? choice.frames : null));
}

function actionsOf(match: Match): readonly ActionKind[] {
  return match.plan.map(({ choice }: PlanItem): ActionKind => choice.action);
}

function advanceTimes(match: Match, frames: number, times: number): void {
  for (let count: number = 0; count < times; count++) {
    match.advance(frames);
  }
}

/** 自分の番が来るまで進め、途中の知らせをすべて集める */
function playOn(match: Match): readonly MatchUpdate[] {
  const updates: MatchUpdate[] = [];
  while (!match.isPlayerTurn && !match.isFinished) {
    updates.push(match.advance(1));
  }
  return updates;
}

function eventsOf(updates: readonly MatchUpdate[]): readonly BattleEvent[] {
  return updates.flatMap(({ events }: MatchUpdate): readonly BattleEvent[] => events);
}

function revealsOf(updates: readonly MatchUpdate[]): readonly Reveal[] {
  return updates.flatMap(({ reveal }: MatchUpdate): readonly Reveal[] => (reveal === null ? [] : [reveal]));
}

function whiffsOf(updates: readonly MatchUpdate[]): readonly Whiff[] {
  return updates.flatMap(({ whiff }: MatchUpdate): readonly Whiff[] => (whiff === null ? [] : [whiff]));
}

describe('予定を組む', () => {
  /** 置いた順に実行され、尽きたところで止まることを確かめる */
  it('並べた予定を順に実行し、尽きたら自分の番に戻る', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'spotDodge', 'back', 'spotDodge');
    match.run();
    playOn(match);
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

  /** 実行中に予定を書き換えると、見えていない相手への後出しになってしまう */
  it('実行している間は、予定を変えられない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'wait');
    match.run();
    match.advance(5);
    match.add('small');
    match.remove(0);
    match.resize(0, 60);
    playOn(match);
    expect(match.observe().frame).toBe(13);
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

describe('途中で止まる', () => {
  /** 反応できる20F後に止まり、そこから切り上げて予定を組み直せることを確かめる */
  it('待っている途中で相手の技が見えると止まり、切り上げられる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait', 'large');
    match.resize(0, 60);
    match.run();
    playOn(match);
    expect(match.isPlayerTurn).toBe(true);
    expect(match.pauseReason).toBe('sighted');
    expect(match.observe().frame).toBe(48);
    expect(match.plan).toMatchObject([{ choice: { action: 'wait', frames: 60 }, elapsed: 48 }, { choice: { action: 'large' } }]);

    match.remove(0);
    expect(framesOf(match)).toEqual([48, null]);
    match.run();
    match.advance(3);
    match.advance(1);
    expect(match.observe().self.timeline[0]).toMatchObject({ kind: 'action', action: 'wait', endFrame: 51 });
  });

  /** 切り上げるつもりを取り消したり、過ぎた時間を戻そうとしたりしても、矛盾しないことを確かめる */
  it('途中の待ちは、過ぎた長さより短くならず、実行するまで取り消せる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait');
    match.resize(0, 60);
    match.run();
    playOn(match);
    match.resize(0, 5);
    expect(framesOf(match)).toEqual([48]);
    match.resize(0, 52);
    expect(framesOf(match)).toEqual([52]);
    match.swap(0, 1);
    match.run();
    playOn(match);
    expect(match.observe().self.timeline[0]).toMatchObject({ kind: 'action', action: 'wait', endFrame: 55 });
  });

  /** 技の途中では何も変えられないので、硬直が解けるまで止まらないことを確かめる */
  it('技を出している途中で相手の技が見えたら、硬直が解けてから止まる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'small', 'small', 'small');
    match.run();
    playOn(match);
    // 2回目の小攻撃が60Fに終わり、背後に回られているので振り向いてから止まる
    expect(match.observe().frame).toBe(60 + TURN_FRAMES);
    expect(match.pauseReason).toBe('sighted');
    expect(actionsOf(match)).toEqual(['small']);
  });

  /** 吹き飛んで間合いが変わったのに、古い予定を続けてしまわないことを確かめる */
  it('攻撃が当たると、残りの予定を実行せずに止まる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small', 'small');
    match.resize(0, 60);
    match.run();
    expect(eventsOf(playOn(match))).toMatchObject([{ type: 'hit', attacker: 'p1' }]);
    expect(match.isPlayerTurn).toBe(true);
    expect(match.pauseReason).toBe('landed');
    expect(actionsOf(match)).toEqual(['small']);
  });
});

describe('試合の進行', () => {
  /** スロー再生で1回の更新が1フレームに満たなくても、CPUだけの番で止まらないことを確かめる */
  it('1フレーム未満ずつ進めても、CPUの番をまたいで自分の番まで進む', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'small');
    match.run();
    advanceTimes(match, 0.4, 80);
    expect(match.observe().frame).toBe(30);
    expect(match.isPlayerTurn).toBe(true);
  });

  /** 自分の番の間は、いくら時間が経っても進まず、溜まった時間で早送りにもならないことを確かめる */
  it('自分の番で待たせた時間は、次の行動に持ち越されない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'wait');
    advanceTimes(match, 5, 10);
    match.run();
    match.advance(1);
    expect(match.observe().frame).toBe(1);
  });

  /** 予定が空のまま進めようとして、壊れないことを確かめる */
  it('予定がなければ、実行しても進まない', () => {
    const match: Match = new Match(ALWAYS_WAIT);
    match.run();
    match.advance(10);
    expect(match.observe().frame).toBe(0);
  });

  /** 命中の瞬間で画面を止められるように、出来事の起きたフレームで止まることを確かめる */
  it('攻撃が当たったフレームで進行が止まる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    match.run();
    expect(match.advance(300).events).toMatchObject([{ type: 'hit', attacker: 'p1', move: 'small', interrupted: { action: 'wait' } }]);
    expect(match.observe().frame).toBe(65);
  });

  /** 予定をいくつ並べても、CPUの選び方が変わらないことを確かめる（予定を読まれていない） */
  it('CPUの動きは、プレイヤーが置いた予定に左右されない', () => {
    const cpuTimelineWith = (...later: readonly ActionKind[]): readonly TimelineSegment[] => {
      let seed: number = 5;
      const random = (): number => (seed = (seed * 48271) % 2147483647) / 2147483647;
      const match: Match = matchWith(random, 'spotDodge', ...later);
      match.run();
      match.advance(22);
      return match.observe().opponent.timeline;
    };
    expect(cpuTimelineWith('large', 'large')).toEqual(cpuTimelineWith('wait'));
  });
});

describe('見えていなかった動き', () => {
  /**
   * 隠れていた分を飛ばすと、相手が瞬間移動したように見える。
   * 自分が技の途中でもその場で知らせ、20Fぶんを1フレームずつたどれることを確かめる。
   */
  it('自分の技の途中でも、相手の技が見えたフレームで止まり、隠れていた20Fをたどれる', () => {
    const match: Match = matchWith(ROLL_AT_28, 'large');
    match.run();
    match.advance(47);
    const { reveal }: MatchUpdate = match.advance(300);
    expect(match.observe().frame).toBe(48);
    expect(match.isPlayerTurn).toBe(false);
    if (reveal === null) {
      throw new Error('nothing was revealed');
    }
    expect([reveal.from, reveal.to]).toEqual([28, 48]);

    const positions: readonly number[] = Array.from(
      { length: 21 },
      (_: unknown, passed: number): number => sceneOf(reveal, 28 + passed).opponent.position,
    );
    const steps: readonly number[] = positions.slice(1).map((position: number, at: number): number =>
      Math.abs(position - (positions[at] ?? 0)),
    );
    expect(positions[0]).toBeCloseTo(reveal.before.opponent.position);
    expect(positions.at(-1)).toBeCloseTo(match.observe().opponent.position);
    expect(Math.max(...steps)).toBeLessThan(20);
  });

  /** たどっている間に自分や体力まで動くと、時間が止まっているように見えない */
  it('たどっている間は、相手の動きのほかは、見える直前のまま変わらない', () => {
    const [reveal]: readonly Reveal[] = revealsOf(playOn(startedWith(ROLL_AT_28, 'large')));
    if (reveal === undefined) {
      throw new Error('nothing was revealed');
    }
    const scene: BattleObservation = sceneOf(reveal, 38);
    expect(scene.self).toEqual(reveal.before.self);
    expect(scene.frame).toBe(reveal.before.frame);
    expect(scene.opponent.hp).toBe(reveal.before.opponent.hp);
    expect(scene.opponent.timeline.at(-1)).toMatchObject({ kind: 'action', action: 'rollForward', startFrame: 28 });
  });

  /** 見えないうちに斬り合いになったら、そこまでの動きだけをたどれることを確かめる */
  it('隠れている間に攻撃が当たると、当たるまでの動きをたどれる', () => {
    const match: Match = matchWith(WALK_IN, 'wait', 'large');
    match.resize(0, 35);
    match.run();
    const struck: MatchUpdate | undefined = playOn(match).find(({ events }: MatchUpdate): boolean => events.length > 0);
    // 歩いている途中は20F前まで見えていて、56Fに大攻撃が当たる
    expect(struck?.reveal).toMatchObject({ from: 35, to: 56 });
  });

  /** 立って待っていただけの相手に当てるたびに止まると、固まったように見える */
  it('隠れている間ただ待っていた相手なら、止まらない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    match.run();
    expect(revealsOf(playOn(match))).toEqual([]);
  });

  /** 歩きの終わりが見えるたびに止まると、試合が進まなくなる */
  it('歩きや待ちが見えただけでは止まらない', () => {
    const match: Match = startedWith(ROLL_AT_28, 'wait', 'wait', 'wait');
    expect(revealsOf(playOn(match))).toEqual([]);
    expect(match.observe().frame).toBe(39);
  });
});

describe('相手が動けるようになる瞬間', () => {
  function freedOf(updates: readonly MatchUpdate[]): readonly TimelineSegment[] {
    return updates.flatMap(({ opponentFreed }: MatchUpdate): readonly TimelineSegment[] => (opponentFreed === null ? [] : [opponentFreed]));
  }

  /** 相手も技ごとに決まったフレームで動けるようになることが、自分の技の途中でも分かるようにする */
  it('自分が技の途中でも、相手の技が終わったフレームちょうどで止まる', () => {
    const match: Match = startedWith(ROLL_AT_28, 'large');
    let update: MatchUpdate = match.advance(300);
    while (update.opponentFreed === null && !match.isPlayerTurn) {
      update = match.advance(300);
    }
    expect(update.opponentFreed).toMatchObject({ kind: 'action', action: 'rollForward', startFrame: 28, endFrame: 28 + 38 });
    expect(match.observe().frame).toBe(28 + 38);
    expect(match.isPlayerTurn).toBe(false);
  });

  /** 当てたあと、どちらが先に動けるのかを見比べられるようにする */
  it('のけぞりが終わったフレームでも止まる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    match.run();
    playOn(match);
    match.add('spotDodge');
    match.run();
    // 小攻撃は60Fに出して90Fに終わり、相手はその2F後まで動けない
    expect(freedOf(playOn(match))).toMatchObject([{ kind: 'stun', endFrame: 92 }]);
  });

  /** 見えていない相手が動けるようになったことまで伝えると、待ちや歩きの長さが読めてしまう */
  it('見えていない相手が動けるようになっても、知らせない', () => {
    expect(freedOf(playOn(startedWith(ALWAYS_WAIT, 'large')))).toEqual([]);
  });
});

describe('空振り', () => {
  /** 当たらなかった理由を、相手の動きが見える時刻まで待ってから伝えることを確かめる */
  it('届かなかった攻撃は、そのときの相手が見えてから、どれだけ離れていたかを伝える', () => {
    const match: Match = startedWith(ALWAYS_WAIT, 'small');
    // 判定が消えるのは7F。相手がそのとき隙の途中だったことは、隙に入った6Fが見える26Fに分かる
    advanceTimes(match, 1, 25);
    expect(match.observe().frame).toBe(25);
    expect(match.advance(1).whiff).toEqual({ move: 'small', distance: 320, isBehind: false, opponentAction: 'wait' });
  });

  /** すれ違われて空振りしたのを、間合いの読み違いと取り違えないことを確かめる */
  it('背後に回られた空振りは、背後にいたことを伝える', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait', 'large');
    match.resize(0, 25);
    match.run();
    expect(whiffsOf(playOn(match))).toMatchObject([{ move: 'large', isBehind: true, opponentAction: 'rollForward' }]);
  });

  /** 当たった攻撃まで空振りと言わないことを確かめる */
  it('当たった攻撃は、空振りと伝えない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    match.run();
    expect(whiffsOf(playOn(match))).toEqual([]);
  });
});
