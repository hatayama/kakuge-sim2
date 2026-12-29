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
