import type { BattleObservation } from '../battle/index.ts';
import { DEFAULT_HP } from '../battle/index.ts';
import { createElement } from './dom.ts';
import { describeTurn } from './narration.ts';

const MESSAGE_DURATION_MS: number = 1800;
const IS_TOUCH: boolean = window.matchMedia('(hover: none)').matches;

export interface HudState {
  readonly observation: BattleObservation;
  readonly isPlayerTurn: boolean;
  /** 時間を止めて、隠れていた相手の動きを見せている間の説明。ふだんはnull */
  readonly replayCaption: string | null;
  readonly now: number;
}

/** 体力・間合い・番の表示と、起きたことの一言 */
export class Hud {
  readonly #playerHp: HTMLMeterElement;
  readonly #cpuHp: HTMLMeterElement;
  readonly #turn: HTMLElement = createElement('p', 'hud__turn');
  readonly #distance: HTMLElement = createElement('p', 'hud__distance');
  readonly #message: HTMLElement = createElement('p', 'hud__message');
  readonly #lesson: HTMLElement = createElement('div', 'lesson');
  readonly #lessonTitle: HTMLElement = createElement('p', 'lesson__title');
  readonly #lessonReason: HTMLElement = createElement('p', 'lesson__reason');
  readonly #lessonHint: HTMLElement = createElement('p', 'lesson__hint', IS_TOUCH ? 'タップで続ける' : 'クリックかEnterで続ける');
  #messageExpiresAt: number = 0;

  constructor(root: HTMLElement) {
    this.#playerHp = createHpBar('あなたの体力');
    this.#cpuHp = createHpBar('CPUの体力');
    this.#message.setAttribute('role', 'status');
    this.#lesson.setAttribute('role', 'status');
    this.#lesson.hidden = true;
    this.#lesson.append(this.#lessonTitle, this.#lessonHint, this.#lessonReason);

    const player: HTMLElement = createElement('div', 'hud__fighter hud__fighter--player');
    const center: HTMLElement = createElement('div', 'hud__center');
    const cpu: HTMLElement = createElement('div', 'hud__fighter hud__fighter--cpu');
    player.append(createElement('p', 'hud__name', 'あなた'), this.#playerHp);
    center.append(this.#turn, this.#distance);
    cpu.append(createElement('p', 'hud__name', 'CPU'), this.#cpuHp);

    const bar: HTMLElement = createElement('div', 'hud');
    bar.append(player, center, cpu);
    root.append(bar, this.#message, this.#lesson);
  }

  say(message: string, now: number): void {
    this.#message.textContent = message;
    this.#messageExpiresAt = now + MESSAGE_DURATION_MS;
  }

  clearMessage(): void {
    this.#messageExpiresAt = 0;
  }

  /** 斬られた理由を、hideLesson()を呼ぶまで出し続ける */
  showLesson(title: string, reason: string): void {
    this.clearMessage();
    this.#lessonTitle.textContent = title;
    this.#lessonReason.textContent = reason;
    this.#lesson.hidden = false;
  }

  hideLesson(): void {
    this.#lesson.hidden = true;
  }

  /** 続け方の案内を出す。まだ受け付けない間に見せると、押しても反応しないように感じるため分けている */
  setLessonDismissible(isDismissible: boolean): void {
    this.#lessonHint.classList.toggle('lesson__hint--ready', isDismissible);
  }

  update({ observation, isPlayerTurn, replayCaption, now }: HudState): void {
    this.#playerHp.value = observation.self.hp;
    this.#cpuHp.value = observation.opponent.hp;
    // 下の一言の場所に出すと、見てほしい相手の動きに被る
    setText(this.#turn, replayCaption === null ? describeTurn(observation, isPlayerTurn) : `停止中：${replayCaption}`);
    this.#turn.classList.toggle('hud__turn--mine', isPlayerTurn && replayCaption === null && observation.outcome === null);
    this.#turn.classList.toggle('hud__turn--replay', replayCaption !== null);
    const isStale: boolean = observation.opponent.timeline.at(-1)?.kind === 'hidden';
    setText(this.#distance, `間合い ${(observation.distance / 100).toFixed(1)}m${isStale ? '？' : ''}`);
    this.#message.classList.toggle('hud__message--visible', now < this.#messageExpiresAt);
  }
}

function createHpBar(label: string): HTMLMeterElement {
  const meter: HTMLMeterElement = createElement('meter', 'hud__hp');
  meter.max = DEFAULT_HP;
  meter.setAttribute('aria-label', label);
  return meter;
}

/** 毎フレーム書き換えると、文字の選択や読み上げが途切れるため、変わったときだけ書く */
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}
