import { MOVEMENT_RECOVERY, actionSpecOf } from '../battle/index.ts';
import type { ActionKind, ActionSpec, AttackForecast, ForecastStep } from '../battle/index.ts';
import { createElement } from './dom.ts';
import { summarizeTravel } from './narration.ts';

interface ActionButton {
  readonly kind: ActionKind;
  readonly element: HTMLButtonElement;
  readonly badge: HTMLElement;
  /** 押すとどこまで動くか。その場から動かない行動では、置かない */
  readonly travel: HTMLElement | null;
}

export interface ActionPanelHandlers {
  readonly onAdd: (kind: ActionKind) => void;
}

const MOVEMENTS: readonly ActionKind[] = ['back', 'wait', 'forward'];
const TECHNIQUES: readonly ActionKind[] = ['small', 'large', 'spotDodge', 'rollForward', 'rollBack'];

const TRAVELING_ACTIONS: readonly ActionKind[] = ['back', 'forward', 'rollForward', 'rollBack'];

/** 予定に足す8つの行動ボタン。数字キーの1〜8でも足せる */
export class ActionPanel {
  readonly #buttons: readonly ActionButton[];
  readonly #handlers: ActionPanelHandlers;
  #isEnabled: boolean = false;

  constructor(root: HTMLElement, handlers: ActionPanelHandlers) {
    this.#handlers = handlers;
    const movementGroup: HTMLElement = createElement('div', 'actions actions--movement');
    const techniqueGroup: HTMLElement = createElement('div', 'actions actions--technique');
    this.#buttons = [...MOVEMENTS, ...TECHNIQUES].map((kind: ActionKind, index: number): ActionButton => {
      const button: ActionButton = this.#createButton(kind, index + 1);
      (MOVEMENTS.includes(kind) ? movementGroup : techniqueGroup).append(button.element);
      return button;
    });
    root.append(movementGroup, techniqueGroup);
    window.addEventListener('keydown', (event: KeyboardEvent): void => this.#addByKey(event));
  }

  /** forecastOfは、予定の最後に足した場合の見込みを返す */
  update(isEnabled: boolean, forecastOf: (kind: ActionKind) => ForecastStep | null): void {
    this.#isEnabled = isEnabled;
    for (const { kind, element, badge, travel } of this.#buttons) {
      element.setAttribute('aria-disabled', String(!isEnabled));
      const step: ForecastStep | null = isEnabled ? forecastOf(kind) : null;
      const forecast: AttackForecast | null = step?.attack ?? null;
      const isShort: boolean = forecast !== null && forecast.hitFrame === null;
      element.classList.toggle('action--sure', forecast?.isSure ?? false);
      element.classList.toggle('action--risky', !isShort && (forecast?.isRisky ?? false));
      badge.textContent = forecast === null ? '' : badgeOf(forecast);
      if (travel !== null) {
        travel.textContent = step === null || step.travel === null ? '' : summarizeTravel(step.choice, step.travel);
      }
    }
  }

  #createButton(kind: ActionKind, key: number): ActionButton {
    const spec: ActionSpec = actionSpecOf(kind);
    const element: HTMLButtonElement = createElement('button', `action action--${kind}`);
    const badge: HTMLElement = createElement('span', 'action__badge');
    element.type = 'button';
    const travel: HTMLElement | null = TRAVELING_ACTIONS.includes(kind) ? createElement('span', 'action__travel') : null;
    element.append(
      createElement('kbd', 'action__key', String(key)),
      createElement('span', 'action__name', spec.label),
      ...(travel === null ? [] : [travel]),
      createElement('span', 'action__detail', describe(spec)),
      badge,
    );
    element.addEventListener('click', (): void => this.#add(kind));
    return { kind, element, badge, travel };
  }

  #addByKey(event: KeyboardEvent): void {
    // キーの押しっぱなしで、同じ予定がいくつも並ぶのを防ぐ
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (document.querySelector('dialog[open]') !== null) {
      return;
    }
    const button: ActionButton | undefined = this.#buttons[Number(event.key) - 1];
    if (button !== undefined) {
      this.#add(button.kind);
    }
  }

  #add(kind: ActionKind): void {
    if (this.#isEnabled) {
      this.#handlers.onAdd(kind);
    }
  }
}

function describe(spec: ActionSpec): string {
  if (spec.attack !== null) {
    return `発生${spec.attack.active.first}F・${(spec.attack.reach / 100).toFixed(1)}m\n全体${spec.total}F`;
  }
  if (spec.invincible !== null) {
    return `無敵${spec.invincible.first}〜${spec.invincible.last}F\n全体${spec.total}F`;
  }
  return `長さ自由\n＋隙${MOVEMENT_RECOVERY}F`;
}

function badgeOf({ hitFrame, isSure, isRisky }: AttackForecast): string {
  if (isSure) {
    return '確定！';
  }
  if (hitFrame === null) {
    return '届かない';
  }
  return isRisky ? '潰されるかも' : '';
}
