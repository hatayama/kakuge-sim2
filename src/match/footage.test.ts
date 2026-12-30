import { describe, expect, it } from 'vitest';
import type { ActionKind, BattleEvent, BattleObservation, TimelineSegment } from '../battle/index.ts';
import { Match } from './index.ts';
import type { Footage } from './index.ts';

/** CPUが必ず「待つ」を選ぶ乱数 */
const ALWAYS_WAIT: () => number = () => 0;

/** CPUが2回歩いて近づき、28F目に前転を始める乱数。正体が見えるのは48F目 */
const ROLL_AT_28: () => number = () => 0.5;

const ACTIONS: readonly ActionKind[] = ['small', 'large', 'spotDodge', 'rollForward', 'rollBack', 'forward', 'forward', 'back', 'wait'];

/** 0以上1未満を返す、再現できる乱数 */
function randomFrom(seed: number): () => number {
  let state: number = seed;
  return (): number => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function matchWith(random: () => number, ...actions: readonly ActionKind[]): Match {
  const match: Match = new Match(random);
  for (const action of actions) {
    match.add(action);
  }
  return match;
}

function play(match: Match): Footage {
  const footage: Footage | null = match.run();
  if (footage === null) {
    throw new Error('nothing was planned');
  }
  return footage;
}

function scenesOf(footage: Footage): readonly BattleObservation[] {
  return Array.from({ length: footage.to - footage.from + 1 }, (_: unknown, at: number): BattleObservation => footage.sceneAt(footage.from + at));
}

/** 無作為な予定で1試合を最後まで進め、実行するたびの記録と、実行する前の戦況を渡す */
function playRandomly(seed: number, inspect: (footage: Footage, before: BattleObservation, after: BattleObservation) => void): void {
  const random: () => number = randomFrom(seed * 7919 + 3);
  const match: Match = new Match(randomFrom(seed + 1));
  while (!match.isFinished) {
    match.clear();
    match.add(ACTIONS[Math.floor(random() * ACTIONS.length)] as ActionKind);
    const before: BattleObservation = match.observe();
    inspect(play(match), before, match.observe());
  }
}

function currentOf(timeline: readonly TimelineSegment[]): TimelineSegment | undefined {
  return timeline.at(-1);
}

describe('動いている間の見え方', () => {
  /** 斬られるときに振りかぶりが見えないと、なぜ斬られたのか分からない */
  it('斬られた攻撃は、必ず振り始めから見える', () => {
    let struckCount: number = 0;
    for (let seed: number = 1; seed <= 60; seed++) {
      playRandomly(seed, (footage: Footage): void => {
        for (let frame: number = footage.startedAt + 1; frame <= footage.to; frame++) {
          const struck: BattleEvent | undefined = footage.newsAt(frame).events.find(
            ({ type, attacker }: BattleEvent): boolean => type === 'hit' && attacker === 'p2',
          );
          const swing: TimelineSegment | undefined = footage
            .sceneAt(frame)
            .opponent.timeline.findLast(({ kind }: TimelineSegment): boolean => kind === 'action');
          if (struck === undefined || swing === undefined) {
            continue;
          }
          struckCount++;
          expect(footage.from).toBeLessThanOrEqual(swing.startFrame);
          for (let past: number = swing.startFrame + 1; past < frame; past++) {
            expect(currentOf(footage.sceneAt(past).opponent.timeline)).toMatchObject({ kind: 'action', action: struck.move });
          }
        }
      });
    }
    expect(struckCount).toBeGreaterThan(100);
  });

  /** 途中を飛ばすと、相手が瞬間移動したように見える */
  it('実行をまたいでも、相手の動きは飛ばない', () => {
    for (let seed: number = 1; seed <= 60; seed++) {
      playRandomly(seed, (footage: Footage, before: BattleObservation, after: BattleObservation): void => {
        const positions: readonly number[] = [before, ...scenesOf(footage), after].map(({ opponent }: BattleObservation): number => opponent.position);
        const jumps: readonly number[] = positions.slice(1).map((position: number, at: number): number => Math.abs(position - (positions[at] ?? 0)));
        // 前転の1Fぶんは20cmまで。それより大きいのは、重なった体が離れるときの50cmまでだけ
        expect(Math.max(...jumps)).toBeLessThanOrEqual(50.001);
      });
    }
  });

  /** 流し終えた瞬間に、次を選ぶ画面と食い違って見えないことを確かめる */
  it('最後の場面は、次に選ぶときの戦況と同じになる', () => {
    playRandomly(5, (footage: Footage, _before: BattleObservation, after: BattleObservation): void => {
      expect(footage.sceneAt(footage.to)).toEqual(after);
    });
  });

  /** 次に選ぶときに隠れているはずの動きを先に見せると、読み合いにならない */
  it('次に選ぶときに分からない動きは、流している間も「？」のまま見せる', () => {
    // 28Fに前転を始めた相手を、30Fの時点ではまだ見分けられない
    const footage: Footage = play(matchWith(ROLL_AT_28, 'small'));
    expect(footage.to).toBe(30);
    expect(currentOf(footage.sceneAt(8).opponent.timeline)).toMatchObject({ kind: 'action', action: 'forward' });
    expect(currentOf(footage.sceneAt(20).opponent.timeline)?.kind).toBe('hidden');
    expect(currentOf(footage.sceneAt(29).opponent.timeline)?.kind).toBe('hidden');
    expect(footage.sceneAt(29).opponent.position).toBe(footage.sceneAt(20).opponent.position);
  });

  /** 隠れている部分だけが違う2つの試合が、画面の上ではまったく同じに見えることを確かめる */
  it('隠れている動きの違いは、どの場面からも、知らせからも分からない', () => {
    let comparedCount: number = 0;
    for (let seed: number = 1; seed <= 400; seed++) {
      for (const later of [0.05, 0.35, 0.65, 0.95]) {
        const branchAt: number = 1 + (seed % 5);
        const original: () => number = randomFrom(seed);
        const shared: () => number = randomFrom(seed);
        let calls: number = 0;
        const branched = (): number => (calls++ < branchAt ? shared() : later);
        const first: ActionKind = ACTIONS[seed % ACTIONS.length] as ActionKind;
        const one: Match = matchWith(original, first);
        const other: Match = matchWith(branched, first);
        const [oneFootage, otherFootage]: readonly [Footage, Footage] = [play(one), play(other)];
        if (JSON.stringify(one.observe()) !== JSON.stringify(other.observe())) {
          continue;
        }
        comparedCount++;
        expect(scenesOf(oneFootage)).toEqual(scenesOf(otherFootage));
        for (let frame: number = oneFootage.from; frame <= oneFootage.to; frame++) {
          expect(oneFootage.newsAt(frame)).toEqual(otherFootage.newsAt(frame));
        }
      }
    }
    expect(comparedCount).toBeGreaterThan(200);
  });
});

describe('流し始める所', () => {
  /** 「？」の中身を飛ばさずに見せるため、分からなくなった時刻まで戻ることを確かめる */
  it('隠れている間に相手が動いていたら、隠れ始めた所から流す', () => {
    const match: Match = matchWith(ROLL_AT_28, 'small');
    play(match);
    match.add('large');
    const hiddenFrom: number = currentOf(match.observe().opponent.timeline)?.startFrame ?? 0;
    const footage: Footage = play(match);
    expect(footage.startedAt).toBe(30);
    expect(footage.from).toBe(hiddenFrom);
    expect(hiddenFrom).toBeLessThan(30);
    expect(currentOf(footage.sceneAt(29).opponent.timeline)).toMatchObject({ action: 'rollForward', startFrame: 28 });
    expect(currentOf(footage.sceneAt(29).self.timeline)).toMatchObject({ action: 'small', startFrame: 0 });
  });

  /** 何も変わらない場面を見返しても、待たされるだけになる */
  it('相手がただ待っていたなら、戻らずに続きから流す', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'small');
    play(match);
    match.add('small');
    expect(play(match).from).toBe(30);
  });

  /**
   * 隠れている間にかわした攻撃は、かわしたと伝えるだけで正体が分かってしまうので、見えてから伝える。
   * 戻って流したときに、同じことを二度伝えないことも合わせて確かめる。
   */
  it('出来事は、相手が見えている場面でだけ、1試合に1回ずつ知らせる', () => {
    let postponedCount: number = 0;
    for (let seed: number = 1; seed <= 150; seed++) {
      const toldFrames: number[] = [];
      playRandomly(seed, (footage: Footage): void => {
        for (let frame: number = footage.from; frame <= footage.to; frame++) {
          if (footage.newsAt(frame).events.length === 0) {
            continue;
          }
          expect(currentOf(footage.sceneAt(frame).opponent.timeline)?.kind).not.toBe('hidden');
          toldFrames.push(frame);
          postponedCount += frame <= footage.startedAt ? 1 : 0;
        }
      });
      expect(new Set(toldFrames).size).toBe(toldFrames.length);
    }
    expect(postponedCount).toBeGreaterThan(5);
  });
});

describe('体力', () => {
  /** 当たる前から体力が減っていると、何で減ったのか分からない */
  it('当たったフレームになるまで、体力は減らない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    const footage: Footage = play(match);
    expect(footage.newsAt(65).events).toMatchObject([{ type: 'hit', attacker: 'p1', move: 'small', interrupted: { action: 'wait' } }]);
    expect(footage.sceneAt(64).opponent.hp).toBe(100);
    expect(footage.sceneAt(65).opponent.hp).toBe(90);
  });

  /** 打ち切られることが、打ち切られる前から伝わらないことを確かめる */
  it('斬られるまでは、技が最後まで続くものとして見せる', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    const footage: Footage = play(match);
    expect(currentOf(footage.sceneAt(64).opponent.timeline)).toMatchObject({ action: 'wait', isInterrupted: false });
    expect(currentOf(footage.sceneAt(65).opponent.timeline)?.kind).toBe('stun');
  });
});

describe('空振り', () => {
  /** 届かなかったことを、刀を振り終えたその場で伝えられることを確かめる */
  it('判定が消えたフレームで、相手がどれだけ離れていたかを伝える', () => {
    const footage: Footage = play(matchWith(ALWAYS_WAIT, 'small'));
    expect(footage.newsAt(6).whiff).toBeNull();
    expect(footage.newsAt(7).whiff).toEqual({ move: 'small', distance: 320, isBehind: false, opponentAction: 'wait' });
  });

  /** すれ違われて空振りしたのを、間合いの読み違いと取り違えないことを確かめる */
  it('背後に回られた空振りは、背後にいたことを伝える', () => {
    const match: Match = matchWith(ROLL_AT_28, 'wait', 'large');
    match.resize(0, 25);
    const footage: Footage = play(match);
    expect(footage.newsAt(28 + 21).whiff).toMatchObject({ move: 'large', isBehind: true, opponentAction: 'rollForward' });
  });

  /** 当たった攻撃まで空振りと言わないことを確かめる */
  it('当たった攻撃は、空振りと伝えない', () => {
    const match: Match = matchWith(ALWAYS_WAIT, 'forward', 'small');
    match.resize(0, 57);
    const footage: Footage = play(match);
    expect(footage.newsAt(67).whiff).toBeNull();
  });
});
