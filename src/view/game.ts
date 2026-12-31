import { adviseNext, findWinningMatch } from '../coach/index.ts';
import type { Advice } from '../coach/index.ts';
import { TURN_FRAMES, isMovementKind } from '../battle/index.ts';
import type { ActionKind, AttackKind, BattleEvent, BattleObservation, ForecastStep, HitEvent, Travel } from '../battle/index.ts';
import { DEFAULT_TIMING, Match, PLAYER } from '../match/index.ts';
import type { Footage, News, PlanItem, Timing } from '../match/index.ts';
import { ActionPanel } from './action-panel.ts';
import { summarizeDefeat } from './defeat-summary.ts';
import type { SufferedHit } from './defeat-summary.ts';
import { DemoPacer } from './demo-pacer.ts';
import { createElement, isDialogOpen } from './dom.ts';
import { explainSufferedHit } from './hit-explanation.ts';
import type { ClashFocus, HitExplanation } from './hit-explanation.ts';
import { Hud } from './hud.ts';
import type { Caption } from './hud.ts';
import { describeAdvice, describeDelay, describeOpponent, describeOutcome, describePending, describeTravel, narrateEvents, narratePassing, narrateWhiff } from './narration.ts';
import { PlanBar } from './plan-bar.ts';
import type { PlanView } from './plan-layout.ts';
import { ResultPanel } from './result-panel.ts';
import { loadSettings, saveSettings } from './settings.ts';
import type { Settings } from './settings.ts';
import { StageView } from './stage-view.ts';
import type { Destination } from './stage-view.ts';
import { BAND_COLORS, BAND_LABELS } from './theme.ts';
import type { BandKind } from './theme.ts';
import { TimelineView } from './timeline-view.ts';
import type { DelayView } from './timeline-view.ts';
import { TimingDials } from './timing-dials.ts';
import { Toolbar } from './toolbar.ts';

const FRAMES_PER_SECOND: number = 60;
/** 命中の瞬間に止める時間。大攻撃は長く止めて、一撃の重さを出す */
const HIT_STOP_MS: Readonly<Record<AttackKind, number>> = { small: 350, large: 800 };
/** 斬られた理由を、連打で読み飛ばさないように最低限見せる時間 */
const LESSON_MIN_MS: number = 700;
/** お手本の間、斬られた理由を見せておく時間 */
const DEMO_LESSON_MS: number = 3000;
/** タブを離れて戻ったときに、溜まった時間を一気に進めないための上限 */
const MAX_DELTA_MS: number = 100;

/** 実行した結果を流している途中 */
interface Playback {
  readonly footage: Footage;
  /** どの時刻まで流したか。小数を含む */
  readonly cursor: number;
}

/** 1秒の動きを、何秒分ずつ進めるか */
const SLOW_RATE: number = 0.4;
const NORMAL_RATE: number = 1;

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
  readonly #dials: TimingDials;
  readonly #toolbar: Toolbar;
  readonly #result: ResultPanel = new ResultPanel({
    onRetry: (): void => this.#restart(),
    onDemo: (): void => this.#startDemo(),
  });
  #settings: Settings = loadSettings();
  #match: Match = new Match((): number => Math.random());
  /** 直す対象に選んでいる予定 */
  #selected: number | null = null;
  /** 押してすぐ始まった、今流している行動 */
  #performed: ActionKind | null = null;
  /** 次に押す行動の、時間の決め方 */
  #timing: Timing = DEFAULT_TIMING;
  /** お手本を見せている間だけある */
  #demo: DemoPacer | null = null;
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
    this.#panel = new ActionPanel(panelArea, { onChoose: (kind: ActionKind): void => this.#choose(kind) });
    this.#planBar = new PlanBar(stageArea, {
      onStretch: (delta: number): void => this.#stretchSelected(delta),
      onSwap: (offset: 1 | -1): void => this.#swapSelected(offset),
      onRemove: (): void => this.#removeSelected(),
      onRun: (): void => this.#run(),
    });
    this.#dials = new TimingDials(stageArea, (step: (timing: Timing) => Timing): void => {
      this.#timing = step(this.#timing);
      this.#promptFirstAction();
    });
    this.#toolbar = new Toolbar(stageArea, root, this.#settings, {
      onDemo: (): void => this.#startDemo(),
      onRestart: (): void => this.#restart(),
      onSettingsChange: (settings: Settings): void => this.#applySettings(settings),
    });
    stageArea.append(this.#result.element);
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
    this.#advanceDemo(now);
    this.#draw(now, deltaMs / 1000);
    requestAnimationFrame((next: number): void => this.#tick(next));
  }

  #advance(now: number, deltaMs: number): void {
    if (this.#playback === null || this.#isStopped(now)) {
      return;
    }
    const { footage, cursor }: Playback = this.#playback;
    const goal: number = Math.min(footage.to, cursor + (deltaMs / 1000) * FRAMES_PER_SECOND * (this.#settings.isFast ? NORMAL_RATE : SLOW_RATE));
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

  /** おすすめの行動を、理由を読める間を取りながら続ける */
  #advanceDemo(now: number): void {
    if (this.#demo === null || isDialogOpen()) {
      return;
    }
    if (this.#lessonFocus !== null && now >= this.#frozenUntil + DEMO_LESSON_MS) {
      this.#endLesson();
    }
    if (!this.#isPlanning(now)) {
      return;
    }
    const advice: Advice = adviseNext(this.#match);
    if (this.#demo.isReady(advice.reason, now)) {
      this.#perform(advice.action, DEFAULT_TIMING);
    }
    // 動き始めても、起きたことの一言に替わるまでは理由を残す
    this.#hud.say(describeAdvice(advice), now);
  }

  /** 止まったら、続けている途中の待つ・歩くなど、次に起きる予定をすぐ直せるように選んでおく */
  #beginPlanning(): void {
    this.#performed = null;
    this.#selected = !this.#isInstant && this.#match.plan.length > 0 ? 0 : null;
    const pending: ActionKind | null = this.#match.pendingAction;
    if (this.#isInstant && pending !== null && !this.#match.isFinished) {
      this.#hud.prompt(describePending(pending, this.#match.pauseReason));
    }
  }

  /** 押した行動をすぐに始めるか。お手本は、設定に関わらずこちらで見せる */
  get #isInstant(): boolean {
    return this.#demo !== null || !this.#settings.isPlanned;
  }

  #choose(kind: ActionKind): void {
    if (this.#demo !== null) {
      return;
    }
    if (this.#isInstant) {
      this.#perform(kind, this.#timing);
      return;
    }
    this.#match.add(kind);
    this.#selected = this.#match.plan.length - 1;
  }

  /** 戻し忘れて次の攻撃まで遅れないように、出すまでの時間は1回ごとに0へ戻す */
  #perform(kind: ActionKind, timing: Timing): void {
    this.#play(this.#match.perform(kind, timing));
    this.#performed = kind;
    if (timing.delay > 0 && !isMovementKind(kind)) {
      this.#hud.prompt(describeDelay(kind, timing.delay));
    }
    this.#timing = { ...this.#timing, delay: DEFAULT_TIMING.delay };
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
      this.#play(this.#match.run());
    }
  }

  #play(footage: Footage | null): void {
    this.#hud.clearMessage();
    this.#playback = footage === null ? null : { footage, cursor: footage.from };
    this.#selected = null;
  }

  #editByKey(event: KeyboardEvent): void {
    if (this.#isInstant || !this.#isPlanning(performance.now()) || isDialogOpen()) {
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
    // お手本は自動で再開するので、「自分で遊ぶ」をいつでも押せるようにしておく
    if (this.#lessonFocus === null || this.#demo !== null || isDialogOpen()) {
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
    const isInstant: boolean = this.#isInstant;
    // おすすめはすぐに出す場合のものなので、時間をずらして出そうとしている間は勧めない
    const isDelayed: boolean = this.#demo === null && this.#timing.delay > 0;
    const isGuided: boolean = isInstant && (this.#demo !== null || (this.#settings.isGuided && !isDelayed));
    const advice: Advice | null = isPlanning && isGuided ? adviseNext(this.#match) : null;
    const advised: ForecastStep | null = advice === null ? null : this.#match.forecastPerforming(advice.action);
    const plan: PlanView | null = isPlanning && !isInstant
      ? { items: this.#match.plan, steps: this.#match.forecast(), selected: this.#selected }
      : null;
    const upcoming: readonly ForecastStep[] = plan?.steps ?? (advised === null ? [] : [advised]);
    this.#panel.update({
      forecastOf: isPlanning ? this.#forecasterFor(isInstant) : null,
      advised: advice?.action ?? null,
      performed: this.#performed,
      timing: isInstant ? this.#shownTiming : null,
    });
    this.#dials.update({
      // 斬られた理由の下に隠れたまま押されて、数字が変わってしまうのを防ぐ
      isShown: isInstant && this.#demo === null && this.#lessonFocus === null && !this.#match.isFinished,
      timing: this.#timing,
    });
    this.#planBar.update({
      isShown: !isInstant,
      item: isPlanning ? (this.#selectedItem() ?? null) : null,
      canMoveEarlier: this.#canSwap(-1),
      canMoveLater: this.#canSwap(1),
      canRun: isPlanning && this.#match.canRun,
    });
    this.#stage.draw({
      observation,
      time,
      plannedAttack: upcoming.find(({ attack }: ForecastStep): boolean => attack !== null) ?? null,
      destinations: plan === null ? destinationsOf(advised) : this.#destinations(),
      now,
      deltaSeconds,
    });
    this.#timeline.draw({
      observation, time, plan, hint: isPlanning ? this.#timelineHint(observation) : null,
      delay: isPlanning && isInstant && isDelayed ? this.#delayView(observation.frame) : null, focus: this.#lessonFocus, deltaSeconds,
    });
    this.#hud.update({ observation, caption: this.#captionFor(observation, isPlanning, advice), now });
    this.#hud.setLessonDismissible(this.#demo === null && now >= this.#frozenUntil);
    this.#showResult(observation, now);
  }

  #forecasterFor(isInstant: boolean): (kind: ActionKind) => ForecastStep | null {
    return (kind: ActionKind): ForecastStep | null =>
      isInstant ? this.#match.forecastPerforming(kind, this.#shownTiming) : this.#match.forecastAdding(kind);
  }

  /** お手本は、自分で変えた数字に関わらず、すぐに出す */
  get #shownTiming(): Timing {
    return this.#demo === null ? this.#timing : DEFAULT_TIMING;
  }

  /** 攻撃や回避を押したら、どの時刻に出るか。どれを押しても同じ */
  #delayView(now: number): DelayView | null {
    const startsAt: number | undefined = this.#match.forecastPerforming('spotDodge', this.#timing)?.startFrame;
    if (startsAt === undefined) {
      return null;
    }
    // 歩きを切り上げた直後は3Fまでなら振り向きがなくても遅れるので、それより長いときだけ振り向きとみなす
    const isTurning: boolean = startsAt - now - this.#timing.delay >= TURN_FRAMES;
    return { startsAt, turn: isTurning ? TURN_FRAMES : 0 };
  }

  /** 続けている途中の待つ・歩くの帯があるときは、重なるので書かない */
  #timelineHint({ runningMovement }: BattleObservation): string | null {
    if (runningMovement !== null || (this.#isInstant && this.#timing.delay > 0)) {
      return null;
    }
    if (this.#isInstant) {
      return this.#demo === null ? '押すと動く' : null;
    }
    return this.#match.plan.length === 0 ? '行動を押すと並ぶ' : null;
  }

  #captionFor(observation: BattleObservation, isPlanning: boolean, advice: Advice | null): Caption {
    if (observation.outcome !== null) {
      return { text: '決着', tone: 'plain' };
    }
    if (this.#playback !== null && this.#playback.cursor < this.#playback.footage.startedAt) {
      return { text: '相手が動き出した所から再生', tone: 'rewound' };
    }
    if (this.#demo !== null) {
      return { text: 'お手本を再生中', tone: 'plain' };
    }
    if (!isPlanning) {
      return { text: '進行中', tone: 'plain' };
    }
    if (this.#isInstant && this.#timing.delay > 0) {
      return { text: `${this.#timing.delay}F後に出す攻撃・回避を押す`, tone: 'mine' };
    }
    const situation: string = advice === null ? describeOpponent(observation) : describeAdvice(advice);
    return { text: this.#isInstant ? situation : `予定を組もう：${situation}`, tone: 'mine' };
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
    const isDemo: boolean = this.#demo !== null;
    this.#result.show({
      text: isDemo ? 'お手本の勝ち！' : describeOutcome(outcome, PLAYER),
      summary: outcome.winner === PLAYER ? null : summarizeDefeat(this.#sufferedHits),
      isDemo,
    });
  }

  #restart(): void {
    this.#begin(new Match((): number => Math.random()), null);
    this.#promptFirstAction();
  }

  #startDemo(): void {
    this.#begin(findWinningMatch((): number => Math.random()), new DemoPacer());
  }

  #begin(match: Match, demo: DemoPacer | null): void {
    this.#match = match;
    this.#demo = demo;
    this.#toolbar.setDemo(demo !== null);
    this.#selected = null;
    this.#performed = null;
    this.#playback = null;
    this.#sufferedHits = [];
    this.#timing = { ...this.#timing, delay: DEFAULT_TIMING.delay };
    this.#frozenUntil = 0;
    this.#stage.reset();
    this.#hud.clearMessage();
    this.#endLesson();
  }

  /** 何を押せば始まるのかを、最初に動くまで出し続ける。もう始まっていれば何もしない */
  #promptFirstAction(): void {
    if (this.#demo !== null || this.#playback !== null || this.#match.observe().frame > 0) {
      return;
    }
    if (!this.#settings.isPlanned) {
      const isLit: boolean = this.#settings.isGuided && this.#timing.delay === 0;
      this.#hud.prompt(isLit ? '光っているボタンを押すと、始まる' : '行動のボタンを押すと、始まる');
      return;
    }
    this.#hud.prompt('行動のボタンを押してから「実行」で、始まる');
  }

  #applySettings(settings: Settings): void {
    this.#settings = settings;
    saveSettings(settings);
    this.#selected = null;
    if (this.#isInstant) {
      this.#match.clear();
    }
    this.#promptFirstAction();
  }
}

/** おすすめの行動で着く場所 */
function destinationsOf(step: ForecastStep | null): readonly Destination[] {
  if (step === null || step.travel === null) {
    return [];
  }
  return [{ travel: step.travel, caption: describeTravel(step.choice.action, step.travel, false) }];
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
