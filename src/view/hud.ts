import type { BattleObservation } from '../battle/index.ts';
import { DEFAULT_HP } from '../battle/index.ts';
import { createElement } from './dom.ts';
import { describeTurn } from './narration.ts';

const MESSAGE_DURATION_MS: number = 1800;

/** 体力・間合い・番の表示と、起きたことの一言 */
export class Hud {
  readonly #playerHp: HTMLMeterElement;
  readonly #cpuHp: HTMLMeterElement;
  readonly #turn: HTMLElement = createElement('p', 'hud__turn');
  readonly #distance: HTMLElement = createElement('p', 'hud__distance');
  readonly #message: HTMLElement = createElement('p', 'hud__message');
  #messageExpiresAt: number = 0;

  constructor(root: HTMLElement) {
    this.#playerHp = createHpBar('あなたの体力');
    this.#cpuHp = createHpBar('CPUの体力');
    this.#message.setAttribute('role', 'status');

    const player: HTMLElement = createElement('div', 'hud__fighter hud__fighter--player');
    const center: HTMLElement = createElement('div', 'hud__center');
    const cpu: HTMLElement = createElement('div', 'hud__fighter hud__fighter--cpu');
    player.append(createElement('p', 'hud__name', 'あなた'), this.#playerHp);
    center.append(this.#turn, this.#distance);
    cpu.append(createElement('p', 'hud__name', 'CPU'), this.#cpuHp);

    const bar: HTMLElement = createElement('div', 'hud');
    bar.append(player, center, cpu);
    root.append(bar, this.#message);
  }

  say(message: string, now: number): void {
    this.#message.textContent = message;
    this.#messageExpiresAt = now + MESSAGE_DURATION_MS;
  }

  clearMessage(): void {
    this.#messageExpiresAt = 0;
  }

  update(observation: BattleObservation, now: number): void {
    this.#playerHp.value = observation.self.hp;
    this.#cpuHp.value = observation.opponent.hp;
    setText(this.#turn, describeTurn(observation));
    this.#turn.classList.toggle('hud__turn--mine', observation.self.isChoosing && observation.outcome === null);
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
