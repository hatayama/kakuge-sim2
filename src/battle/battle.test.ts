import { describe, expect, it } from 'vitest';
import { Battle, TURN_FRAMES } from './index.ts';
import type { ActionKind, BattleEvent, BattleObservation, FighterId, FramePhase, TimelineSegment } from './index.ts';

interface LandedHit {
  readonly attacker: FighterId;
  readonly move: ActionKind;
  readonly frame: number;
}

type Plan = readonly ActionKind[];

const FRAME_LIMIT: number = 120;

function battleAt(distance: number): Battle {
  return new Battle({ positions: { p1: -distance / 2, p2: distance / 2 } });
}

/** 動ける側へ計画どおりの行動を渡す。計画を使い切ったら待つ */
function submitFromPlans(battle: Battle, plans: Record<FighterId, ActionKind[]>): void {
  const choices: Partial<Record<FighterId, ActionKind>> = {};
  for (const id of battle.awaiting()) {
    choices[id] = plans[id].shift() ?? 'wait';
  }
  battle.submit(choices);
}

/** 指定フレームまで進め、当たった攻撃を順に返す */
function playUntil(battle: Battle, p1: Plan, p2: Plan, lastFrame: number): LandedHit[] {
  const plans: Record<FighterId, ActionKind[]> = { p1: [...p1], p2: [...p2] };
  const hits: LandedHit[] = [];
  for (let frame: number = 1; frame <= lastFrame; frame++) {
    if (battle.phase === 'finished') {
      return hits;
    }
    if (battle.phase === 'awaitingInput') {
      submitFromPlans(battle, plans);
    }
    const events: readonly BattleEvent[] = battle.step();
    for (const event of events) {
      if (event.type === 'hit') {
        hits.push({ attacker: event.attacker, move: event.move, frame });
      }
    }
  }
  return hits;
}

function firstHit(distance: number, p1: Plan, p2: Plan): LandedHit | undefined {
  return playUntil(battleAt(distance), p1, p2, FRAME_LIMIT)[0];
}

function currentSegment(observation: BattleObservation, side: 'self' | 'opponent'): TimelineSegment | undefined {
  return observation[side].timeline.at(-1);
}

describe('技の相性', () => {
  /** 設計で約束した相性が、フレームの計算だけで成り立つことを確かめる */
  it.each<[string, number, Plan, Plan, LandedHit]>([
    ['小攻撃は大攻撃より先に当たる', 90, ['small'], ['large'], { attacker: 'p1', move: 'small', frame: 5 }],
    ['大攻撃はその場回避の隙に当たる', 90, ['large'], ['spotDodge'], { attacker: 'p1', move: 'large', frame: 18 }],
    ['その場回避で小攻撃をかわすと小攻撃で反撃できる', 90, ['spotDodge', 'small'], ['small'], { attacker: 'p1', move: 'small', frame: 27 }],
    ['前転で大攻撃をすり抜けると小攻撃で反撃できる', 90, ['rollForward', 'small'], ['large'], { attacker: 'p1', move: 'small', frame: 43 }],
    ['背後に回られると、小攻撃の連打では前転の隙に間に合わない', 90, ['small', 'small'], ['rollForward', 'wait'], { attacker: 'p1', move: 'small', frame: 40 }],
    ['10F待ってからの小攻撃はその場回避の隙に当たる', 90, ['wait', 'small'], ['spotDodge'], { attacker: 'p1', move: 'small', frame: 15 }],
    ['10F待ってからの小攻撃は大攻撃を潰す', 90, ['wait', 'small'], ['large'], { attacker: 'p1', move: 'small', frame: 15 }],
    ['20F待って前転を見れば、振り向いてからの小攻撃が間に合う', 90, ['wait', 'wait', 'small'], ['rollForward'], { attacker: 'p1', move: 'small', frame: 30 }],
    ['待っている相手には小攻撃が当たる', 90, ['small'], ['wait'], { attacker: 'p1', move: 'small', frame: 5 }],
  ])('%s', (_name: string, distance: number, p1: Plan, p2: Plan, expected: LandedHit) => {
    expect(firstHit(distance, p1, p2)).toEqual(expected);
  });

  /** 後転は攻撃をかわしたうえで、小攻撃の届かない間合いまで離れることを確かめる */
  it('後転すると小攻撃を続けて出されても当たらない', () => {
    expect(playUntil(battleAt(90), ['small', 'small'], ['rollBack'], 38)).toEqual([]);
  });
});

describe('間合い', () => {
  /** 後退で小攻撃を空振りさせ、リーチの長い大攻撃で反撃できることを確かめる */
  it('小攻撃の先端の間合いでは、後退してからの大攻撃が勝つ', () => {
    expect(firstHit(90, ['back', 'large'], ['small'])).toEqual({ attacker: 'p1', move: 'large', frame: 28 });
  });

  /** 同じ並びでも、相手が大攻撃ならリーチから逃げきれないことを確かめる */
  it('後退してからの大攻撃は、相手の大攻撃に負ける', () => {
    expect(firstHit(90, ['back', 'large'], ['large'])).toEqual({ attacker: 'p2', move: 'large', frame: 18 });
  });

  /** 同じ並びでも、近すぎると小攻撃から逃げきれないことを確かめる */
  it('密着に近い間合いでは、後退が小攻撃に負ける', () => {
    expect(firstHit(50, ['back', 'large'], ['small'])).toEqual({ attacker: 'p2', move: 'small', frame: 5 });
  });

  /** 向かい合って歩いても、すり抜けたり重なったりしないことを確かめる */
  it('お互いに前進しても、体の幅より近づかない', () => {
    const battle: Battle = battleAt(70);
    playUntil(battle, ['forward', 'forward'], ['forward', 'forward'], 20);
    expect(battle.observe('p1').distance).toBeCloseTo(50);
  });

  /** 後転を連打しても壁で止まり、隙を狩られることを確かめる */
  it('壁際の後転は離れられず、隙に小攻撃が当たる', () => {
    const battle: Battle = new Battle({ positions: { p1: 410, p2: 500 } });
    const hits: LandedHit[] = playUntil(battle, ['small', 'small'], ['rollBack'], 38);
    expect(hits).toEqual([{ attacker: 'p1', move: 'small', frame: 35 }]);
  });

  /** 斬り合う間合いでも試合開始の間合いでも、前転が手前で止まらないことを確かめる */
  it.each<[number]>([[90], [200], [260], [320]])('%dcm先の相手へ前転すると、背後に回り込む', (distance: number) => {
    const battle: Battle = battleAt(distance);
    playUntil(battle, ['rollForward'], [], 38);
    expect(battle.observe('p1').self.position - battle.observe('p2').self.position).toBeCloseTo(80);
  });

  /** 転がり始めたあとに相手が動いても、歩いて下がるだけでは背後を守れないことを確かめる */
  it('前転に合わせて一歩下がられても、背後に回り込む', () => {
    const battle: Battle = battleAt(200);
    playUntil(battle, ['rollForward'], ['back'], 38);
    expect(battle.observe('p1').self.position).toBeGreaterThan(battle.observe('p2').self.position);
  });

  /** 端から端まで一気に詰められるほどには、前転が長くないことを確かめる */
  it('遠すぎる相手への前転は、手前で止まる', () => {
    const battle: Battle = battleAt(600);
    playUntil(battle, ['rollForward'], [], 38);
    expect(battle.observe('p2').self.position - battle.observe('p1').self.position).toBeCloseTo(200);
  });

  /** 壁を背負った相手への前転で、位置が入れ替わることを確かめる */
  it('壁際の相手へ前転すると、壁側に回り込む', () => {
    const battle: Battle = new Battle({ positions: { p1: 410, p2: 500 } });
    playUntil(battle, ['rollForward'], ['wait'], 38);
    expect(battle.observe('p1').self.position).toBeCloseTo(500);
    expect(battle.observe('p2').self.position).toBeCloseTo(450);
  });
});

describe('振り向き', () => {
  /** 背後を取られた側だけが、次の行動を選ぶ前に時間を失うことを確かめる */
  it('前転で背後に回られると、振り向くまで次の行動を選べない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['small'], 30 + TURN_FRAMES);
    expect(battle.observe('p2').self.timeline).toMatchObject([
      { kind: 'action', action: 'small', endFrame: 30 },
      { kind: 'turn', startFrame: 30, endFrame: 30 + TURN_FRAMES },
    ]);
    expect(battle.awaiting()).toContain('p2');
  });

  /** 回り込んだ側まで振り向くと、有利が帳消しになるため、転がり終わりに向き直ることを確かめる */
  it('前転した側は、振り向かずに次の行動を選べる', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['large'], 38);
    expect(battle.awaiting()).toEqual(['p1']);
  });

  /** 背後から当てるたびに振り向きのぶんまで有利になり、続けて当て放題になるのを防ぐ */
  it('背後から斬られると攻撃した側を向くので、のけぞりのあとに振り向かない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward', 'large'], ['large'], 38 + 70 + 2);
    expect(battle.awaiting()).toContain('p2');
    expect(battle.observe('p2').self.timeline.map(({ kind }: TimelineSegment): string => kind)).toEqual(['action', 'stun']);
  });

  /** 振り向きの途中は無防備で、何をしている所を斬ったのかを画面で言い分けられることを確かめる */
  it('振り向いている途中に斬れる', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['wait', 'small'], 42);
    expect(battle.observe('p2').self.timeline.at(-1)).toMatchObject({ kind: 'turn', startFrame: 40 });

    const struck: Battle = battleAt(90);
    playUntil(struck, ['rollForward', 'small'], ['wait', 'small'], 42);
    expect(struck.step()).toMatchObject([{ type: 'hit', attacker: 'p1', move: 'small', isTurning: true, interrupted: null }]);
  });

  /** 前転が万能にならないように、待って見ている相手には、どの拍子で転がっても狩られることを確かめる */
  it.each<[number, number]>(
    [90, 210, 320].flatMap((distance: number): [number, number][] =>
      [0, 1, 2, 3, 4].map((dodges: number): [number, number] => [distance, dodges]),
    ),
  )('%dcmから、その場回避を%d回はさんだ前転も、待って見ていた相手に狩られる', (distance: number, dodges: number) => {
    const battle: Battle = battleAt(distance);
    const plan: ActionKind[] = [...Array.from({ length: dodges }, (): ActionKind => 'spotDodge'), 'rollForward'];
    const chooseWatching = (): ActionKind => {
      const { opponent, sureHits }: BattleObservation = battle.observe('p2');
      const hasRolled: boolean = opponent.timeline.some((segment: TimelineSegment): boolean =>
        segment.kind === 'action' && segment.action === 'rollForward',
      );
      return hasRolled && sureHits.includes('small') ? 'small' : 'wait';
    };
    const events: BattleEvent[] = [];
    for (let frame: number = 1; frame <= dodges * 22 + 38 && events.length === 0; frame++) {
      const awaiting: readonly FighterId[] = battle.awaiting();
      battle.submit({
        ...(awaiting.includes('p1') ? { p1: plan.shift() ?? 'wait' } : {}),
        ...(awaiting.includes('p2') ? { p2: chooseWatching() } : {}),
      });
      events.push(...battle.step());
    }
    expect(events).toMatchObject([{ attacker: 'p2', move: 'small', interrupted: { action: 'rollForward', phase: 'recovery' } }]);
  });
});

describe('大攻撃の重さ', () => {
  /** 小攻撃のはるか外から届くことを確かめる */
  it('小攻撃の2倍の間合いからでも当たる', () => {
    expect(firstHit(200, ['large'], ['wait'])).toEqual({ attacker: 'p1', move: 'large', frame: 18 });
  });

  /** 空振りの代償が、小攻撃ではなく大攻撃での反撃になるほど大きいことを確かめる */
  it('すり抜けられると、大攻撃で反撃される', () => {
    expect(firstHit(90, ['large'], ['rollForward', 'large'])).toEqual({ attacker: 'p2', move: 'large', frame: 56 });
  });

  /** 間合いの外へ一歩下がって空振りさせ、踏み込んで斬り返す攻防が成り立つことを確かめる */
  it('先端の間合いで下がられると空振りし、踏み込んだ大攻撃で反撃される', () => {
    const punish: Plan = ['back', 'wait', 'forward', 'large'];
    expect(firstHit(200, ['large'], punish)).toEqual({ attacker: 'p2', move: 'large', frame: 48 });
  });
});

describe('攻撃が当たったあと', () => {
  /** ガードがないため、当たったあとの最速の追撃を必ずかわせることを確かめる（永久コンボの防止） */
  it.each<[string, number, Plan, Plan]>([
    ['小攻撃', 50, ['small', 'small'], ['wait', 'spotDodge']],
    ['大攻撃', 50, ['large', 'small'], ['wait', 'wait', 'spotDodge']],
    ['持続の終わり際に当たった小攻撃', 126, ['small', 'small'], ['forward', 'spotDodge']],
  ])('%sのあとの最速の小攻撃は、その場回避でかわせる', (_name: string, distance: number, p1: Plan, p2: Plan) => {
    expect(playUntil(battleAt(distance), p1, p2, 60)).toHaveLength(1);
  });

  /** 壁際ではのけぞりで離れないぶん攻めた側が下がり、密着のまま固められないことを確かめる */
  it('壁際で小攻撃を当てると、攻撃した側が押し戻される', () => {
    const battle: Battle = new Battle({ positions: { p1: 440, p2: 500 } });
    playUntil(battle, ['small'], ['wait'], 30);
    expect(battle.observe('p1').distance).toBeCloseTo(90);
  });

  /** 出始めを潰したのか、空振りの隙に当てたのかを、画面で言い分けられることを確かめる */
  it.each<[string, Plan, Plan, FramePhase]>([
    ['出始め', ['small'], ['large'], 'startup'],
    ['隙', ['spotDodge', 'small'], ['small'], 'recovery'],
  ])('相手の攻撃の%sに当てたことが分かる', (_name: string, p1: Plan, p2: Plan, phase: FramePhase) => {
    const battle: Battle = battleAt(90);
    const plans: Record<FighterId, ActionKind[]> = { p1: [...p1], p2: [...p2] };
    const hits: BattleEvent[] = [];
    while (hits.length === 0) {
      if (battle.phase === 'awaitingInput') {
        submitFromPlans(battle, plans);
      }
      hits.push(...battle.step().filter((event: BattleEvent): boolean => event.type === 'hit'));
    }
    expect(hits[0]).toMatchObject({ attacker: 'p1', interrupted: { action: p2[0], phase } });
  });

  /** 同じフレームに当たったら両方がダメージを受け、同時に動けるようになることを確かめる */
  it('同時に出した小攻撃は相打ちになる', () => {
    const battle: Battle = battleAt(90);
    const hits: LandedHit[] = playUntil(battle, ['small'], ['small'], 31);
    expect(hits.map((hit: LandedHit): FighterId => hit.attacker)).toEqual(['p1', 'p2']);
    battle.step();
    expect(battle.awaiting()).toEqual(['p1', 'p2']);
    expect(battle.observe('p1').self.hp).toBe(battle.observe('p1').opponent.hp);
  });
});

describe('相手の行動の見え方', () => {
  /** 20F未満の行動は、種類も長さも分からないことを確かめる */
  it('始まって20F未満の行動は隠れている', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, ['wait', 'wait'], ['large'], 19);
    expect(currentSegment(battle.observe('p1'), 'opponent')).toEqual({ kind: 'hidden', startFrame: 0 });
  });

  /** 反応が間に合う時間が過ぎたら、残りの隙まで見えることを確かめる */
  it('始まって20F経った行動は正体と終わりが見える', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, ['wait', 'wait'], ['large'], 20);
    expect(currentSegment(battle.observe('p1'), 'opponent')).toMatchObject({ kind: 'action', action: 'large', endFrame: 70 });
  });

  /** 位置や間合いの変化から、隠れている行動を見抜けないことを確かめる */
  it('隠れている間は、動いた位置も間合いも伝わらない', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, ['wait'], ['rollBack'], 10);
    const observation: BattleObservation = battle.observe('p1');
    expect(observation.opponent.position).toBe(150);
    expect(observation.distance).toBe(300);
  });

  /**
   * 終わったかどうかも含めて、何をしていても見え方が同じことを確かめる。
   * 「まだ動いている」と分かるだけで、大攻撃を見てから避けられてしまうため。
   */
  it.each<[ActionKind]>([
    ['back'], ['forward'], ['small'], ['large'], ['spotDodge'], ['rollForward'], ['rollBack'],
  ])('10F時点では、%sと「待つ」を見分けられない', (action: ActionKind) => {
    const observeAt10F = (opponentAction: ActionKind): BattleObservation => {
      const battle: Battle = battleAt(300);
      playUntil(battle, ['wait'], [opponentAction], 10);
      return battle.observe('p1');
    };
    expect(observeAt10F(action)).toEqual(observeAt10F('wait'));
  });

  /** 先に終わった行動から順に見え、続きの行動は隠れたままなことを確かめる */
  it('20F経つと、終わった行動が見えて、続きの行動は隠れている', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, ['wait', 'wait'], ['forward', 'forward'], 20);
    const observation: BattleObservation = battle.observe('p1');
    expect(observation.opponent.timeline).toMatchObject([
      { kind: 'action', action: 'forward', endFrame: 10 },
      { kind: 'hidden', startFrame: 10 },
    ]);
    expect(observation.distance).toBe(260);
  });

  /** 正体の見えている行動が終わった瞬間は、お互いに選ぶ番だと分かることを確かめる */
  it('見えていた行動が終わると、相手も選ぶ番だと分かる', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, ['small'], ['small'], 30);
    expect(battle.observe('p1').opponent.isChoosing).toBe(true);
  });

  /** 攻撃を当てたら、潰した行動の正体が分かることを確かめる */
  it('攻撃が当たると、潰した行動が見える', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['small'], ['large'], 5);
    const timeline: readonly TimelineSegment[] = battle.observe('p1').opponent.timeline;
    expect(timeline).toMatchObject([
      { kind: 'action', action: 'large', endFrame: 5, isInterrupted: true },
      { kind: 'stun', startFrame: 5 },
    ]);
  });

  /** 攻撃を食らった側にも、当てた技の正体が分かることを確かめる */
  it('攻撃を食らうと、当てられた技が見える', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['small'], ['wait'], 5);
    expect(currentSegment(battle.observe('p2'), 'opponent')).toMatchObject({ kind: 'action', action: 'small' });
  });

  /** 隙の長さに応じて、間に合う攻撃だけが確定として伝わることを確かめる */
  it.each<[ActionKind, number, ActionKind[]]>([
    ['rollForward', 20 + TURN_FRAMES, ['small']],
    ['spotDodge', 20, []],
  ])('待って%sが見えた%dF時点で、間に合う攻撃だけが確定する', (dodge: ActionKind, frame: number, expected: ActionKind[]) => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['wait', 'wait'], [dodge], frame);
    expect(battle.observe('p1').sureHits).toEqual(expected);
  });

  /** 大攻撃の隙には大攻撃まで間に合い、確定の表示どおりに当たることを確かめる */
  it('大攻撃を前転でかわすと、大攻撃まで確定して実際に当たる', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['large'], 38);
    expect(battle.observe('p1').sureHits).toEqual(['small', 'large']);
    expect(firstHit(90, ['rollForward', 'large'], ['large'])).toEqual({ attacker: 'p1', move: 'large', frame: 56 });
  });

  /** 攻撃は出した瞬間の向きにしか当たらないので、すれ違う前に「確定」と見せると嘘になることを確かめる */
  it('まだ手前にいる前転には、振っても背後へ抜けられるので確定と伝えない', () => {
    const battle: Battle = battleAt(380);
    playUntil(battle, ['wait', 'wait'], ['rollForward'], 20);
    expect(battle.observe('p1').sureHits).toEqual([]);
    expect(firstHit(380, ['wait', 'wait', 'small'], ['rollForward'])).toBeUndefined();
  });

  /** 確定の表示が、隠れている行動の手がかりにならないことを確かめる */
  it('隠れている行動に対しては、確定する攻撃を伝えない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['wait'], ['spotDodge'], 10);
    expect(battle.observe('p1').sureHits).toEqual([]);
  });
});

describe('先に当てられる危険', () => {
  const ALL_ACTIONS: readonly ActionKind[] = [
    'back', 'wait', 'forward', 'small', 'large', 'spotDodge', 'rollForward', 'rollBack',
  ];

  /** 0以上1未満を返す、再現できる乱数 */
  function seededRandom(seed: number): () => number {
    let state: number = seed;
    return (): number => {
      state = (state * 48271) % 2147483647;
      return state / 2147483647;
    };
  }

  interface TrustedOutcome {
    /** 「危ない」と出ていなかった攻撃を出した回数 */
    readonly trusted: number;
    /** そのうち、当たる前に潰されたフレーム */
    readonly betrayedFrames: readonly number[];
  }

  /** お互いに無作為な行動を選び続け、p1の攻撃への表示が正しかったかを記録する */
  function playTrusting(seed: number): TrustedOutcome {
    const random: () => number = seededRandom(seed);
    const pick = (): ActionKind => ALL_ACTIONS[Math.floor(random() * ALL_ACTIONS.length)] as ActionKind;
    const battle: Battle = new Battle({ hp: 1000 });
    const betrayedFrames: number[] = [];
    let trusted: number = 0;
    let isTrusted: boolean = false;
    for (let frame: number = 1; frame <= 900 && battle.phase !== 'finished'; frame++) {
      const awaiting: readonly FighterId[] = battle.awaiting();
      const choices: Partial<Record<FighterId, ActionKind>> = Object.fromEntries(
        awaiting.map((id: FighterId): [FighterId, ActionKind] => [id, pick()]),
      );
      if (choices.p1 !== undefined) {
        const isAttack: boolean = choices.p1 === 'small' || choices.p1 === 'large';
        isTrusted = isAttack && !battle.observe('p1').riskyAttacks.some((move: ActionKind): boolean => move === choices.p1);
        trusted += isTrusted ? 1 : 0;
      }
      battle.submit(choices);
      const isBetrayed: boolean = battle.step().some((event: BattleEvent): boolean =>
        event.type === 'hit' && event.attacker === 'p2' && event.interrupted?.phase === 'startup',
      );
      if (isTrusted && isBetrayed) {
        betrayedFrames.push(frame);
      }
    }
    return { trusted, betrayedFrames };
  }

  /** 同時に選ぶ番では、相手の小攻撃が届く近さの大攻撃だけが危ないことを確かめる */
  it.each<[number, ActionKind[]]>([
    [90, ['large']],
    [130, ['large']],
    [200, []],
  ])('同時に選ぶ番の%dcmでは、%jが危ない', (distance: number, expected: ActionKind[]) => {
    expect(battleAt(distance).observe('p1').riskyAttacks).toEqual(expected);
  });

  /** 背後に回れても、相手の硬直が先に解けていれば安全ではないと伝わることを確かめる */
  it('小攻撃を前転でかわして背後に回っても、大攻撃は危ない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['small'], 38);
    expect(battle.observe('p1').sureHits).toEqual([]);
    expect(battle.observe('p1').riskyAttacks).toContain('large');
  });

  /** 大攻撃の隙に入れたときは、安心して振れると伝わることを確かめる */
  it('大攻撃を前転でかわして背後に回れば、どの攻撃も危なくない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['large'], 38);
    expect(battle.observe('p1').riskyAttacks).toEqual([]);
  });

  /** 隠れている行動のあとに振り向くと、相手の動き出しがずれて、普段は安全な小攻撃まで潰されうることを確かめる */
  it('隠れている間に背後へ回り込んだ相手には、小攻撃も危ない', () => {
    const waits: Plan = ['wait', 'wait', 'wait', 'small'];
    const battle: Battle = battleAt(380);
    playUntil(battle, ['rollForward'], waits, 38);
    expect(battle.observe('p1').riskyAttacks).toContain('small');
    expect(firstHit(380, ['rollForward', 'small'], waits)).toEqual({ attacker: 'p2', move: 'small', frame: 40 });
  });

  /** 「危ない」と出ていない攻撃が潰されると、表示を信じた人が損をするので、無作為な試合で一度も起きないことを確かめる */
  it('危ないと伝えなかった攻撃は、当たる前に潰されない', () => {
    const outcomes: TrustedOutcome[] = Array.from({ length: 60 }, (_: unknown, index: number) => playTrusting(index + 1));
    expect(outcomes.flatMap(({ betrayedFrames }: TrustedOutcome): readonly number[] => betrayedFrames)).toEqual([]);
    expect(outcomes.reduce((sum: number, { trusted }: TrustedOutcome): number => sum + trusted, 0)).toBeGreaterThan(300);
  });
});

describe('入力と決着', () => {
  /** 片方の選択だけで時間が進み、後出しになるのを防げていることを確かめる */
  it('動ける側の選択が足りないと受け付けない', () => {
    expect(() => battleAt(240).submit({ p1: 'wait' })).toThrow();
  });

  /** 硬直中の割り込み入力を拒否することを確かめる */
  it('硬直中の側の選択は受け付けない', () => {
    const battle: Battle = battleAt(240);
    playUntil(battle, ['wait'], ['large'], 10);
    expect(() => battle.submit({ p1: 'wait', p2: 'small' })).toThrow();
  });

  /** 入力待ちのまま時間が進まないことを確かめる */
  it('入力待ちの間は時間を進められない', () => {
    expect(() => battleAt(240).step()).toThrow();
  });

  /** 体力が尽きたら勝者が決まり、それ以上進まないことを確かめる */
  it('体力が尽きると決着する', () => {
    const battle: Battle = new Battle({ positions: { p1: -45, p2: 45 }, hp: 10 });
    playUntil(battle, ['small'], ['wait'], 5);
    expect(battle.phase).toBe('finished');
    expect(battle.observe('p1').outcome).toEqual({ winner: 'p1' });
  });

  /** 相打ちで同時に倒れたら引き分けになることを確かめる */
  it('相打ちで両方の体力が尽きると引き分けになる', () => {
    const battle: Battle = new Battle({ positions: { p1: -45, p2: 45 }, hp: 10 });
    playUntil(battle, ['small'], ['small'], 5);
    expect(battle.observe('p1').outcome).toEqual({ winner: null });
  });
});
