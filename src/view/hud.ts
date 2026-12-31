import type { BattleObservation } from '../battle/index.ts';
import { DEFAULT_HP } from '../battle/index.ts';
import { createElement, setText } from './dom.ts';

const MESSAGE_DURATION_MS: number = 1800;
const IS_TOUCH: boolean = window.matchMedia('(hover: none)').matches;

/** 上の一言の色。自分が操作する番か、時間を戻して見せているか、ただ見ていればいいか */
export type CaptionTone = 'mine' | 'rewound' | 'plain';

export interface Caption {
  readonly text: string;
  readonly tone: CaptionTone;
}

export interface HudState {
  readonly observation: BattleObservation;
  readonly caption: Caption;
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
    setText(this.#message, message);
    this.#messageExpiresAt = now + MESSAGE_DURATION_MS;
  }

  /** clearMessage()を呼ぶか、次のsay()まで出し続ける */
  prompt(message: string): void {
    this.say(message, Number.POSITIVE_INFINITY);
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

  update({ observation, caption, now }: HudState): void {
    this.#playerHp.value = observation.self.hp;
    this.#cpuHp.value = observation.opponent.hp;
    // 下の一言の場所に出すと、見てほしい相手の動きに被る
    setText(this.#turn, caption.text);
    this.#turn.classList.toggle('hud__turn--mine', caption.tone === 'mine');
    this.#turn.classList.toggle('hud__turn--rewound', caption.tone === 'rewound');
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
