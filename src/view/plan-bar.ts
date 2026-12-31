import { actionSpecOf, isMovement, totalFramesOf } from '../battle/index.ts';
import type { PlanItem } from '../match/index.ts';
import { createElement } from './dom.ts';

/** 押しっぱなしで、続けて長さを変え始めるまでの時間と、その間隔 */
const HOLD_DELAY_MS: number = 350;
const HOLD_INTERVAL_MS: number = 55;

export interface PlanBarHandlers {
  readonly onStretch: (delta: number) => void;
  readonly onSwap: (offset: 1 | -1) => void;
  readonly onRemove: () => void;
  readonly onRun: () => void;
}

export interface PlanBarState {
  /** 予定を組む操作のときだけ出す */
  readonly isShown: boolean;
  /** 選んでいる予定。なければnull */
  readonly item: PlanItem | null;
  readonly canMoveEarlier: boolean;
  readonly canMoveLater: boolean;
  readonly canRun: boolean;
}

/** 選んでいる予定を直すボタンと、実行ボタン */
export class PlanBar {
  readonly #bar: HTMLElement = createElement('div', 'plan');
  readonly #editor: HTMLElement = createElement('div', 'plan__editor');
  readonly #shorter: HTMLButtonElement = createButton('plan__button plan__button--length', '−', '1F短くする');
  readonly #longer: HTMLButtonElement = createButton('plan__button plan__button--length', '＋', '1F長くする');
  readonly #name: HTMLElement = createElement('span', 'plan__name');
  readonly #frames: HTMLElement = createElement('span', 'plan__frames');
  readonly #earlier: HTMLButtonElement = createButton('plan__button', '◀', '1つ前と入れ替える');
  readonly #later: HTMLButtonElement = createButton('plan__button', '▶', '1つ後ろと入れ替える');
  readonly #remove: HTMLButtonElement = createButton('plan__button plan__button--remove', '削除', '');
  readonly #run: HTMLButtonElement = createButton('plan__run', '実行', '');

  constructor(root: HTMLElement, handlers: PlanBarHandlers) {
    this.#editor.setAttribute('role', 'group');
    this.#editor.setAttribute('aria-label', '選んでいる予定');
    const label: HTMLElement = createElement('p', 'plan__label');
    label.append(this.#name, this.#frames);
    repeatWhileHeld(this.#shorter, (): void => handlers.onStretch(-1));
    repeatWhileHeld(this.#longer, (): void => handlers.onStretch(1));
    this.#earlier.addEventListener('click', (): void => handlers.onSwap(-1));
    this.#later.addEventListener('click', (): void => handlers.onSwap(1));
    this.#remove.addEventListener('click', (): void => handlers.onRemove());
    this.#run.addEventListener('click', (): void => handlers.onRun());
    this.#editor.append(this.#shorter, label, this.#longer, this.#earlier, this.#later, this.#remove);

    this.#bar.append(this.#editor, this.#run);
    root.append(this.#bar);
  }

  update({ isShown, item, canMoveEarlier, canMoveLater, canRun }: PlanBarState): void {
    this.#bar.hidden = !isShown;
    this.#run.disabled = !canRun;
    this.#editor.hidden = item === null;
    if (item === null) {
      return;
    }
    const { choice, elapsed }: PlanItem = item;
    this.#name.textContent = actionSpecOf(choice.action).label;
    this.#frames.textContent = `${isMovement(choice) ? choice.frames : totalFramesOf(choice)}F`;
    this.#shorter.disabled = !isMovement(choice) || choice.frames <= (elapsed ?? 1);
    this.#longer.disabled = !isMovement(choice);
    this.#earlier.disabled = !canMoveEarlier;
    this.#later.disabled = !canMoveLater;
    // 続けている途中のものは取り消せず、今すぐ止まることしかできない
    this.#remove.textContent = elapsed === null ? '削除' : '止まる';
  }
}

function createButton(className: string, text: string, label: string): HTMLButtonElement {
  const button: HTMLButtonElement = createElement('button', className, text);
  button.type = 'button';
  if (label !== '') {
    button.setAttribute('aria-label', label);
  }
  return button;
}

/** 押している間、くり返し実行する。長い待ちを、何十回も押さずに作れるようにする */
function repeatWhileHeld(button: HTMLButtonElement, action: () => void): void {
  let timer: number | undefined;
  const stop = (): void => window.clearTimeout(timer);
  const repeat = (): void => {
    action();
    timer = window.setTimeout(repeat, HOLD_INTERVAL_MS);
  };
  button.addEventListener('pointerdown', (event: PointerEvent): void => {
    if (event.button !== 0 || button.disabled) {
      return;
    }
    stop();
    action();
    timer = window.setTimeout(repeat, HOLD_DELAY_MS);
  });
  for (const type of ['pointerup', 'pointerleave', 'pointercancel'] as const) {
    button.addEventListener(type, stop);
  }
  // 指やマウスの分は押した瞬間に済ませているので、キーボードで押された分だけを受け付ける
  button.addEventListener('click', (event: MouseEvent): void => {
    if (event.detail === 0) {
      action();
    }
  });
  button.addEventListener('contextmenu', (event: Event): void => event.preventDefault());
}
