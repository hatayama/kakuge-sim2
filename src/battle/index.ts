/** 対戦ルールの窓口。外からはこのファイルだけを参照する */
export { Battle } from './battle.ts';
export type {
  BattleEvent,
  BattleObservation,
  BattlePhase,
  BattleSetup,
  FighterId,
  FighterObservation,
  HitEvent,
  Outcome,
  TimelineSegment,
} from './battle.ts';
export { DEFAULT_HP, REACTION_FRAMES, STAGE_HALF_WIDTH, actionSpecOf, phasesOf } from './moves.ts';
export type { ActionKind, ActionSpec, AttackKind, FramePhase, PhaseSpan } from './moves.ts';
