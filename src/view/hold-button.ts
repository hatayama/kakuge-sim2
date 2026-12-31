import { createElement } from './dom.ts';

/** 押しっぱなしで、続けて長さを変え始めるまでの時間と、その間隔 */
const HOLD_DELAY_MS: number = 350;
const HOLD_INTERVAL_MS: number = 55;

/** labelには、文字だけでは伝わらない場合の読み上げ用の説明を渡す */
export function createButton(className: string, text: string, label: string): HTMLButtonElement {
  const button: HTMLButtonElement = createElement('button', className, text);
  button.type = 'button';
  if (label !== '') {
    button.setAttribute('aria-label', label);
  }
  return button;
}

/** 押している間、くり返し実行する。長い待ちを、何十回も押さずに作れるようにする */
export function repeatWhileHeld(button: HTMLButtonElement, action: () => void): void {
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
