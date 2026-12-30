import type { DefeatCause, DefeatSummary } from './defeat-summary.ts';
import { createElement } from './dom.ts';

/** 決着の表示。負けたときは、何で体力を減らしたのかと、次に直すことを添える */
export class ResultPanel {
  readonly element: HTMLElement = createElement('div', 'result');
  readonly #text: HTMLElement = createElement('p', 'result__text');
  readonly #causes: HTMLElement = createElement('ol', 'result__causes');
  readonly #advice: HTMLElement = createElement('p', 'result__advice');

  constructor(onRetry: () => void) {
    const retry: HTMLButtonElement = createElement('button', 'result__retry', 'もう一回');
    retry.addEventListener('click', onRetry);
    this.element.append(this.#text, this.#causes, this.#advice, retry);
    this.element.hidden = true;
  }

  /** summaryは、敗因を添えないならnull */
  show(text: string, summary: DefeatSummary | null): void {
    if (!this.element.hidden) {
      return;
    }
    this.#text.textContent = text;
    this.#causes.replaceChildren(...(summary?.causes ?? []).map(createCause));
    this.#advice.textContent = summary?.advice ?? '';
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
