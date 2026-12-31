/** 遊び方や設定を開いている間は、後ろのゲームを操作させない */
export function isDialogOpen(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

/** 毎フレーム書き換えると、文字の選択や読み上げが途切れるため、変わったときだけ書く */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

/** クラス名と文字を持つ要素を作る */
export function createElement<Tag extends keyof HTMLElementTagNameMap>(
  tag: Tag,
  className: string,
  text: string = '',
): HTMLElementTagNameMap[Tag] {
  const element: HTMLElementTagNameMap[Tag] = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}
