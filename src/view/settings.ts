const STORAGE_KEY: string = 'sword-timeline-settings';

export interface Settings {
  readonly isFast: boolean;
  /** 行動を並べてから実行するか。falseなら、押した行動がすぐ始まる */
  readonly isPlanned: boolean;
  /** 次に押すとよいボタンを光らせるか */
  readonly isGuided: boolean;
}

export const DEFAULT_SETTINGS: Settings = { isFast: false, isPlanned: false, isGuided: true };

/** 保存した文字列を読む。読めなければ、最初の設定にする */
export function parseSettings(text: string | null): Settings {
  const saved: unknown = parseJson(text ?? 'null');
  return isSettings(saved) ? { isFast: saved.isFast, isPlanned: saved.isPlanned, isGuided: saved.isGuided } : DEFAULT_SETTINGS;
}

export function loadSettings(): Settings {
  try {
    return parseSettings(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    // 保存を禁止しているブラウザでは、触るだけで例外になる。設定が残らないだけで、ゲームは遊べるようにする
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // loadSettings()と同じ理由で、残せなくても続ける
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isSettings(value: unknown): value is Settings {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const { isFast, isPlanned, isGuided }: Partial<Record<keyof Settings, unknown>> = value;
  return [isFast, isPlanned, isGuided].every((flag: unknown): boolean => typeof flag === 'boolean');
}
