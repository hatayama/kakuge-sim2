import type { FramePhase } from '../battle/index.ts';

export type BandKind = FramePhase | 'stun' | 'turn' | 'hidden';

/** タイムラインの帯と足元の輪で同じ色を使い、キャラの状態と帯を見比べられるようにする */
export const BAND_COLORS: Readonly<Record<BandKind, string>> = {
  startup: '#c98a1f',
  active: '#e5484d',
  recovery: '#4b66d6',
  invincible: '#2fb9c9',
  move: '#3f9d5d',
  wait: '#5d627c',
  stun: '#a352bd',
  turn: '#c2527f',
  hidden: '#343950',
};

export const BAND_LABELS: Readonly<Record<BandKind, string>> = {
  startup: '発生',
  active: '当たる',
  recovery: '隙',
  invincible: '無敵',
  move: '移動',
  wait: '待ち',
  stun: 'のけぞり',
  turn: '振り向き',
  hidden: '？',
};

export const PLAYER_COLOR: string = '#5aa9ff';
export const CPU_COLOR: string = '#ff8f4d';
export const ACCENT_COLOR: string = '#ffd23f';
export const FONT_FAMILY: string = '"Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';
