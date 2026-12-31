import { actionSpecOf, isMovement, totalFramesOf } from '../battle/index.ts';
import type { PlanItem } from '../match/index.ts';
import { createElement } from './dom.ts';
import { createButton, repeatWhileHeld } from './hold-button.ts';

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
