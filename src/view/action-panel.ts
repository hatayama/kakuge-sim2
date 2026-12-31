import { MOVEMENT_RECOVERY, actionSpecOf } from '../battle/index.ts';
import type { ActionKind, ActionSpec, AttackForecast, ForecastStep } from '../battle/index.ts';
import type { Timing } from '../match/index.ts';
import { createElement, isDialogOpen, setText } from './dom.ts';
import { summarizeTravel } from './narration.ts';

interface ActionButton {
  readonly kind: ActionKind;
  readonly element: HTMLButtonElement;
  readonly badge: HTMLElement;
  readonly detail: HTMLElement;
  /** 押すとどこまで動くか。その場から動かない行動では、置かない */
  readonly travel: HTMLElement | null;
}

export interface ActionPanelHandlers {
  readonly onChoose: (kind: ActionKind) => void;
}

export interface ActionPanelState {
  /** 押した場合の見込みを返す。行動を選ぶ番でなければnull */
  readonly forecastOf: ((kind: ActionKind) => ForecastStep | null) | null;
  /** 光らせて勧めるもの */
  readonly advised: ActionKind | null;
  /** 押されて、今動いているもの */
  readonly performed: ActionKind | null;
  /** 押すとすぐに動くときの、時間の決め方。あとから直せる予定に並べるだけならnull */
  readonly timing: Timing | null;
}

const MOVEMENTS: readonly ActionKind[] = ['back', 'wait', 'forward'];
const TECHNIQUES: readonly ActionKind[] = ['small', 'large', 'spotDodge', 'rollForward', 'rollBack'];

const TRAVELING_ACTIONS: readonly ActionKind[] = ['back', 'forward', 'rollForward', 'rollBack'];

/** 8つの行動ボタン。数字キーの1〜8でも押せる */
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
    window.addEventListener('keydown', (event: KeyboardEvent): void => this.#chooseByKey(event));
  }

  update({ forecastOf, advised, performed, timing }: ActionPanelState): void {
    this.#isEnabled = forecastOf !== null;
    for (const { kind, element, badge, detail, travel } of this.#buttons) {
      element.setAttribute('aria-disabled', String(!this.#isEnabled));
      element.classList.toggle('action--advised', kind === advised);
      element.classList.toggle('action--performed', kind === performed);
      setText(detail, describe(actionSpecOf(kind), timing));
      const step: ForecastStep | null = forecastOf?.(kind) ?? null;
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
    const detail: HTMLElement = createElement('span', 'action__detail');
    element.type = 'button';
    const travel: HTMLElement | null = TRAVELING_ACTIONS.includes(kind) ? createElement('span', 'action__travel') : null;
    element.append(
      createElement('kbd', 'action__key', String(key)),
      createElement('span', 'action__name', spec.label),
      ...(travel === null ? [] : [travel]),
      detail,
      badge,
    );
    element.addEventListener('click', (): void => this.#choose(kind));
    return { kind, element, badge, detail, travel };
  }

  #chooseByKey(event: KeyboardEvent): void {
    // キーの押しっぱなしで、同じ行動を何度も選んでしまうのを防ぐ
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) {
      return;
    }
    if (isDialogOpen()) {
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

function describe(spec: ActionSpec, timing: Timing | null): string {
  if (spec.total !== null && timing !== null && timing.delay > 0) {
    return `${timing.delay}F後に出す\n全体${spec.total}F`;
  }
  if (spec.attack !== null) {
    return `発生${spec.attack.active.first}F・${(spec.attack.reach / 100).toFixed(1)}m\n全体${spec.total}F`;
  }
  if (spec.invincible !== null) {
    return `無敵${spec.invincible.first}〜${spec.invincible.last}F\n全体${spec.total}F`;
  }
  return `${timing === null ? '長さ自由' : `${timing.length}F`}\n＋隙${MOVEMENT_RECOVERY}F`;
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
