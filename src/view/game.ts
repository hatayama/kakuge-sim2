import type { ActionKind, AttackKind, BattleEvent, BattleObservation, ForecastStep, HitEvent, Travel } from '../battle/index.ts';
import { Match, PLAYER } from '../match/index.ts';
import type { Footage, News, PlanItem } from '../match/index.ts';
import { ActionPanel } from './action-panel.ts';
import { summarizeDefeat } from './defeat-summary.ts';
import type { SufferedHit } from './defeat-summary.ts';
import { createElement } from './dom.ts';
import { createHelpDialog } from './help-dialog.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { ClashFocus, HitExplanation } from './hit-explanation.ts';
import { Hud } from './hud.ts';
import { describeOutcome, describeTravel, narrateEvents, narratePassing, narrateWhiff } from './narration.ts';
import { PlanBar } from './plan-bar.ts';
import type { PlanView } from './plan-layout.ts';
import { ResultPanel } from './result-panel.ts';
import { StageView } from './stage-view.ts';
import type { Destination } from './stage-view.ts';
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

/** 実行した結果を流している途中 */
interface Playback {
  readonly footage: Footage;
  /** どの時刻まで流したか。小数を含む */
  readonly cursor: number;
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
  readonly #result: ResultPanel = new ResultPanel((): void => this.#restart());
  #match: Match = createMatch();
  /** 直す対象に選んでいる予定 */
  #selected: number | null = null;
  #speedIndex: number = 0;
  #frozenUntil: number = 0;
  /** 斬られた理由を見せて止まっている間の、見比べる行動。止まっていなければnull */
  #lessonFocus: ClashFocus | null = null;
  #playback: Playback | null = null;
  /** この試合で自分が斬られた記録 */
  #sufferedHits: readonly SufferedHit[] = [];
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
    stageArea.append(this.#createTools(root), this.#result.element);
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
    if (this.#playback === null || this.#isStopped(now)) {
      return;
    }
    const { footage, cursor }: Playback = this.#playback;
    const goal: number = Math.min(footage.to, cursor + (deltaMs / 1000) * FRAMES_PER_SECOND * this.#speed.rate);
    for (let frame: number = Math.floor(cursor) + 1; frame <= goal; frame++) {
      this.#present(footage, frame, now);
      if (this.#isStopped(now)) {
        this.#playUntil(footage, frame);
        return;
      }
    }
    this.#playUntil(footage, goal);
  }

  /** 流し終えたら、次の予定を組む番になる */
  #playUntil(footage: Footage, cursor: number): void {
    this.#playback = cursor < footage.to ? { footage, cursor } : null;
    if (this.#playback === null) {
      this.#beginPlanning();
    }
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
      const footage: Footage | null = this.#match.run();
      this.#playback = footage === null ? null : { footage, cursor: footage.from };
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
    return this.#playback === null && !this.#match.isFinished && !this.#isStopped(now);
  }

  /** その時刻に起きたことを伝え、斬り合いなら時間を止める */
  #present(footage: Footage, frame: number, now: number): void {
    const { events, whiff }: News = footage.newsAt(frame);
    const scene: BattleObservation = footage.sceneAt(frame);
    const passing: string | null = narratePassing(footage.sceneAt(frame - 1), scene);
    if (passing !== null) {
      this.#hud.say(passing, now);
    }
    if (whiff !== null) {
      this.#hud.say(narrateWhiff(whiff), now);
    }
    const message: string | null = narrateEvents(events, PLAYER);
    const explanation: HitExplanation | null = explainSufferedHit(events, scene, PLAYER);
    if (message !== null && explanation !== null) {
      this.#lessonFocus = explanation.focus;
      this.#hud.showLesson(message, explanation.reason);
      this.#frozenUntil = now + LESSON_MIN_MS;
    } else if (message !== null) {
      this.#hud.say(message, now);
    }
    const hits: readonly HitEvent[] = events.filter((event: BattleEvent): event is HitEvent => event.type === 'hit');
    const lost: number = footage.sceneAt(frame - 1).self.hp - scene.self.hp;
    for (const hit of hits) {
      if (hit.attacker !== PLAYER) {
        this.#sufferedHits = [...this.#sufferedHits, { hit, lost, isTrade: hits.length > 1 }];
      }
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
    const isPlanning: boolean = this.#isPlanning(now);
    const playback: Playback | null = this.#playback;
    const observation: BattleObservation =
      playback === null ? this.#match.observe() : playback.footage.sceneAt(Math.floor(playback.cursor));
    const time: number = playback?.cursor ?? observation.frame;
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
      observation, time, plannedAttack, destinations: isPlanning ? this.#destinations() : [], now, deltaSeconds,
    });
    this.#timeline.draw({
      observation, time, plan, focus: this.#lessonFocus, deltaSeconds,
    });
    const isRewound: boolean = playback !== null && playback.cursor < playback.footage.startedAt;
    this.#hud.update({ observation, isPlayerTurn: isPlanning, rewindCaption: isRewound ? '相手が動き出した所から再生' : null, now });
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

  #showResult({ outcome }: BattleObservation, now: number): void {
    if (outcome === null || this.#isStopped(now)) {
      this.#result.hide();
      return;
    }
    const hasWon: boolean = outcome.winner === PLAYER;
    this.#result.show(describeOutcome(outcome, PLAYER), hasWon ? null : summarizeDefeat(this.#sufferedHits));
  }

  get #speed(): Speed {
    return SPEEDS[this.#speedIndex] as Speed;
  }

  #restart(): void {
    this.#match = createMatch();
    this.#selected = null;
    this.#playback = null;
    this.#sufferedHits = [];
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
