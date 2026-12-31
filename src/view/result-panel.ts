import type { DefeatCause, DefeatSummary } from './defeat-summary.ts';
import { createElement } from './dom.ts';

export interface ResultPanelHandlers {
  readonly onRetry: () => void;
  readonly onDemo: () => void;
}

export interface Result {
  readonly text: string;
  /** 敗因を添えないならnull */
  readonly summary: DefeatSummary | null;
  readonly isDemo: boolean;
}

/** 決着の表示。負けたときは、何で体力を減らしたのかと、次に直すことを添える */
export class ResultPanel {
  readonly element: HTMLElement = createElement('div', 'result');
  readonly #text: HTMLElement = createElement('p', 'result__text');
  readonly #causes: HTMLElement = createElement('ol', 'result__causes');
  readonly #advice: HTMLElement = createElement('p', 'result__advice');
  readonly #retry: HTMLButtonElement = createElement('button', 'result__retry');
  readonly #demo: HTMLButtonElement = createElement('button', 'tools__button', 'お手本を見る');

  constructor({ onRetry, onDemo }: ResultPanelHandlers) {
    this.#retry.addEventListener('click', onRetry);
    this.#demo.addEventListener('click', onDemo);
    const buttons: HTMLElement = createElement('div', 'result__buttons');
    buttons.append(this.#retry, this.#demo);
    this.element.append(this.#text, this.#causes, this.#advice, buttons);
    this.element.hidden = true;
  }

  show({ text, summary, isDemo }: Result): void {
    if (!this.element.hidden) {
      return;
    }
    this.#text.textContent = text;
    this.#causes.replaceChildren(...(summary?.causes ?? []).map(createCause));
    this.#advice.textContent = summary?.advice ?? '';
    this.#retry.textContent = isDemo ? '自分で遊ぶ' : 'もう一回';
    this.#demo.hidden = isDemo;
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}

function createCause({ label, count, lost }: DefeatCause): HTMLElement {
  const item: HTMLElement = createElement('li', 'result__cause');
  item.append(
    createElement('span', '', label),
    createElement('span', 'result__count', `${count}回`),
    createElement('span', 'result__lost', `−${lost}`),
  );
  return item;
}
