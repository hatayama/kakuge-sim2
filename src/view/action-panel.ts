import { actionSpecOf } from '../battle/index.ts';
import type { ActionKind, ActionSpec, AttackKind, BattleObservation } from '../battle/index.ts';
import { createElement } from './dom.ts';

interface ActionButton {
  readonly kind: ActionKind;
  readonly element: HTMLButtonElement;
  readonly badge: HTMLElement;
}

export interface ActionPanelHandlers {
  readonly onChoose: (kind: ActionKind) => void;
}

const MOVEMENTS: readonly ActionKind[] = ['back', 'wait', 'forward'];
const TECHNIQUES: readonly ActionKind[] = ['small', 'large', 'spotDodge', 'rollForward', 'rollBack'];

/** 8つの行動ボタン。数字キーの1〜8でも選べる */
export class ActionPanel {
  readonly #buttons: readonly ActionButton[];
  readonly #handlers: ActionPanelHandlers;
  #isEnabled: boolean = false;
  #preview: ActionKind | null = null;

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
    window.addEventListener('keydown', (event: KeyboardEvent): void => this.#chooseByKey(event));
  }

  /** カーソルを乗せて、選ぼうとしている行動 */
  get preview(): ActionKind | null {
    return this.#isEnabled ? this.#preview : null;
  }

  update(observation: BattleObservation, isEnabled: boolean): void {
    this.#isEnabled = isEnabled;
    for (const { kind, element, badge } of this.#buttons) {
      element.setAttribute('aria-disabled', String(!isEnabled));
      const isSure: boolean = isEnabled && observation.sureHits.includes(kind as AttackKind);
      const isRisky: boolean = isEnabled && observation.riskyAttacks.includes(kind as AttackKind);
      const isShort: boolean = isEnabled && isOutOfReach(kind, observation.distance);
      element.classList.toggle('action--sure', isSure);
      element.classList.toggle('action--risky', isRisky && !isShort);
      badge.textContent = isSure ? '確定！' : isShort ? '届かない' : isRisky ? '潰されるかも' : '';
    }
  }

  #createButton(kind: ActionKind, key: number): ActionButton {
    const spec: ActionSpec = actionSpecOf(kind);
    const element: HTMLButtonElement = createElement('button', `action action--${kind}`);
    const badge: HTMLElement = createElement('span', 'action__badge');
    element.type = 'button';
    element.append(
      createElement('kbd', 'action__key', String(key)),
      createElement('span', 'action__name', spec.label),
      createElement('span', 'action__detail', describe(spec)),
      badge,
    );
    element.addEventListener('click', (): void => this.#choose(kind));
    element.addEventListener('pointerenter', (): void => this.#setPreview(kind));
    element.addEventListener('pointerleave', (): void => this.#setPreview(null));
    element.addEventListener('focus', (): void => {
      if (element.matches(':focus-visible')) {
        this.#setPreview(kind);
      }
    });
    element.addEventListener('blur', (): void => this.#setPreview(null));
    return { kind, element, badge };
  }

  #setPreview(kind: ActionKind | null): void {
    this.#preview = kind;
  }

  #chooseByKey(event: KeyboardEvent): void {
    // キーの押しっぱなしで、次の番の行動まで勝手に選ばれるのを防ぐ
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (document.querySelector('dialog[open]') !== null) {
      return;
    }
    const button: ActionButton | undefined = this.#buttons[Number(event.key) - 1];
    if (button !== undefined) {
      this.#choose(button.kind);
    }
  }

  #choose(kind: ActionKind): void {
    if (this.#isEnabled) {
      this.#handlers.onChoose(kind);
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
  return `全体${spec.total}F`;
}

function isOutOfReach(kind: ActionKind, distance: number): boolean {
  const reach: number | undefined = actionSpecOf(kind).attack?.reach;
  return reach !== undefined && distance > reach;
}
