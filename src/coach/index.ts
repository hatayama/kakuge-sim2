import type { ActionKind, AttackForecast } from '../battle/index.ts';
import { Match, PLAYER } from '../match/index.ts';

/** おすすめを選んだ理由。先にあるものほど優先する */
export type AdviceReason = 'largeSure' | 'smallSure' | 'smallReaches' | 'largeReaches' | 'outOfReach';

export interface Advice {
  readonly action: ActionKind;
  readonly reason: AdviceReason;
}

const ACTIONS: Readonly<Record<AdviceReason, ActionKind>> = {
  largeSure: 'large',
  smallSure: 'small',
  smallReaches: 'small',
  // 自分の大攻撃が届くなら相手のも届く。先に振るより、すり抜けて背後に回る方が勝てる
  largeReaches: 'rollForward',
  outOfReach: 'wait',
};

/** 長い試合は、見ている側が飽きる */
const MAX_DEMO_TURNS: number = 30;
/** 1回で見つかる見込みは3割以上あるので、これだけ試して見つからないのは、手順かルールが壊れたとき */
const MAX_REHEARSALS: number = 200;
const SEED_RANGE: number = 2 ** 32;

/** 次に何をすればいいか。ボタンに出ている文字だけで決めるので、人がそのまま真似できる */
export function adviseNext(match: Match): Advice {
  const reason: AdviceReason = reasonFor(attackOf(match, 'large'), attackOf(match, 'small'));
  return { action: ACTIONS[reason], reason };
}

/**
 * adviseNext()のとおりに最後まで打つと勝てる、始まる前の試合を返す。
 * おすすめどおりでも負けることはあるので、先に試して選ぶ。randomは0以上1未満を返す関数。
 */
export function findWinningMatch(random: () => number): Match {
  for (let trial: number = 0; trial < MAX_REHEARSALS; trial++) {
    const seed: number = Math.floor(random() * SEED_RANGE) + trial;
    if (isWonByAdvice(new Match(seededRandom(seed)))) {
      return new Match(seededRandom(seed));
    }
  }
  throw new Error('no winning match was found');
}

function reasonFor(large: AttackForecast | null, small: AttackForecast | null): AdviceReason {
  if (large?.isSure) {
    return 'largeSure';
  }
  if (small?.isSure) {
    return 'smallSure';
  }
  if (reaches(small)) {
    return 'smallReaches';
  }
  return reaches(large) ? 'largeReaches' : 'outOfReach';
}

function attackOf(match: Match, action: ActionKind): AttackForecast | null {
  return match.forecastPerforming(action)?.attack ?? null;
}

function reaches(attack: AttackForecast | null): boolean {
  return attack !== null && attack.hitFrame !== null;
}

function isWonByAdvice(match: Match): boolean {
  for (let turn: number = 0; turn < MAX_DEMO_TURNS && !match.isFinished; turn++) {
    match.perform(adviseNext(match).action);
  }
  return match.observe().outcome?.winner === PLAYER;
}

/** 同じseedなら同じ順に値を返す乱数（mulberry32） */
function seededRandom(seed: number): () => number {
  let state: number = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed: number = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / SEED_RANGE;
  };
}
