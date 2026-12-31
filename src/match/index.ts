import { Battle, MAX_MOVEMENT_FRAMES, isMovement, isMovementKind } from '../battle/index.ts';
import type {
  ActionKind,
  BattleEvent,
  BattleObservation,
  Choice,
  FighterId,
  ForecastStep,
  MovementChoice,
  RunningMovement,
  TimelineSegment,
  Travel,
} from '../battle/index.ts';
import { chooseCpuAction, shouldCpuCutShort } from '../cpu/index.ts';
import { Footage } from './footage.ts';
import type { Moment } from './footage.ts';

export type { Footage, News, Whiff } from './footage.ts';

export const PLAYER: FighterId = 'p1';
const CPU: FighterId = 'p2';
/** 予定に置いた直後の、待つ・歩くの長さ */
export const DEFAULT_MOVEMENT_FRAMES: number = 10;

/** 時間が止まって、予定を組み直せるようになった理由 */
export type PauseReason = 'empty' | 'sighted' | 'landed' | 'struck';

/** 予定の1つ。先頭には、続けている途中の待つ・歩くが入ることがある */
export interface PlanItem {
  readonly choice: Choice;
  /** 続けている途中なら、すでに過ぎた長さ。まだ始まっていなければnull */
  readonly elapsed: number | null;
}

/**
 * プレイヤーとCPUの1試合。
 *
 * 使い方: add()などで予定を組み、run()で実行すると、次に予定を組めるようになるまで一気に進む。
 * 予定を組まずに1つだけ動くなら、perform()だけでよい。
 * 進むのは、予定が尽きるか、相手の技が見えるか、斬り合いが起きて、次に動きを変えられる時まで。
 * 画面には、run()やperform()の返す記録を時間をかけて流す。流し終えるまで、observe()やplanは先の時刻のものになっている。
 * CPUの番は自動で処理され、CPUにプレイヤーの予定は伝わらない。randomは0以上1未満を返す関数。
 */
export class Match {
  readonly #battle: Battle = new Battle();
  readonly #random: () => number;
  #queue: readonly Choice[] = [];
  /** 途中の待つ・歩くを、実行したときに何フレームにするか。変えないならnull */
  #runningFrames: number | null = null;
  #isPlayerTurn: boolean = true;
  /** 前に止まってから起きた、予定を考え直すきっかけ */
  #news: PauseReason = 'empty';
  /** 添字の時刻に起きたこと */
  readonly #moments: Moment[] = [];

  constructor(random: () => number) {
    this.#random = random;
    this.#remember([]);
  }

  get isPlayerTurn(): boolean {
    return this.#isPlayerTurn;
  }

  get isFinished(): boolean {
    return this.#battle.phase === 'finished';
  }

  get pauseReason(): PauseReason {
    return this.#news;
  }

  /** 古い順の予定。続けている途中の待つ・歩くがあれば先頭に含む */
  get plan(): readonly PlanItem[] {
    const queued: readonly PlanItem[] = this.#queue.map((choice: Choice): PlanItem => ({ choice, elapsed: null }));
    const running: RunningMovement | null = this.#runningMovement();
    if (running === null) {
      return queued;
    }
    const choice: MovementChoice = { action: running.action, frames: this.#runningFrames ?? running.frames };
    return [{ choice, elapsed: running.elapsed }, ...queued];
  }

  /** 実行できる予定があるか */
  get canRun(): boolean {
    return this.#isPlayerTurn && this.plan.length > 0;
  }

  /** プレイヤーから見える戦況 */
  observe(): BattleObservation {
    return this.#battle.observe(PLAYER);
  }

  /** 予定を順に実行した場合の見込み。続けている途中の待つ・歩くは含まない */
  forecast(): readonly ForecastStep[] {
    return this.#battle.forecast(PLAYER, this.#queue, this.#effectiveRunningFrames());
  }

  /** planと同じ順に並んだ行き先。その場から動かないものはnull */
  travels(): readonly (Travel | null)[] {
    const queued: readonly (Travel | null)[] = this.forecast().map(({ travel }: ForecastStep): Travel | null => travel);
    const runningFrames: number | null = this.#effectiveRunningFrames();
    return runningFrames === null ? queued : [this.#battle.forecastRunning(PLAYER, runningFrames), ...queued];
  }

  /** 予定の最後にactionを足した場合の、その行動の見込み */
  forecastAdding(action: ActionKind): ForecastStep | null {
    const plan: readonly Choice[] = [...this.#queue, defaultChoiceOf(action)];
    return this.#battle.forecast(PLAYER, plan, this.#effectiveRunningFrames()).at(-1) ?? null;
  }

  /** actionをperform()した場合の見込み */
  forecastPerforming(action: ActionKind): ForecastStep | null {
    return this.#battle.forecast(PLAYER, [defaultChoiceOf(action)], this.#runningMovement()?.elapsed ?? null).at(-1) ?? null;
  }

  /** 予定の最後に足す */
  add(action: ActionKind): void {
    if (this.#isPlayerTurn) {
      this.#queue = [...this.#queue, defaultChoiceOf(action)];
    }
  }

  /** 予定から外す。続けている途中の待つ・歩くなら、その場で切り上げる */
  remove(index: number): void {
    const item: PlanItem | undefined = this.#editable(index);
    if (item === undefined) {
      return;
    }
    if (item.elapsed !== null) {
      this.#runningFrames = item.elapsed;
      return;
    }
    const position: number = this.#queueIndexOf(index);
    this.#queue = this.#queue.filter((_: Choice, at: number): boolean => at !== position);
  }

  /** 1つ前（-1）か1つ後ろ（1）の予定と入れ替える。続けている途中のものとは入れ替えない */
  swap(index: number, offset: 1 | -1): void {
    const position: number = this.#queueIndexOf(index);
    const moved: Choice | undefined = this.#queue[position];
    const displaced: Choice | undefined = this.#queue[position + offset];
    if (!this.#isPlayerTurn || moved === undefined || displaced === undefined) {
      return;
    }
    this.#queue = this.#queue.with(position, displaced).with(position + offset, moved);
  }

  /** 待つ・歩くの長さを変える。できる範囲に収める。長さの決まった技なら何もしない */
  resize(index: number, frames: number): void {
    const item: PlanItem | undefined = this.#editable(index);
    if (item === undefined || !isMovement(item.choice)) {
      return;
    }
    const allowed: number = Math.min(MAX_MOVEMENT_FRAMES, Math.max(item.elapsed ?? 1, Math.round(frames)));
    if (item.elapsed !== null) {
      this.#runningFrames = allowed;
      return;
    }
    this.#queue = this.#queue.with(this.#queueIndexOf(index), { ...item.choice, frames: allowed });
  }

  /** 予定を全部外し、続けている途中の待つ・歩くも切り上げる */
  clear(): void {
    if (this.#isPlayerTurn) {
      this.#queue = [];
      this.#runningFrames = this.#runningMovement()?.elapsed ?? null;
    }
  }

  /** 予定を実行し、起きたことの記録を返す。予定がなければ何もせずにnullを返す */
  run(): Footage | null {
    if (!this.canRun) {
      return null;
    }
    const start: BattleObservation = this.observe();
    this.#isPlayerTurn = false;
    this.#news = 'empty';
    while (!this.#isPlayerTurn && !this.isFinished) {
      this.#step();
    }
    return new Footage(start, this.observe(), this.#moments.slice());
  }

  /** 予定と、続けている途中の待つ・歩くをやめて、actionだけをすぐに実行する。選べる番でなければ何もせずにnullを返す */
  perform(action: ActionKind): Footage | null {
    this.clear();
    this.add(action);
    return this.run();
  }

  #step(): void {
    // プレイヤーの入力を反映する前の戦況で決めさせて、後出しにならないようにする
    const cpuView: BattleObservation = this.#battle.observe(CPU);
    const cpuChoice: Choice | null = this.#isAwaiting(CPU) ? chooseCpuAction(cpuView, this.#random) : null;
    if (cpuView.runningMovement !== null && shouldCpuCutShort(cpuView)) {
      this.#battle.resize(CPU, cpuView.runningMovement.elapsed);
    }
    if (this.#runningFrames !== null) {
      this.#battle.resize(PLAYER, this.#runningFrames);
      this.#runningFrames = null;
    }
    this.#battle.submit({
      ...(cpuChoice === null ? {} : { [CPU]: cpuChoice }),
      ...(this.#isAwaiting(PLAYER) ? { [PLAYER]: this.#takeNext() } : {}),
    });

    const sightedBefore: number = countSighted(this.observe());
    const events: readonly BattleEvent[] = this.#battle.step();
    this.#remember(events);
    this.#news = newsOf(events) ?? (countSighted(this.observe()) > sightedBefore ? 'sighted' : this.#news);
    this.#pauseIfNeeded();
  }

  #remember(events: readonly BattleEvent[]): void {
    const { frame, self, opponent }: BattleObservation = this.observe();
    this.#moments[frame] = { selfHp: self.hp, opponentHp: opponent.hp, events };
  }

  /** 動きを変えられる時に、考え直すきっかけがあるか予定が尽きていれば止める */
  #pauseIfNeeded(): void {
    const isFree: boolean = this.#isAwaiting(PLAYER);
    const running: RunningMovement | null = this.#runningMovement();
    this.#isPlayerTurn = this.#news === 'empty' ? isFree && this.#queue.length === 0 : isFree || running !== null;
  }

  #takeNext(): Choice {
    const [next, ...rest]: readonly Choice[] = this.#queue;
    if (next === undefined) {
      throw new Error('the plan is empty');
    }
    this.#queue = rest;
    return next;
  }

  #isAwaiting(id: FighterId): boolean {
    return this.#battle.awaiting().includes(id);
  }

  #runningMovement(): RunningMovement | null {
    return this.observe().runningMovement;
  }

  #effectiveRunningFrames(): number | null {
    return this.#runningFrames ?? this.#runningMovement()?.frames ?? null;
  }

  #editable(index: number): PlanItem | undefined {
    return this.#isPlayerTurn ? this.plan[index] : undefined;
  }

  #queueIndexOf(index: number): number {
    const position: number = this.#runningMovement() === null ? index : index - 1;
    // 負の番号を配列に渡すと、後ろから数えた別の予定を指してしまう
    return position < 0 ? this.#queue.length : position;
  }
}

/** 正体の見えている、相手の技の数 */
function countSighted({ opponent }: BattleObservation): number {
  return opponent.timeline.filter(
    (segment: TimelineSegment): boolean => segment.kind === 'action' && !isMovementKind(segment.action),
  ).length;
}

function defaultChoiceOf(action: ActionKind): Choice {
  return isMovementKind(action) ? { action, frames: DEFAULT_MOVEMENT_FRAMES } : { action };
}

function newsOf(events: readonly BattleEvent[]): PauseReason | null {
  const hitters: readonly FighterId[] = events
    .filter((event: BattleEvent): boolean => event.type === 'hit')
    .map((event: BattleEvent): FighterId => event.attacker);
  if (hitters.includes(CPU)) {
    return 'struck';
  }
  return hitters.includes(PLAYER) ? 'landed' : null;
}
