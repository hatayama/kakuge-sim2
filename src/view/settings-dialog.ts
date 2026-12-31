import { createElement } from './dom.ts';
import type { Settings } from './settings.ts';

interface Question {
  readonly key: keyof Settings;
  readonly label: string;
  /** 値がfalseのとき、trueのときの順 */
  readonly choices: readonly [string, string];
}

const QUESTIONS: readonly Question[] = [
  { key: 'isPlanned', label: '操作', choices: ['押すとすぐ動く', '予定を並べて実行'] },
  { key: 'isGuided', label: 'おすすめのボタン（すぐ動く操作のとき）', choices: ['光らせない', '光らせる'] },
  { key: 'isFast', label: '速さ', choices: ['ゆっくり', 'ふつう'] },
];

/** 設定を選ぶ画面。選んだ時点で反映する */
export function createSettingsDialog(initial: Settings, onChange: (settings: Settings) => void): HTMLDialogElement {
  const dialog: HTMLDialogElement = createElement('dialog', 'help settings');
  let settings: Settings = initial;
  const choose = (key: keyof Settings, value: boolean): void => {
    settings = { ...settings, [key]: value };
    onChange(settings);
  };
  const close: HTMLButtonElement = createElement('button', 'tools__button', '閉じる');
  close.addEventListener('click', (): void => dialog.close());
  const questions: readonly HTMLElement[] = QUESTIONS.map((question: Question): HTMLElement =>
    createQuestion(question, initial[question.key], (value: boolean): void => choose(question.key, value)),
  );
  dialog.append(createElement('h2', '', '設定'), ...questions, close);
  return dialog;
}

function createQuestion({ key, label, choices }: Question, initial: boolean, onChoose: (value: boolean) => void): HTMLElement {
  const group: HTMLElement = createElement('fieldset', 'settings__question');
  const options: readonly HTMLElement[] = choices.map((text: string, index: number): HTMLElement => {
    const value: boolean = index === 1;
    const input: HTMLInputElement = createElement('input', 'settings__input');
    input.type = 'radio';
    input.name = key;
    input.checked = value === initial;
    input.addEventListener('change', (): void => onChoose(value));
    const option: HTMLElement = createElement('label', 'settings__option');
    option.append(input, text);
    return option;
  });
  group.append(createElement('legend', 'settings__label', label), ...options);
  return group;
}
