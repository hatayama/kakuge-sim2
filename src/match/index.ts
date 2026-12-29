import { Battle, MAX_MOVEMENT_FRAMES, isAttack, isMovement, isMovementKind } from '../battle/index.ts';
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
import { countSighted, revealBetween, whiffOf } from './reveal.ts';
import type { Reveal, Swing, Whiff } from './reveal.ts';

export { sceneOf } from './reveal.ts';
export type { Reveal, Whiff } from './reveal.ts';

export const PLAYER: FighterId = 'p1';
const CPU: FighterId = 'p2';
/** 予定に置いた直後の、待つ・歩くの長さ */
export const DEFAULT_MOVEMENT_FRAMES: number = 10;

/** 時間が止まって、予定を組み直せるようになった理由 */
export type PauseReason = 'empty' | 'sighted' | 'landed' | 'struck';

/** 時間を進めて分かったこと */
export interface MatchUpdate {
  readonly events: readonly BattleEvent[];
  /** 隠れていた相手の動きが明らかになったときだけ持つ */
  readonly reveal: Reveal | null;
  /** 自分の攻撃が届かなかったと分かったときだけ持つ。相手が見えてから伝えるので、振った瞬間より遅れる */
  readonly whiff: Whiff | null;
  /** プレイヤーがまだ動けないうちに、相手が動けるようになったときだけ持つ、終わったばかりの相手の行動。見えていない間は知らせない */
  readonly opponentFreed: TimelineSegment | null;
}

const NOTHING_HAPPENED: MatchUpdate = { events: [], reveal: null, whiff: null, opponentFreed: null };

/** 予定の1つ。先頭には、続けている途中の待つ・歩くが入ることがある */
export interface PlanItem {
  readonly choice: Choice;
  /** 続けている途中なら、すでに過ぎた長さ。まだ始まっていなければnull */
  readonly elapsed: number | null;
}

/**
 * プレイヤーとCPUの1試合。
 *
 * 使い方: isPlayerTurnの間はadd()などで予定を組み、run()で実行する。それ以外はadvance()で時間を進める。
 * 予定が尽きるか、相手の技が見えるか、斬り合いが起きると、次に動きを変えられる時に止まってisPlayerTurnに戻る。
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
  /** 当たったか外れたかが、まだ分かっていない自分の攻撃 */
  #swing: Swing | null = null;
  /** 1フレームに満たない、まだ進めていない時間 */
  #pendingFrames: number = 0;

  constructor(random: () => number) {
    this.#random = random;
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

  /** 描画用の時刻（フレーム）。進行中は、次のフレームまでの途中経過を含む */
  get time(): number {
    return this.observe().frame + this.#pendingFrames;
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

  /** 予定を実行に移す。予定がなければ何もしない */
  run(): void {
    if (this.canRun) {
      this.#isPlayerTurn = false;
      this.#news = 'empty';
    }
  }

  /**
   * 時間を進め、分かったことを返す。
   * プレイヤーの番になるか、何かが起きたフレームで止まり、余った時間は捨てる。
   */
  advance(frames: number): MatchUpdate {
    this.#pendingFrames += frames;
    while (this.#pendingFrames >= 1 && !this.#isPlayerTurn && !this.isFinished) {
      this.#pendingFrames--;
      const update: MatchUpdate = this.#step();
      if (hasNews(update)) {
        this.#pendingFrames = 0;
        return update;
      }
    }
    if (this.#isPlayerTurn || this.isFinished) {
      this.#pendingFrames = 0;
    }
    return NOTHING_HAPPENED;
  }

  #step(): MatchUpdate {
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

    const before: BattleObservation = this.observe();
    const events: readonly BattleEvent[] = this.#battle.step();
    const after: BattleObservation = this.observe();
    this.#news = newsOf(events) ?? (countSighted(after) > countSighted(before) ? 'sighted' : this.#news);
    this.#pauseIfNeeded();
    return {
      events,
      reveal: revealBetween(before, after, events),
      whiff: this.#settleSwing(events, after),
      opponentFreed: this.#isPlayerTurn ? null : justFreed(after),
    };
  }

  /** 当たる・避けられる・潰されるのどれでもなく終わった攻撃を、相手が見えた時点で空振りとみなす */
  #settleSwing(events: readonly BattleEvent[], after: BattleObservation): Whiff | null {
    if (events.length > 0) {
      this.#swing = null;
    }
    const whiff: Whiff | null = this.#swing === null ? null : whiffOf(this.#swing, after);
    if (whiff !== null) {
      this.#swing = null;
    }
    return whiff;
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
    if (isAttack(next.action)) {
      this.#swing = { move: next.action, startFrame: this.#battle.observe(PLAYER).frame };
    }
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

function hasNews({ events, reveal, whiff, opponentFreed }: MatchUpdate): boolean {
  return events.length > 0 || reveal !== null || whiff !== null || opponentFreed !== null;
}

/** 動けるようになったと確実に分かる相手が、直前までしていたこと */
function justFreed({ opponent, outcome }: BattleObservation): TimelineSegment | null {
  return opponent.isChoosing && outcome === null ? (opponent.timeline.at(-1) ?? null) : null;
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
