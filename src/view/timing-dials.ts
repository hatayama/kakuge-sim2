import { stepDelay, stepLength } from '../match/index.ts';
import type { Timing } from '../match/index.ts';
import { createElement, setText } from './dom.ts';
import { createButton, repeatWhileHeld } from './hold-button.ts';

interface Dial {
  readonly element: HTMLElement;
  readonly frames: HTMLElement;
}

export interface TimingDialsState {
  readonly isShown: boolean;
  readonly timing: Timing;
}

/** 行動を押す前に決めておく、攻撃や回避を何F後に出すかと、待つ・歩くの長さ */
export class TimingDials {
  readonly #bar: HTMLElement = createElement('div', 'dials');
  readonly #delay: Dial;
  readonly #length: Dial;

  /** onStepには、今のTimingを受け取って次のTimingを返す関数を渡す */
  constructor(root: HTMLElement, onStep: (step: (timing: Timing) => Timing) => void) {
    this.#delay = createDial('何F後に出す', (direction: 1 | -1): void => onStep((timing: Timing): Timing => stepDelay(timing, direction)));
    this.#length = createDial('待つ・歩く長さ', (direction: 1 | -1): void => onStep((timing: Timing): Timing => stepLength(timing, direction)));
    this.#bar.append(this.#delay.element, this.#length.element);
    root.append(this.#bar);
  }

  update({ isShown, timing }: TimingDialsState): void {
    this.#bar.hidden = !isShown;
    setText(this.#delay.frames, `${timing.delay}F`);
    setText(this.#length.frames, `${timing.length}F`);
    // 0F以外のまま押すと遅れて出るので、変えてあることに気づけるようにする
    this.#delay.element.classList.toggle('dial--set', timing.delay > 0);
  }
}

function createDial(name: string, onStep: (direction: 1 | -1) => void): Dial {
  const element: HTMLElement = createElement('div', 'dial');
  element.setAttribute('role', 'group');
  element.setAttribute('aria-label', name);
  const shorter: HTMLButtonElement = createButton('plan__button dial__button', '−', `${name}を減らす`);
  const longer: HTMLButtonElement = createButton('plan__button dial__button', '＋', `${name}を増やす`);
  repeatWhileHeld(shorter, (): void => onStep(-1));
  repeatWhileHeld(longer, (): void => onStep(1));
  const label: HTMLElement = createElement('p', 'dial__label');
  const frames: HTMLElement = createElement('span', 'plan__frames');
  label.append(createElement('span', 'dial__name', name), frames);
  element.append(shorter, label, longer);
  return { element, frames };
}
