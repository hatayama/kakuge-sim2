import type { ActionKind, AttackKind, BattleEvent, BattleObservation, HitEvent } from '../battle/index.ts';
import { Match, PLAYER } from '../match/index.ts';
import { ActionPanel } from './action-panel.ts';
import { createElement } from './dom.ts';
import { createHelpDialog } from './help-dialog.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { ClashFocus, HitExplanation } from './hit-explanation.ts';
import { Hud } from './hud.ts';
import { describeOutcome, narrateEvents } from './narration.ts';
import { StageView } from './stage-view.ts';
import { BAND_COLORS, BAND_LABELS } from './theme.ts';
import type { BandKind } from './theme.ts';
import { TimelineView } from './timeline-view.ts';

const FRAMES_PER_SECOND: number = 60;
/** 命中の瞬間に止める時間。大攻撃は長く止めて、一撃の重さを出す */
const HIT_STOP_MS: Readonly<Record<AttackKind, number>> = { small: 350, large: 800 };
/** 斬られた理由を、連打で読み飛ばさないように最低限見せる時間 */
const LESSON_MIN_MS: number = 700;
/** タブを離れて戻ったときに、溜まった時間を一気に進めないための上限 */
const MAX_DELTA_MS: number = 100;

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
  readonly #result: HTMLElement = createElement('div', 'result');
  readonly #resultText: HTMLElement = createElement('p', 'result__text');
  #match: Match = createMatch();
  #speedIndex: number = 0;
  #frozenUntil: number = 0;
  /** 斬られた理由を見せて止まっている間の、見比べる行動。止まっていなければnull */
  #lessonFocus: ClashFocus | null = null;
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
    this.#timeline = new TimelineView(timelineCanvas);
    this.#hud = new Hud(stageArea);
    this.#panel = new ActionPanel(panelArea, { onChoose: (kind: ActionKind): void => this.#choose(kind) });
    stageArea.append(this.#createTools(root), this.#createResult());
    // 止まっている間は画面のどこを押しても再開だけを行い、下にあるボタンまで押してしまわないようにする
    root.addEventListener('click', (event: MouseEvent): void => this.#resumeBy(event), { capture: true });
    window.addEventListener('keydown', (event: KeyboardEvent): void => {
      if (event.key === 'Enter' && !event.repeat) {
        this.#resumeBy(event);
      }
    });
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
    if (this.#isStopped(now)) {
      return;
    }
    const frames: number = (deltaMs / 1000) * FRAMES_PER_SECOND * this.#speed.rate;
    this.#present(this.#match.advance(frames), now);
  }

  #choose(kind: ActionKind): void {
    this.#hud.clearMessage();
    this.#match.choose(kind);
  }

  #present(events: readonly BattleEvent[], now: number): void {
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
    return now < this.#frozenUntil || this.#lessonFocus !== null;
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
    const observation: BattleObservation = this.#match.observe();
    this.#panel.update(observation, this.#match.isPlayerTurn && !this.#isStopped(now));
    const time: number = this.#match.time;
    const preview: ActionKind | null = this.#panel.preview;
    this.#stage.draw({ observation, time, preview, now, deltaSeconds });
    this.#timeline.draw({ observation, time, preview, focus: this.#lessonFocus });
    this.#hud.update(observation, now);
    this.#hud.setLessonDismissible(now >= this.#frozenUntil);
    this.#showResult(observation, now);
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
