import { Arena, FIGHTER_IDS, opponentOf } from './arena.ts';
import type { BattleEvent, FighterId, Outcome } from './arena.ts';
import { Fighter } from './fighter.ts';
import type { ActionSegment, Direction, RunningMovement, Stance, StunSegment, TurnSegment } from './fighter.ts';
import { foresee, foreseeRunning } from './forecast.ts';
import type { ForecastStep, Travel } from './forecast.ts';
import { glimpseOf } from './glimpse.ts';
import type { Glimpse } from './glimpse.ts';
import {
  ATTACK_KINDS,
  DEFAULT_HP,
  DEFAULT_START_DISTANCE,
  MOVEMENT_RECOVERY,
  REACTION_FRAMES,
  isMovementKind,
} from './moves.ts';
import type { AttackKind, Choice } from './moves.ts';
import type { Opening } from './risk.ts';

export type BattlePhase = 'awaitingInput' | 'running' | 'finished';

/** まだ見えていない間の相手。続けて何をしたかも、もう終わったかも分からない */
export interface HiddenSegment {
  readonly kind: 'hidden';
  readonly startFrame: number;
}

export type TimelineSegment = ActionSegment | StunSegment | TurnSegment | HiddenSegment;

export interface FighterObservation {
  readonly position: number;
  readonly facing: Direction;
  readonly hp: number;
  /** 硬直が解けて、行動を選べる状態か。相手については、確実に分かるときだけtrue */
  readonly isChoosing: boolean;
  /** 古い順。isChoosingでなければ、最後の要素が今の行動 */
  readonly timeline: readonly TimelineSegment[];
  /** 添字の時刻の立ち位置。相手については、分かっている時刻までしかない */
  readonly path: readonly Stance[];
}

/** 片方の立場から見える戦況。隠れている情報は含まない */
export interface BattleObservation {
  readonly frame: number;
  readonly self: FighterObservation;
  readonly opponent: FighterObservation;
  readonly distance: number;
  /** 自分が今続けていて、まだ長さを変えられる待つ・歩く。なければnull */
  readonly runningMovement: RunningMovement | null;
  /** 今すぐ（待つ・歩くの途中なら切り上げて）出せば、見えている隙に必ず当たる攻撃 */
  readonly sureHits: readonly AttackKind[];
  readonly outcome: Outcome | null;
}

export interface BattleSetup {
  readonly positions?: Readonly<Record<FighterId, number>>;
  readonly hp?: number;
}

/**
 * 1試合の進行役。
 *
 * 使い方: phaseがawaitingInputなら、awaiting()の全員分の行動をsubmit()へ渡す。
 * runningの間はstep()で1フレームずつ進める。待つ・歩くの途中なら、resize()で長さを変えられる。
 * 表示やCPUの判断には、observe()とforecast()の結果だけを使う。
 */
export class Battle {
  readonly #arena: Arena;

  constructor(setup: BattleSetup = {}) {
    const positions: Readonly<Record<FighterId, number>> = setup.positions ?? {
      p1: -DEFAULT_START_DISTANCE / 2,
      p2: DEFAULT_START_DISTANCE / 2,
    };
    const hp: number = setup.hp ?? DEFAULT_HP;
    this.#arena = new Arena({ p1: new Fighter(positions.p1, 1, hp), p2: new Fighter(positions.p2, -1, hp) }, 0);
  }

  get phase(): BattlePhase {
    if (this.#arena.outcome !== null) {
      return 'finished';
    }
    return this.awaiting().length > 0 ? 'awaitingInput' : 'running';
  }

  /** 硬直が解けて、行動を選ぶ必要がある側 */
  awaiting(): readonly FighterId[] {
    if (this.#arena.outcome !== null) {
      return [];
    }
    return FIGHTER_IDS.filter((id: FighterId): boolean => this.#arena.fighter(id).current === null);
  }

  /**
   * 選ばれた行動を同時に始める。
   * 片方だけ先に受け付けると後出しができてしまうため、awaiting()の全員分をまとめて渡す必要がある。
   */
  submit(choices: Readonly<Partial<Record<FighterId, Choice>>>): void {
    const awaiting: readonly FighterId[] = this.awaiting();
    for (const id of FIGHTER_IDS) {
      if (awaiting.includes(id) !== (choices[id] !== undefined)) {
        throw new Error(`choices must cover exactly the awaiting fighters: ${awaiting.join(', ')}`);
      }
    }
    for (const id of awaiting) {
      this.#arena.begin(id, choices[id] as Choice);
    }
  }

  /** 途中の待つ・歩くを、始めから数えてframesフレームの長さに変える。過ぎた長さより短くはできない */
  resize(id: FighterId, frames: number): void {
    this.#arena.fighter(id).resizeMovement(frames, this.#arena.frame);
  }

  /** 1フレーム進め、そのフレームに起きたことを返す */
  step(): readonly BattleEvent[] {
    if (this.phase !== 'running') {
      throw new Error(`cannot step while ${this.phase}`);
    }
    return this.#arena.step();
  }

  /** idの側から見える戦況を返す */
  observe(id: FighterId): BattleObservation {
    const self: FighterObservation = this.#observeOpenly(id);
    const opponent: FighterObservation = this.#observeAsOpponent(opponentOf(id));
    return {
      frame: this.#arena.frame,
      self,
      opponent,
      distance: Math.abs(opponent.position - self.position),
      runningMovement: this.#runningMovementOf(id),
      sureHits: this.#sureHitsOf(id),
      outcome: this.#arena.outcome,
    };
  }

  /**
   * 今の行動のあとにplanを順に実行した場合の見込み。idの側から見えている情報だけで調べる。
   * 待つ・歩くの途中なら、runningFramesの長さに変えてから続けるものとする。
   */
  forecast(id: FighterId, plan: readonly Choice[], runningFrames: number | null = null): readonly ForecastStep[] {
    const opponentId: FighterId = opponentOf(id);
    const hiddenOpening: Opening | null = this.#isNowHidden(opponentId) ? this.#hiddenOpeningOf(opponentId) : null;
    return foresee(this.#imagine(id, runningFrames), id, plan, hiddenOpening);
  }

  /** 続けている途中の歩きをrunningFramesの長さにした場合に、このあとどこまで行くか。歩いていなければnull */
  forecastRunning(id: FighterId, runningFrames: number): Travel | null {
    return this.#runningMovementOf(id) === null ? null : foreseeRunning(this.#imagine(id, runningFrames), id);
  }

  /** idの側から見えている情報だけで作った、試すための写し */
  #imagine(id: FighterId, runningFrames: number | null): Arena {
    const opponentId: FighterId = opponentOf(id);
    const arena: Arena = this.#arena.imagine(id, this.#isNowHidden(opponentId) ? this.#lastSeenStanceOf(opponentId) : null);
    if (runningFrames !== null) {
      arena.fighter(id).resizeMovement(runningFrames, arena.frame);
    }
    return arena;
  }

  #runningMovementOf(id: FighterId): RunningMovement | null {
    return this.#arena.outcome === null ? this.#arena.fighter(id).runningMovementAt(this.#arena.frame) : null;
  }

  #sureHitsOf(id: FighterId): readonly AttackKind[] {
    const running: RunningMovement | null = this.#runningMovementOf(id);
    const canDecide: boolean = running !== null || this.awaiting().includes(id);
    if (!canDecide || this.#isNowHidden(opponentOf(id))) {
      return [];
    }
    const runningFrames: number | null = running === null ? null : Math.max(1, running.elapsed);
    return ATTACK_KINDS.filter(
      (action: AttackKind): boolean => this.forecast(id, [{ action }], runningFrames)[0]?.attack?.isSure ?? false,
    );
  }

  #observeOpenly(id: FighterId): FighterObservation {
    const fighter: Fighter = this.#arena.fighter(id);
    return {
      position: fighter.position,
      facing: fighter.facing,
      hp: fighter.hp,
      isChoosing: fighter.current === null,
      timeline: fighter.segments,
      path: fighter.pathUntil(this.#arena.frame),
    };
  }

  #observeAsOpponent(id: FighterId): FighterObservation {
    const open: FighterObservation = this.#observeOpenly(id);
    if (!this.#isNowHidden(id)) {
      return open;
    }
    const { timeline, knownUntil }: Glimpse = this.#glimpseAt(id);
    // 位置の変化や、行動が終わったことだけでも正体の見当がつくため、見えなくなる直前の姿を見せる
    return {
      ...open,
      ...this.#lastSeenStanceOf(id),
      isChoosing: false,
      timeline: [...timeline, { kind: 'hidden', startFrame: knownUntil }],
      path: this.#arena.fighter(id).pathUntil(knownUntil),
    };
  }

  /** 相手から見て、今どうしているかが分からないか */
  #isNowHidden(id: FighterId): boolean {
    if (this.#arena.outcome !== null) {
      return false;
    }
    const { knownUntil }: Glimpse = this.#glimpseAt(id);
    const hasJustBegun: boolean = this.#arena.fighter(id).current?.startFrame === this.#arena.frame;
    return knownUntil < this.#arena.frame || (knownUntil === this.#arena.frame && hasJustBegun);
  }

  #lastSeenStanceOf(id: FighterId): Stance {
    return this.#arena.fighter(id).stanceAt(this.#glimpseAt(id).knownUntil);
  }

  /** 隠れている相手が次に行動を選べた、最も早い場面 */
  #hiddenOpeningOf(id: FighterId): Opening {
    const { knownUntil, runningMovement }: Glimpse = this.#glimpseAt(id);
    const { position }: Stance = this.#lastSeenStanceOf(id);
    if (runningMovement === null || !isMovementKind(runningMovement.action)) {
      return { frame: knownUntil, position, runningMovement: null };
    }
    return { frame: knownUntil + MOVEMENT_RECOVERY, position, runningMovement: runningMovement.action };
  }

  /** 攻撃が当たると、そこまでの動きはすべて明らかになる */
  #glimpseAt(id: FighterId): Glimpse {
    const seenUntil: number = Math.max(this.#arena.frame - REACTION_FRAMES, this.#arena.lastHitFrame);
    return glimpseOf(this.#arena.fighter(id).segments, seenUntil);
  }
}
