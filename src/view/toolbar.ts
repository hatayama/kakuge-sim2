import { createElement } from './dom.ts';
import { createHelpDialog } from './help-dialog.ts';
import { createSettingsDialog } from './settings-dialog.ts';
import type { Settings } from './settings.ts';

export interface ToolbarHandlers {
  readonly onDemo: () => void;
  readonly onRestart: () => void;
  readonly onSettingsChange: (settings: Settings) => void;
}

/** 試合の外の操作。お手本の間は、いつでも自分で遊び始められるボタンを添える */
export class Toolbar {
  readonly #demoBar: HTMLElement = createElement('div', 'plan');

  /** dialogRootには、舞台の外まで広げる画面を置く */
  constructor(root: HTMLElement, dialogRoot: HTMLElement, settings: Settings, handlers: ToolbarHandlers) {
    const help: HTMLDialogElement = createHelpDialog();
    const settingsDialog: HTMLDialogElement = createSettingsDialog(settings, handlers.onSettingsChange);
    dialogRoot.append(help, settingsDialog);
    const tools: HTMLElement = createElement('div', 'tools');
    tools.append(
      createTool('tools__button tools__button--demo', 'お手本', handlers.onDemo),
      createTool('tools__button', 'やり直す', handlers.onRestart),
      createTool('tools__button', '設定', (): void => settingsDialog.showModal()),
      createTool('tools__button', '遊び方', (): void => help.showModal()),
    );
    this.#demoBar.append(createTool('plan__run', '自分で遊ぶ', handlers.onRestart));
    root.append(tools, this.#demoBar);
    this.setDemo(false);
  }

  setDemo(isDemo: boolean): void {
    this.#demoBar.hidden = !isDemo;
  }
}

function createTool(className: string, text: string, onPress: () => void): HTMLButtonElement {
  const button: HTMLButtonElement = createElement('button', className, text);
  button.type = 'button';
  button.addEventListener('click', onPress);
  return button;
}
