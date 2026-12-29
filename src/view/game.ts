import type { ActionKind, AttackKind, BattleEvent, BattleObservation, ForecastStep, HitEvent, Travel } from '../battle/index.ts';
import { Match, PLAYER, sceneOf } from '../match/index.ts';
import type { MatchUpdate, PlanItem, Reveal } from '../match/index.ts';
import { ActionPanel } from './action-panel.ts';
import { createElement } from './dom.ts';
import { createHelpDialog } from './help-dialog.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { ClashFocus, HitExplanation } from './hit-explanation.ts';
import { Hud } from './hud.ts';
import { describeOutcome, describeTravel, narrateEvents, narrateReveal, narrateWhiff } from './narration.ts';
import { PlanBar } from './plan-bar.ts';
import type { PlanView } from './plan-layout.ts';
import { StageView } from './stage-view.ts';
import type { Destination } from './stage-view.ts';
import { BAND_COLORS, BAND_LABELS } from './theme.ts';
import type { BandKind } from './theme.ts';
import { TimelineView } from './timeline-view.ts';

const FRAMES_PER_SECOND: number = 60;
/** 命中の瞬間に止める時間。大攻撃は長く止めて、一撃の重さを出す */
const HIT_STOP_MS: Readonly<Record<AttackKind, number>> = { small: 350, large: 800 };
/** 相手が先に動けるようになったときに止める時間 */
const OPPONENT_FREED_STOP_MS: number = 500;
/** 斬られた理由を、連打で読み飛ばさないように最低限見せる時間 */
const LESSON_MIN_MS: number = 700;
/** タブを離れて戻ったときに、溜まった時間を一気に進めないための上限 */
const MAX_DELTA_MS: number = 100;

/** 時間を止めて、隠れていた相手の動きを見せている途中 */
interface Replay {
  readonly reveal: Reveal;
  /** 相手をどの時刻まで見せたか。小数を含む */
  readonly cursor: number;
  readonly caption: string;
  /** 見せ終えてから伝えること */
  readonly update: MatchUpdate;
}

interface Speed {
  readonly label: string;
  readonly rate: number;
}

const SPEEDS: readonly Speed[] = [
  { label: '速さ：ゆっくり', rate: 0.4 },
  { label: '速さ：ふつう', rate: 1 },
];

export function mountGame(root: HTMLElement): void {
  new Game(root).start();
}

/** 入力待ち・進行・決着を切り替えながら、対戦と表示をつなぐ */
class Game {
  readonly #stage: StageView;
  readonly #timeline: TimelineView;
  readonly #hud: Hud;
  readonly #panel: ActionPanel;
  readonly #planBar: PlanBar;
  readonly #result: HTMLElement = createElement('div', 'result');
  readonly #resultText: HTMLElement = createElement('p', 'result__text');
  #match: Match = createMatch();
  /** 直す対象に選んでいる予定 */
  #selected: number | null = null;
  #speedIndex: number = 0;
  #frozenUntil: number = 0;
  /** 斬られた理由を見せて止まっている間の、見比べる行動。止まっていなければnull */
  #lessonFocus: ClashFocus | null = null;
  #replay: Replay | null = null;
  /** 相手が先に動けることを知らせて止まっているのは、この時刻まで */
  #opponentFreedUntil: number = 0;
  #lastTick: number = 0;

  constructor(root: HTMLElement) {
    const stageArea: HTMLElement = createElement('section', 'stage');
    const stageCanvas: HTMLCanvasElement = createElement('canvas', 'stage__canvas');
    const timelineArea: HTMLElement = createElement('section', 'timeline');
    const timelineCanvas: HTMLCanvasElement = createElement('canvas', 'timeline__canvas');
    const panelArea: HTMLElement = createElement('section', 'panel');
    stageArea.append(stageCanvas);
    timelineArea.append(createLegend(), timelineCanvas);
    root.append(stageArea, timelineArea, panelArea);

    this.#stage = new StageView(stageCanvas);
    this.#timeline = new TimelineView(timelineCanvas, {
      onSelect: (index: number | null): void => {
        this.#selected = index;
      },
      onStretch: (index: number, frames: number): void => this.#match.resize(index, frames),
    });
    this.#hud = new Hud(stageArea);
    this.#panel = new ActionPanel(panelArea, { onAdd: (kind: ActionKind): void => this.#add(kind) });
    this.#planBar = new PlanBar(stageArea, {
      onStretch: (delta: number): void => this.#stretchSelected(delta),
      onSwap: (offset: 1 | -1): void => this.#swapSelected(offset),
      onRemove: (): void => this.#removeSelected(),
      onRun: (): void => this.#run(),
    });
    stageArea.append(this.#createTools(root), this.#createResult());
    // 止まっている間は画面のどこを押しても再開だけを行い、下にあるボタンまで押してしまわないようにする
    root.addEventListener('click', (event: MouseEvent): void => this.#resumeBy(event), { capture: true });
    window.addEventListener('keydown', (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && !event.repeat) {
        this.#resumeBy(event);
      }
    });
    window.addEventListener('keydown', (event: KeyboardEvent): void => this.#editByKey(event));
  }

  start(): void {
    this.#restart();
    requestAnimationFrame((now: number): void => {
      this.#lastTick = now;
      this.#tick(now);
    });
  }

  #tick(now: number): void {
    const deltaMs: number = Math.min(MAX_DELTA_MS, now - this.#lastTick);
    this.#lastTick = now;
    this.#advance(now, deltaMs);
    this.#draw(now, deltaMs / 1000);
    requestAnimationFrame((next: number): void => this.#tick(next));
  }

  #advance(now: number, deltaMs: number): void {
    const frames: number = (deltaMs / 1000) * FRAMES_PER_SECOND * this.#speed.rate;
    if (this.#replay !== null) {
      this.#continueReplay(this.#replay, frames, now);
      return;
    }
    if (this.#isStopped(now)) {
      return;
    }
    const wasPlayerTurn: boolean = this.#match.isPlayerTurn;
    const update: MatchUpdate = this.#match.advance(frames);
    if (!wasPlayerTurn && this.#match.isPlayerTurn) {
      this.#beginPlanning();
    }
    if (update.reveal === null) {
      this.#present(update, now);
      return;
    }
    // 当たったことは、そこまでの動きを見せ終えてから伝える
    const caption: string = update.events.length > 0 ? '見えていなかった相手の動き' : narrateReveal(update.reveal);
    this.#hud.clearMessage();
    this.#replay = { reveal: update.reveal, cursor: update.reveal.from, caption, update };
  }

  /** 飛ばすと瞬間移動に見えるので、試合と同じ速さで、隠れていた分をすべて見せる */
  #continueReplay(replay: Replay, frames: number, now: number): void {
    const { reveal, cursor, caption, update }: Replay = replay;
    if (cursor + frames < reveal.to) {
      this.#replay = { ...replay, cursor: cursor + frames };
      return;
    }
    this.#replay = null;
    if (update.events.length === 0) {
      this.#hud.say(caption, now);
    }
    this.#present(update, now);
  }

  /** 止まったら、続けている途中の待つ・歩くなど、次に起きる予定をすぐ直せるように選んでおく */
  #beginPlanning(): void {
    this.#selected = this.#match.plan.length > 0 ? 0 : null;
  }

  #add(kind: ActionKind): void {
    this.#match.add(kind);
    this.#selected = this.#match.plan.length - 1;
  }

  #stretchSelected(delta: number): void {
    const item: PlanItem | undefined = this.#selectedItem();
    if (this.#selected !== null && item !== undefined && 'frames' in item.choice) {
      this.#match.resize(this.#selected, item.choice.frames + delta);
    }
  }

  #swapSelected(offset: 1 | -1): void {
    if (this.#selected !== null && this.#canSwap(offset)) {
      this.#match.swap(this.#selected, offset);
      this.#selected += offset;
    }
  }

  /** 続けて押せば全部外せるように、外したあとは隣の予定を選ぶ */
  #removeSelected(): void {
    if (this.#selected === null) {
      return;
    }
    this.#match.remove(this.#selected);
    const last: number = this.#match.plan.length - 1;
    this.#selected = last < 0 ? null : Math.min(this.#selected, last);
  }

  #run(): void {
    if (this.#isPlanning(performance.now()) && this.#match.canRun) {
      this.#hud.clearMessage();
      this.#match.run();
      this.#selected = null;
    }
  }

  #editByKey(event: KeyboardEvent): void {
    if (!this.#isPlanning(performance.now()) || document.querySelector('dialog[open]') !== null) {
      return;
    }
    const edits: Readonly<Record<string, () => void>> = {
      ArrowLeft: (): void => this.#stretchSelected(-1),
      ArrowRight: (): void => this.#stretchSelected(1),
      Backspace: (): void => this.#removeSelected(),
      Enter: (): void => this.#run(),
    };
    const edit: (() => void) | undefined = edits[event.key];
    if (edit === undefined || (event.key === 'Enter' && event.repeat)) {
      return;
    }
    // 直前に押したボタンに焦点が残っていて、Enterでもう一度押されてしまうのを防ぐ
    event.preventDefault();
    edit();
  }

  #selectedItem(): PlanItem | undefined {
    return this.#selected === null ? undefined : this.#match.plan[this.#selected];
  }

  /** 続けている途中のものは、もう始まっているので入れ替えられない */
  #canSwap(offset: 1 | -1): boolean {
    const plan: readonly PlanItem[] = this.#match.plan;
    return this.#selected !== null && this.#selectedItem()?.elapsed === null && plan[this.#selected + offset]?.elapsed === null;
  }

  #isPlanning(now: number): boolean {
    return this.#match.isPlayerTurn && !this.#match.isFinished && !this.#isStopped(now);
  }

  #present({ events, whiff, opponentFreed }: MatchUpdate, now: number): void {
    if (opponentFreed !== null) {
      this.#opponentFreedUntil = now + OPPONENT_FREED_STOP_MS;
      this.#frozenUntil = Math.max(this.#frozenUntil, this.#opponentFreedUntil);
    }
    if (whiff !== null) {
      this.#hud.say(narrateWhiff(whiff), now);
    }
    const message: string | null = narrateEvents(events, PLAYER);
    const explanation: HitExplanation | null = explainSufferedHit(events, this.#match.observe(), PLAYER);
    if (message !== null && explanation !== null) {
      this.#lessonFocus = explanation.focus;
      this.#hud.showLesson(message, explanation.reason);
      this.#frozenUntil = now + LESSON_MIN_MS;
    } else if (message !== null) {
      this.#hud.say(message, now);
    }
    const hits: readonly HitEvent[] = events.filter((event: BattleEvent): event is HitEvent => event.type === 'hit');
    for (const hit of hits) {
      this.#stage.showHit(hit.attacker === PLAYER ? 'cpu' : 'player', hit.damage, now);
      this.#frozenUntil = Math.max(this.#frozenUntil, now + HIT_STOP_MS[hit.move]);
    }
  }

  #isStopped(now: number): boolean {
    return now < this.#frozenUntil || this.#lessonFocus !== null || this.#replay !== null;
  }

  /** 理由を見せて止まっていれば再開する。連打で読み飛ばさないよう、命中の演出が終わるまでは受け付けない */
  #resumeBy(event: Event): void {
    if (this.#lessonFocus === null || document.querySelector('dialog[open]') !== null) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (performance.now() >= this.#frozenUntil) {
      this.#endLesson();
    }
  }

  #endLesson(): void {
    this.#lessonFocus = null;
    this.#hud.hideLesson();
  }

  #draw(now: number, deltaSeconds: number): void {
    const isPlanning: boolean = this.#isPlanning(now);
    const replay: Replay | null = this.#replay;
    const observation: BattleObservation =
      replay === null ? this.#match.observe() : sceneOf(replay.reveal, Math.floor(replay.cursor));
    const time: number = replay === null ? this.#match.time : observation.frame;
    const opponentTime: number = replay?.cursor ?? time;
    const plan: PlanView | null = isPlanning
      ? { items: this.#match.plan, steps: this.#match.forecast(), selected: this.#selected }
      : null;
    const plannedAttack: ForecastStep | null = plan?.steps.find(({ attack }: ForecastStep): boolean => attack !== null) ?? null;
    this.#panel.update(isPlanning, (kind: ActionKind) => this.#match.forecastAdding(kind));
    this.#planBar.update({
      item: isPlanning ? (this.#selectedItem() ?? null) : null,
      canMoveEarlier: this.#canSwap(-1),
      canMoveLater: this.#canSwap(1),
      canRun: isPlanning && this.#match.canRun,
    });
    this.#stage.draw({
      observation, time, opponentTime, plannedAttack, destinations: isPlanning ? this.#destinations() : [], now, deltaSeconds,
    });
    this.#timeline.draw({
      observation, time, plan, focus: this.#lessonFocus, replayedUntil: replay?.cursor ?? null, deltaSeconds,
    });
    this.#hud.update({ observation, isPlayerTurn: this.#match.isPlayerTurn, stopCaption: this.#stopCaption(now), now });
    this.#hud.setLessonDismissible(now >= this.#frozenUntil);
    this.#showResult(observation, now);
  }

  #destinations(): readonly Destination[] {
    const plan: readonly PlanItem[] = this.#match.plan;
    return this.#match.travels().flatMap((travel: Travel | null, index: number): readonly Destination[] => {
      const item: PlanItem | undefined = plan[index];
      if (travel === null || item === undefined) {
        return [];
      }
      const isSelected: boolean = index === this.#selected;
      return [{ travel, caption: isSelected ? describeTravel(item.choice.action, travel, item.elapsed !== null) : null }];
    });
  }

  #stopCaption(now: number): string | null {
    if (this.#replay !== null) {
      return this.#replay.caption;
    }
    return now < this.#opponentFreedUntil ? '相手が先に動ける' : null;
  }

  #showResult(observation: BattleObservation, now: number): void {
    const isVisible: boolean = observation.outcome !== null && !this.#isStopped(now);
    if (observation.outcome !== null) {
      this.#resultText.textContent = describeOutcome(observation.outcome, PLAYER);
    }
    this.#result.hidden = !isVisible;
  }

  get #speed(): Speed {
    return SPEEDS[this.#speedIndex] as Speed;
  }

  #restart(): void {
    this.#match = createMatch();
    this.#selected = null;
    this.#replay = null;
    this.#opponentFreedUntil = 0;
    this.#frozenUntil = 0;
    this.#stage.reset();
    this.#hud.clearMessage();
    this.#endLesson();
  }

  #createTools(root: HTMLElement): HTMLElement {
    const tools: HTMLElement = createElement('div', 'tools');
    const speedButton: HTMLButtonElement = createElement('button', 'tools__button', this.#speed.label);
    const restartButton: HTMLButtonElement = createElement('button', 'tools__button', 'やり直す');
    const helpButton: HTMLButtonElement = createElement('button', 'tools__button', '遊び方');
    const help: HTMLDialogElement = createHelpDialog();
    root.append(help);
    speedButton.addEventListener('click', (): void => {
      this.#speedIndex = (this.#speedIndex + 1) % SPEEDS.length;
      speedButton.textContent = this.#speed.label;
    });
    restartButton.addEventListener('click', (): void => this.#restart());
    helpButton.addEventListener('click', (): void => help.showModal());
    tools.append(speedButton, restartButton, helpButton);
    return tools;
  }

  #createResult(): HTMLElement {
    const retry: HTMLButtonElement = createElement('button', 'result__retry', 'もう一回');
    retry.addEventListener('click', (): void => this.#restart());
    this.#result.append(this.#resultText, retry);
    this.#result.hidden = true;
    return this.#result;
  }
}

function createMatch(): Match {
  return new Match((): number => Math.random());
}

function createLegend(): HTMLElement {
  const legend: HTMLElement = createElement('ul', 'legend');
  for (const kind of Object.keys(BAND_LABELS) as BandKind[]) {
    const item: HTMLElement = createElement('li', 'legend__item', kind === 'hidden' ? 'まだ見えない' : BAND_LABELS[kind]);
    item.style.setProperty('--band', BAND_COLORS[kind]);
    legend.append(item);
  }
  return legend;
}
