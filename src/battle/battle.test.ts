import { describe, expect, it } from 'vitest';
import { Battle, TURN_FRAMES, isMovementKind } from './index.ts';
import type {
  ActionKind,
  AttackForecast,
  AttackKind,
  BattleEvent,
  BattleObservation,
  Choice,
  FighterId,
  ForecastStep,
  FramePhase,
  MovementChoice,
  RunningMovement,
  TechniqueKind,
  TimelineSegment,
  Travel,
} from './index.ts';

interface LandedHit {
  readonly attacker: FighterId;
  readonly move: ActionKind;
  readonly frame: number;
}

/** 長さの決まった技は、名前だけで書く */
type Plan = readonly (TechniqueKind | MovementChoice)[];

const FRAME_LIMIT: number = 120;

function wait(frames: number): MovementChoice {
  return { action: 'wait', frames };
}

function forward(frames: number): MovementChoice {
  return { action: 'forward', frames };
}

function back(frames: number): MovementChoice {
  return { action: 'back', frames };
}

function choiceOf(step: TechniqueKind | MovementChoice | undefined): Choice {
  if (step === undefined) {
    return wait(60);
  }
  return typeof step === 'string' ? { action: step } : step;
}

function battleAt(distance: number): Battle {
  return new Battle({ positions: { p1: -distance / 2, p2: distance / 2 } });
}

/** 動ける側へ計画どおりの行動を渡す。計画を使い切ったら待つ */
function submitFromPlans(battle: Battle, plans: Record<FighterId, Plan[number][]>): void {
  const choices: Partial<Record<FighterId, Choice>> = {};
  for (const id of battle.awaiting()) {
    choices[id] = choiceOf(plans[id].shift());
  }
  battle.submit(choices);
}

/** 指定フレームまで進め、当たった攻撃を順に返す */
function playUntil(battle: Battle, p1: Plan, p2: Plan, lastFrame: number): LandedHit[] {
  return playPlans(battle, { p1: [...p1], p2: [...p2] }, lastFrame);
}

/** plansを先頭から使いながら、指定した長さだけ進める */
function playPlans(battle: Battle, plans: Record<FighterId, Plan[number][]>, frames: number): LandedHit[] {
  const hits: LandedHit[] = [];
  for (let frame: number = 1; frame <= frames; frame++) {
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

/** 0以上1未満を返す、再現できる乱数 */
function randomFrom(seed: number): () => number {
  let state: number = seed;
  return (): number => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

function randomStep(random: () => number): Plan[number] {
  const steps: Plan = [
    wait(1 + Math.floor(random() * 30)), forward(1 + Math.floor(random() * 30)), back(1 + Math.floor(random() * 30)),
    'small', 'large', 'spotDodge', 'rollForward', 'rollBack',
  ];
  return steps[Math.floor(random() * steps.length)] as Plan[number];
}

function firstHit(distance: number, p1: Plan, p2: Plan): LandedHit | undefined {
  return playUntil(battleAt(distance), p1, p2, FRAME_LIMIT)[0];
}

function currentSegment(observation: BattleObservation, side: 'self' | 'opponent'): TimelineSegment | undefined {
  return observation[side].timeline.at(-1);
}

/** 今すぐmoveを出した場合の見込み */
function forecastOf(battle: Battle, id: FighterId, move: AttackKind): AttackForecast {
  const [step]: readonly ForecastStep[] = battle.forecast(id, [{ action: move }]);
  if (step?.attack === undefined || step.attack === null) {
    throw new Error(`${move} has no forecast`);
  }
  return step.attack;
}

function riskyAttacksOf(battle: Battle): readonly AttackKind[] {
  const attacks: readonly AttackKind[] = ['small', 'large'];
  return attacks.filter((move: AttackKind): boolean => forecastOf(battle, 'p1', move).isRisky);
}

describe('技の相性', () => {
  /** 設計で約束した相性が、フレームの計算だけで成り立つことを確かめる */
  it.each<[string, number, Plan, Plan, LandedHit]>([
    ['小攻撃は大攻撃より先に当たる', 90, ['small'], ['large'], { attacker: 'p1', move: 'small', frame: 5 }],
    ['大攻撃はその場回避の隙に当たる', 90, ['large'], ['spotDodge'], { attacker: 'p1', move: 'large', frame: 18 }],
    ['その場回避で小攻撃をかわすと小攻撃で反撃できる', 90, ['spotDodge', 'small'], ['small'], { attacker: 'p1', move: 'small', frame: 27 }],
    ['前転で大攻撃をすり抜けると小攻撃で反撃できる', 90, ['rollForward', 'small'], ['large'], { attacker: 'p1', move: 'small', frame: 43 }],
    ['背後に回られると、小攻撃の連打では前転の隙に間に合わない', 90, ['small', 'small'], ['rollForward', wait(10)], { attacker: 'p1', move: 'small', frame: 43 }],
    ['10Fの間を置いた小攻撃はその場回避の隙に当たる', 90, [wait(7), 'small'], ['spotDodge'], { attacker: 'p1', move: 'small', frame: 15 }],
    ['10Fの間を置いた小攻撃は大攻撃を潰す', 90, [wait(7), 'small'], ['large'], { attacker: 'p1', move: 'small', frame: 15 }],
    ['20F待って前転を見れば、隙と振り向きを挟んでも小攻撃が間に合う', 90, [wait(20), 'small'], ['rollForward'], { attacker: 'p1', move: 'small', frame: 36 }],
    ['待っている相手には小攻撃が当たる', 90, ['small'], [wait(10)], { attacker: 'p1', move: 'small', frame: 5 }],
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
    expect(firstHit(90, [back(7), 'large'], ['small'])).toEqual({ attacker: 'p1', move: 'large', frame: 28 });
  });

  /** 同じ並びでも、相手が大攻撃ならリーチから逃げきれないことを確かめる */
  it('後退してからの大攻撃は、相手の大攻撃に負ける', () => {
    expect(firstHit(90, [back(7), 'large'], ['large'])).toEqual({ attacker: 'p2', move: 'large', frame: 18 });
  });

  /** 同じ並びでも、近すぎると小攻撃から逃げきれないことを確かめる */
  it('密着に近い間合いでは、後退が小攻撃に負ける', () => {
    expect(firstHit(50, [back(7), 'large'], ['small'])).toEqual({ attacker: 'p2', move: 'small', frame: 5 });
  });

  /** 向かい合って歩いても、すり抜けたり重なったりしないことを確かめる */
  it('お互いに前進しても、体の幅より近づかない', () => {
    const battle: Battle = battleAt(70);
    playUntil(battle, [forward(20)], [forward(20)], 20);
    expect(battle.observe('p2').self.position - battle.observe('p1').self.position).toBeCloseTo(50);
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
    playUntil(battle, ['rollForward'], [back(10)], 38);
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
    playUntil(battle, ['rollForward'], [wait(38)], 38);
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

  /** 小攻撃をかわして回り込んだのに先に動かれると、回り込む意味がなくなるため、五分になることを確かめる */
  it('小攻撃を前転でかわすと、お互い同時に動けるようになる', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['small'], 38);
    expect(battle.awaiting()).toEqual(['p1', 'p2']);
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
    playUntil(battle, ['rollForward'], [wait(7), 'small'], 42);
    expect(battle.observe('p2').self.timeline.at(-1)).toMatchObject({ kind: 'turn', startFrame: 40 });

    const struck: Battle = battleAt(90);
    playUntil(struck, ['rollForward', 'small'], [wait(7), 'small'], 42);
    expect(struck.step()).toMatchObject([{ type: 'hit', attacker: 'p1', move: 'small', isTurning: true, interrupted: null }]);
  });

  /** 前転が万能にならないように、近くで待って見ている相手には、どの拍子で転がっても狩られることを確かめる */
  it.each<[number, number]>(
    [90, 130, 170].flatMap((distance: number): [number, number][] =>
      [0, 1, 2, 3, 4].map((dodges: number): [number, number] => [distance, dodges]),
    ),
  )('%dcmから、その場回避を%d回はさんだ前転も、待って見ていた相手に狩られる', (distance: number, dodges: number) => {
    const battle: Battle = battleAt(distance);
    const plan: TechniqueKind[] = [...Array.from({ length: dodges }, (): TechniqueKind => 'spotDodge'), 'rollForward'];
    const canPunishRoll = (): boolean => {
      const { opponent, sureHits }: BattleObservation = battle.observe('p2');
      const hasRolled: boolean = opponent.timeline.some((segment: TimelineSegment): boolean =>
        segment.kind === 'action' && segment.action === 'rollForward',
      );
      return hasRolled && sureHits.includes('small');
    };
    const events: BattleEvent[] = [];
    for (let frame: number = 1; frame <= dodges * 22 + 38 && events.length === 0; frame++) {
      const awaiting: readonly FighterId[] = battle.awaiting();
      const running: RunningMovement | null = battle.observe('p2').runningMovement;
      if (running !== null && running.elapsed > 0 && canPunishRoll()) {
        battle.resize('p2', running.elapsed);
      }
      battle.submit({
        ...(awaiting.includes('p1') ? { p1: choiceOf(plan.shift()) } : {}),
        ...(awaiting.includes('p2') ? { p2: canPunishRoll() ? choiceOf('small') : wait(60) } : {}),
      });
      events.push(...battle.step());
    }
    expect(events).toMatchObject([{ attacker: 'p2', move: 'small', interrupted: { action: 'rollForward', phase: 'recovery' } }]);
  });
});

describe('大攻撃の重さ', () => {
  /** 小攻撃のはるか外から届くことを確かめる */
  it('小攻撃の2倍の間合いからでも当たる', () => {
    expect(firstHit(200, ['large'], [wait(30)])).toEqual({ attacker: 'p1', move: 'large', frame: 18 });
  });

  /** 空振りの代償が、小攻撃ではなく大攻撃での反撃になるほど大きいことを確かめる */
  it('すり抜けられると、大攻撃で反撃される', () => {
    expect(firstHit(90, ['large'], ['rollForward', 'large'])).toEqual({ attacker: 'p2', move: 'large', frame: 56 });
  });

  /** 間合いの外へ一歩下がって空振りさせ、踏み込んで斬り返す攻防が成り立つことを確かめる */
  it('先端の間合いで下がられると空振りし、踏み込んだ大攻撃で反撃される', () => {
    const punish: Plan = [back(7), wait(10), forward(2), 'large'];
    expect(firstHit(200, ['large'], punish)).toEqual({ attacker: 'p2', move: 'large', frame: 46 });
  });
});

describe('攻撃が当たったあと', () => {
  /** ガードがないため、当たったあとの最速の追撃を必ずかわせることを確かめる（永久コンボの防止） */
  it.each<[string, number, Plan, Plan]>([
    ['小攻撃', 50, ['small', 'small'], [wait(60), 'spotDodge']],
    ['大攻撃', 50, ['large', 'small'], [wait(60), 'spotDodge']],
    ['持続の終わり際に当たった小攻撃', 126, ['small', 'small'], [forward(60), 'spotDodge']],
  ])('%sのあとの最速の小攻撃は、その場回避でかわせる', (_name: string, distance: number, p1: Plan, p2: Plan) => {
    expect(playUntil(battleAt(distance), p1, p2, 60)).toHaveLength(1);
  });

  /** 壁際ではのけぞりで離れないぶん攻めた側が下がり、密着のまま固められないことを確かめる */
  it('壁際で小攻撃を当てると、攻撃した側が押し戻される', () => {
    const battle: Battle = new Battle({ positions: { p1: 440, p2: 500 } });
    playUntil(battle, ['small'], [wait(60)], 30);
    expect(battle.observe('p1').distance).toBeCloseTo(90);
  });

  /** 出始めを潰したのか、空振りの隙に当てたのかを、画面で言い分けられることを確かめる */
  it.each<[string, Plan, Plan, FramePhase]>([
    ['出始め', ['small'], ['large'], 'startup'],
    ['隙', ['spotDodge', 'small'], ['small'], 'recovery'],
  ])('相手の攻撃の%sに当てたことが分かる', (_name: string, p1: Plan, p2: Plan, phase: FramePhase) => {
    const battle: Battle = battleAt(90);
    const plans: Record<FighterId, Plan[number][]> = { p1: [...p1], p2: [...p2] };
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
    playUntil(battle, [wait(60)], ['large'], 19);
    expect(currentSegment(battle.observe('p1'), 'opponent')).toEqual({ kind: 'hidden', startFrame: 0 });
  });

  /** 反応が間に合う時間が過ぎたら、残りの隙まで見えることを確かめる */
  it('始まって20F経った行動は正体と終わりが見える', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [wait(60)], ['large'], 20);
    expect(currentSegment(battle.observe('p1'), 'opponent')).toMatchObject({ kind: 'action', action: 'large', endFrame: 70 });
  });

  /** 位置や間合いの変化から、隠れている行動を見抜けないことを確かめる */
  it('隠れている間は、動いた位置も間合いも伝わらない', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [wait(60)], ['rollBack'], 10);
    const observation: BattleObservation = battle.observe('p1');
    expect(observation.opponent.position).toBe(150);
    expect(observation.distance).toBe(300);
  });

  /**
   * 終わったかどうかも含めて、何をしていても見え方が同じことを確かめる。
   * 「まだ動いている」と分かるだけで、大攻撃を見てから避けられてしまうため。
   */
  it.each<[Plan[number]]>([
    [back(30)], [forward(4)], ['small'], ['large'], ['spotDodge'], ['rollForward'], ['rollBack'],
  ])('10F時点では、%jと「待つ」を見分けられない', (step: Plan[number]) => {
    const observeAt10F = (opponentStep: Plan[number]): BattleObservation => {
      const battle: Battle = battleAt(300);
      playUntil(battle, [wait(60)], [opponentStep], 10);
      return battle.observe('p1');
    };
    expect(observeAt10F(step)).toEqual(observeAt10F(wait(60)));
  });

  /** 先に終わった行動から順に見え、続きの行動は隠れたままなことを確かめる */
  it('終わった行動が見えても、続きの行動は隠れている', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [wait(60)], [forward(7), forward(7)], 30);
    const observation: BattleObservation = battle.observe('p1');
    expect(observation.opponent.timeline).toMatchObject([
      { kind: 'action', action: 'forward', endFrame: 10 },
      { kind: 'hidden', startFrame: 10 },
    ]);
    expect(observation.distance).toBe(272);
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
    playUntil(battle, ['small'], [wait(60)], 5);
    expect(currentSegment(battle.observe('p2'), 'opponent')).toMatchObject({ kind: 'action', action: 'small' });
  });

  /** 隙の長さに応じて、間に合う攻撃だけが確定として伝わることを確かめる */
  it.each<[TechniqueKind, number, ActionKind[]]>([
    ['rollForward', 20, ['small']],
    ['spotDodge', 20, []],
  ])('待って%sが見えた%dF時点で、切り上げても間に合う攻撃だけが確定する', (dodge: TechniqueKind, frame: number, expected: ActionKind[]) => {
    const battle: Battle = battleAt(90);
    playUntil(battle, [wait(60)], [dodge], frame);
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
    playUntil(battle, [wait(17)], ['rollForward'], 20);
    expect(battle.observe('p1').sureHits).toEqual([]);
    expect(firstHit(380, [wait(17), 'small'], ['rollForward'])).toBeUndefined();
  });

  /** 確定の表示が、隠れている行動の手がかりにならないことを確かめる */
  it('隠れている行動に対しては、確定する攻撃を伝えない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, [wait(60)], ['spotDodge'], 10);
    expect(battle.observe('p1').sureHits).toEqual([]);
  });
});

describe('先に当てられる危険', () => {
  const ALL_ACTIONS: readonly ActionKind[] = [
    'back', 'wait', 'forward', 'small', 'large', 'spotDodge', 'rollForward', 'rollBack',
  ];

  interface TrustedOutcome {
    /** 「危ない」と出ていなかった攻撃を出した回数 */
    readonly trusted: number;
    /** そのうち、当たる前に潰されたフレーム */
    readonly betrayedFrames: readonly number[];
  }

  /** お互いに無作為な行動と長さを選び、待ちや歩きを無作為に切り上げて、p1の攻撃への表示が正しかったかを記録する */
  function playTrusting(seed: number): TrustedOutcome {
    const random: () => number = randomFrom(seed);
    const pick = (): Choice => {
      const action: ActionKind = ALL_ACTIONS[Math.floor(random() * ALL_ACTIONS.length)] as ActionKind;
      return isMovementKind(action) ? { action, frames: 1 + Math.floor(random() * 25) } : { action };
    };
    // 離れていると攻撃が届かず何も確かめられないので、近くから始めて短く切る
    const distance: number = 60 + random() * 120;
    const battle: Battle = new Battle({ positions: { p1: -distance / 2, p2: distance / 2 }, hp: 1000 });
    const betrayedFrames: number[] = [];
    let trusted: number = 0;
    let isTrusted: boolean = false;
    for (let frame: number = 1; frame <= 150 && battle.phase !== 'finished'; frame++) {
      const choices: Partial<Record<FighterId, Choice>> = Object.fromEntries(
        battle.awaiting().map((id: FighterId): [FighterId, Choice] => [id, pick()]),
      );
      const move: ActionKind | undefined = choices.p1?.action;
      if (move !== undefined) {
        isTrusted = (move === 'small' || move === 'large') && !forecastOf(battle, 'p1', move).isRisky;
        trusted += isTrusted ? 1 : 0;
      }
      const running: RunningMovement | null = battle.observe('p2').runningMovement;
      if (running !== null && running.elapsed > 0 && random() < 0.1) {
        battle.resize('p2', running.elapsed);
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
    expect(riskyAttacksOf(battleAt(distance))).toEqual(expected);
  });

  /** 相手が隠れている間に短く待ってから斬ってくる場合も、見落とさないことを確かめる */
  it('隠れている相手の近くでは、少し待ってからの攻撃もありうるので、小攻撃も危ない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, [wait(8)], [wait(5), 'small'], 11);
    expect(riskyAttacksOf(battle)).toEqual(['small', 'large']);
  });

  /** 背後に回れても、相手の硬直が先に解けていれば安全ではないと伝わることを確かめる */
  it('小攻撃を前転でかわして背後に回っても、大攻撃は危ない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['small'], 38);
    expect(battle.observe('p1').sureHits).toEqual([]);
    expect(riskyAttacksOf(battle)).toContain('large');
  });

  /** 大攻撃の隙に入れたときは、安心して振れると伝わることを確かめる */
  it('大攻撃を前転でかわして背後に回れば、どの攻撃も危なくない', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, ['rollForward'], ['large'], 38);
    expect(riskyAttacksOf(battle)).toEqual([]);
  });

  /** 「危ない」と出ていない攻撃が潰されると、表示を信じた人が損をするので、無作為な試合で一度も起きないことを確かめる */
  it('危ないと伝えなかった攻撃は、当たる前に潰されない', () => {
    const outcomes: TrustedOutcome[] = Array.from({ length: 800 }, (_: unknown, index: number) => playTrusting(index + 1));
    expect(outcomes.flatMap(({ betrayedFrames }: TrustedOutcome): readonly number[] => betrayedFrames)).toEqual([]);
    expect(outcomes.reduce((sum: number, { trusted }: TrustedOutcome): number => sum + trusted, 0)).toBeGreaterThan(300);
  });
});

describe('入力と決着', () => {
  /** 片方の選択だけで時間が進み、後出しになるのを防げていることを確かめる */
  it('動ける側の選択が足りないと受け付けない', () => {
    expect(() => battleAt(240).submit({ p1: wait(10) })).toThrow();
  });

  /** 硬直中の割り込み入力を拒否することを確かめる */
  it('硬直中の側の選択は受け付けない', () => {
    const battle: Battle = battleAt(240);
    playUntil(battle, [wait(7)], ['large'], 10);
    expect(() => battle.submit({ p1: wait(10), p2: { action: 'small' } })).toThrow();
  });

  /** 入力待ちのまま時間が進まないことを確かめる */
  it('入力待ちの間は時間を進められない', () => {
    expect(() => battleAt(240).step()).toThrow();
  });

  /** 体力が尽きたら勝者が決まり、それ以上進まないことを確かめる */
  it('体力が尽きると決着する', () => {
    const battle: Battle = new Battle({ positions: { p1: -45, p2: 45 }, hp: 10 });
    playUntil(battle, ['small'], [wait(60)], 5);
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

describe('待つ・歩くの長さ', () => {
  /** 決めた長さのぶんだけ進み、終わりに3Fの隙を払ってから次を選べることを確かめる */
  it('決めた長さだけ歩き、3Fの隙のあとに次を選べる', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [forward(14)], [], 16);
    expect(battle.observe('p1').self.position).toBeCloseTo(-150 + 14 * 4);
    expect(battle.awaiting()).toEqual([]);
    battle.step();
    expect(battle.awaiting()).toEqual(['p1']);
  });

  /** 途中で相手の動きを見て止まれるが、隙は必ず払うことを確かめる */
  it('途中で切り上げると、その場で止まって3Fの隙ができる', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [forward(40)], [], 15);
    battle.resize('p1', 15);
    playUntil(battle, [], [], 3);
    expect(battle.awaiting()).toEqual(['p1']);
    expect(battle.observe('p1').self.position).toBeCloseTo(-150 + 15 * 4);
  });

  /** 続けたいと思い直したときに、一度止まらずに済むことを確かめる */
  it('途中で延ばすと、止まらずに歩き続ける', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [forward(10)], [], 10);
    battle.resize('p1', 20);
    playUntil(battle, [], [], 13);
    expect(battle.awaiting()).toEqual(['p1']);
    expect(battle.observe('p1').self.position).toBeCloseTo(-150 + 20 * 4);
  });

  /** 過ぎた時間を取り消せたり、隙や技を縮められたりすると、危険を払わずに済んでしまう */
  it.each<[string, Plan, number, number]>([
    ['過ぎた長さより短くは', [wait(20)], 15, 14],
    ['隙に入ってからは', [wait(10)], 11, 11],
    ['攻撃は', ['large'], 5, 5],
  ])('%sできない', (_name: string, plan: Plan, frame: number, frames: number) => {
    const battle: Battle = battleAt(300);
    playUntil(battle, plan, [], frame);
    expect(() => battle.resize('p1', frames)).toThrow();
  });

  /** 隙が無防備であることを確かめる */
  it('歩いたあとの隙を斬ると、隙に当てたことが分かる', () => {
    const battle: Battle = battleAt(100);
    playUntil(battle, ['small'], [wait(3), 'spotDodge'], 4);
    expect(battle.step()).toMatchObject([{ type: 'hit', interrupted: { action: 'wait', phase: 'recovery' } }]);
  });
});

describe('予定を悟られない', () => {
  interface Script {
    readonly plan: Plan;
    /** この時刻に、過ぎた長さで切り上げる */
    readonly cutAt?: number;
  }

  function battleAfter({ plan, cutAt }: Script, frame: number): Battle {
    const battle: Battle = battleAt(200);
    const steps: Record<FighterId, Plan[number][]> = { p1: [wait(60)], p2: [...plan] };
    for (let now: number = 0; now < frame; now++) {
      if (now === cutAt) {
        battle.resize('p2', now);
      }
      if (battle.phase === 'awaitingInput') {
        submitFromPlans(battle, steps);
      }
      battle.step();
    }
    return battle;
  }

  /**
   * 決めた長さは本人の予定なので、相手に伝わると先読みできてしまう。
   * 見え方も見込みも、違いが20F前に現れるまでは同じことを確かめる。
   */
  it.each<[string, Script, Script]>([
    ['長く待つのと、12F待って大攻撃', { plan: [wait(40)] }, { plan: [wait(12), 'large'] }],
    ['長く待つのと、15Fで切り上げ', { plan: [wait(40)] }, { plan: [wait(40)], cutAt: 15 }],
    ['長く歩くのと、8F歩いて待つ', { plan: [forward(30)] }, { plan: [forward(8), wait(30)] }],
    ['長く下がるのと、6F下がって前転', { plan: [back(30)] }, { plan: [back(6), 'rollForward'] }],
  ])('25F時点では、%sを見分けられない', (_name: string, one: Script, other: Script) => {
    const oneBattle: Battle = battleAfter(one, 25);
    const otherBattle: Battle = battleAfter(other, 25);
    const plan: readonly Choice[] = [forward(10), { action: 'large' }, { action: 'rollForward' }];
    expect(oneBattle.observe('p1')).toEqual(otherBattle.observe('p1'));
    expect(oneBattle.forecast('p1', plan)).toEqual(otherBattle.forecast('p1', plan));
  });

  /** 歩いている途中なら、見えた所まで歩いたことだけが伝わることを確かめる */
  it('続いている途中の歩きは、見えた所までしか伝わらない', () => {
    const observation: BattleObservation = battleAfter({ plan: [forward(30)] }, 25).observe('p1');
    expect(observation.opponent.timeline).toMatchObject([
      { kind: 'action', action: 'forward', startFrame: 0, endFrame: 5 },
      { kind: 'hidden', startFrame: 5 },
    ]);
    expect(observation.distance).toBeCloseTo(180);
  });
});

describe('立ち位置の記録', () => {
  /** 相手の記録が見えた所までで終わり、隠れている動きがそこから漏れないことを確かめる */
  it('隠れている相手の記録は、最後に見えた時刻で終わる', () => {
    const battle: Battle = battleAt(200);
    playUntil(battle, [wait(60)], [forward(8), 'rollForward'], 30);
    const { opponent, self }: BattleObservation = battle.observe('p1');
    expect(opponent.path).toHaveLength(11 + 1);
    expect(opponent.path.at(-1)?.position).toBeCloseTo(100 - 8 * 4);
    expect(self.path).toHaveLength(30 + 1);
  });

  /** 正体が見えたら、隠れていた間にどう動いたかを後からたどれることを確かめる */
  it('技が見えると、隠れていた間の立ち位置もすべて分かる', () => {
    const battle: Battle = battleAt(90);
    playUntil(battle, [wait(60)], ['rollForward'], 20);
    const { opponent, frame }: BattleObservation = battle.observe('p1');
    expect(opponent.path).toHaveLength(frame + 1);
    expect(opponent.path[2]?.position).toBeCloseTo(45);
    expect(opponent.path[12]?.position).toBeLessThan(0);
  });
});

describe('行き先の見込み', () => {
  function travelOf(battle: Battle, ...plan: readonly Choice[]): Travel | null {
    return battle.forecast('p1', plan).at(-1)?.travel ?? null;
  }

  /** 壁や相手の体で止まるぶんも含めて、着く場所が分かることを確かめる */
  it.each<[string, number, Choice, Partial<Travel>]>([
    ['後転は1.6m下がる', 200, { action: 'rollBack' }, { from: -100, to: -260, opponentPosition: 100, isBehind: false }],
    ['前転は相手の背後0.8mに着く', 200, { action: 'rollForward' }, { from: -100, to: 180, opponentPosition: 100, isBehind: true }],
    ['遠すぎる前転は、相手の手前に着く', 600, { action: 'rollForward' }, { from: -300, to: 100, isBehind: false }],
    ['後退は歩いたぶんだけ下がる', 200, back(20), { from: -100, to: -180 }],
    ['壁ぎわの後転は、壁で止まる', 900, { action: 'rollBack' }, { from: -450, to: -500 }],
    ['前進は、相手の体で止まる', 80, forward(30), { from: -40, to: -10, isBehind: false }],
  ])('%s', (_name: string, distance: number, choice: Choice, expected: Partial<Travel>) => {
    expect(travelOf(battleAt(distance), choice)).toMatchObject(expected);
  });

  /** 前の予定で動いた先から始まることを確かめる */
  it('並べた予定は、前の行き先から続く', () => {
    expect(travelOf(battleAt(300), back(10), { action: 'rollBack' })).toMatchObject({ from: -190, to: -350 });
  });

  /** 動かない技に行き先を出すと、動くように見えてしまう */
  it.each<Choice>([wait(20), { action: 'small' }, { action: 'spotDodge' }])('その場から動かない$actionには、行き先がない', (choice: Choice) => {
    expect(travelOf(battleAt(200), choice)).toBeNull();
  });

  /** 前転の距離は相手しだいなので、相手が動けないと分かっている間だけ言い切ることを確かめる */
  it('相手が大攻撃の隙で動けない間の前転だけ、行き先を言い切る', () => {
    const battle: Battle = battleAt(230);
    playUntil(battle, [wait(20)], ['large'], 23);
    expect(travelOf(battle, { action: 'rollForward' })?.isEstimate).toBe(false);
    expect(travelOf(battle, wait(40), { action: 'rollForward' })?.isEstimate).toBe(true);
    expect(travelOf(battleAt(200), { action: 'rollForward' })?.isEstimate).toBe(true);
  });

  /** 言い切った行き先を信じて次の手を決めても、裏切られないことを確かめる */
  it('言い切った前転は、相手が何をしても予定の場所に着く', () => {
    const random: () => number = randomFrom(11);
    let certainCount: number = 0;
    for (let round: number = 0; round < 1500; round++) {
      const battle: Battle = battleAt(60 + random() * 400);
      const plans: Record<FighterId, Plan[number][]> = {
        p1: [randomStep(random)],
        p2: [randomStep(random), randomStep(random), randomStep(random), randomStep(random)],
      };
      while (!battle.awaiting().includes('p1') || plans.p1.length > 0) {
        playPlans(battle, plans, 1);
      }
      const travel: Travel | null = travelOf(battle, { action: 'rollForward' });
      if (travel === null || travel.isEstimate) {
        continue;
      }
      certainCount++;
      plans.p1.push('rollForward');
      // 転がり終えた次のフレームに、相手との重なりが解けて場所が決まる
      playPlans(battle, plans, 23);
      const { self, opponent }: BattleObservation = battle.observe('p1');
      expect(self.position).toBeCloseTo(travel.to);
      expect(self.position > opponent.position).toBe(travel.to > travel.opponentPosition);
    }
    expect(certainCount).toBeGreaterThan(10);
  });

  /** 途中の歩きも、長さを変えればどこで止まるかが分かることを確かめる */
  it('続けている途中の歩きは、残りでどこまで行くかを答える', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [back(30)], [], 10);
    expect(battle.forecastRunning('p1', 30)).toMatchObject({ from: -190, to: -270 });
    expect(battle.forecastRunning('p1', 15)).toMatchObject({ from: -190, to: -210 });
    expect(battleAt(300).forecastRunning('p1', 15)).toBeNull();
  });
});

describe('予定の見込み', () => {
  /** 並べた順に時間が積み上がり、歩いたあとの間合いで当たるかを調べることを確かめる */
  it('歩いて近づいてからの攻撃が、いつ当たるかを答える', () => {
    const steps: readonly ForecastStep[] = battleAt(150).forecast('p1', [forward(15), { action: 'small' }]);
    expect(steps).toMatchObject([
      { startFrame: 0, endFrame: 18, attack: null },
      { startFrame: 18, endFrame: 48, attack: { hitFrame: 23, isSure: false } },
    ]);
  });

  /** 足りない歩きに気づけることを確かめる */
  it('歩きが足りない攻撃は、当たらないと答える', () => {
    const steps: readonly ForecastStep[] = battleAt(150).forecast('p1', [forward(10), { action: 'small' }]);
    expect(steps[1]?.attack?.hitFrame).toBeNull();
  });

  /** 最初の攻撃が当たれば相手が吹き飛んで予定が変わるので、その先を当て推量で答えないことを確かめる */
  it('先の攻撃が当たる見込みなら、そのあとの攻撃の見込みは答えない', () => {
    const steps: readonly ForecastStep[] = battleAt(90).forecast('p1', [{ action: 'small' }, { action: 'small' }]);
    expect(steps[1]?.attack).toBeNull();
  });

  /** 見えている隙に、歩いてからでも間に合うなら確定と伝えることを確かめる */
  it('大攻撃の隙には、踏み込んでからの攻撃も確定する', () => {
    const battle: Battle = battleAt(230);
    playUntil(battle, [wait(20)], ['large'], 23);
    const steps: readonly ForecastStep[] = battle.forecast('p1', [forward(5), { action: 'large' }]);
    expect(steps[1]?.attack).toEqual({ hitFrame: 49, isSure: true, isRisky: false });
  });

  /** 途中の歩きの長さを変えた場合を、実際に変えずに調べられることを確かめる */
  it('途中の歩きを切り上げた場合の見込みを調べても、歩きは変わらない', () => {
    const battle: Battle = battleAt(300);
    playUntil(battle, [forward(30)], [], 10);
    const steps: readonly ForecastStep[] = battle.forecast('p1', [{ action: 'large' }], 10);
    expect(steps[0]?.startFrame).toBe(13);
    expect(battle.observe('p1').runningMovement).toEqual({ action: 'forward', frames: 30, elapsed: 10 });
  });

  /** 「確定」を信じた人が損をしないように、無作為な相手に必ず当たることを確かめる */
  it('確定と伝えた攻撃は、相手が何をしても当たる', () => {
    const random: () => number = randomFrom(7);
    let sureCount: number = 0;
    for (let round: number = 0; round < 400; round++) {
      const battle: Battle = battleAt(60 + random() * 200);
      const p1: Plan = [randomStep(random), randomStep(random)];
      const p2: Plan = [randomStep(random), randomStep(random), randomStep(random)];
      const plans: Record<FighterId, Plan[number][]> = { p1: [...p1], p2: [...p2] };
      for (let frame: number = 0; frame < 150 && battle.phase !== 'finished'; frame++) {
        if (battle.awaiting().includes('p1') && plans.p1.length === 0) {
          const sureMove: AttackKind | undefined = battle.observe('p1').sureHits[0];
          if (sureMove !== undefined) {
            sureCount++;
            plans.p1.push(sureMove);
            expect(playPlans(battle, plans, 21).some((hit: LandedHit): boolean => hit.attacker === 'p1')).toBe(true);
          }
          break;
        }
        playPlans(battle, plans, 1);
      }
    }
    expect(sureCount).toBeGreaterThan(20);
  });
});
