/** 対戦ルールの窓口。外からはこのファイルだけを参照する */
export { Battle } from './battle.ts';
export type {
  BattleEvent,
  BattleObservation,
  BattlePhase,
  BattleSetup,
  FighterId,
  FighterObservation,
  HiddenSegment,
  HitEvent,
  InterruptedAction,
  Outcome,
  TimelineSegment,
} from './battle.ts';
export { DEFAULT_HP, REACTION_FRAMES, STAGE_HALF_WIDTH, TURN_FRAMES, actionSpecOf, attackSpecOf, phaseAt, phasesOf } from './moves.ts';
export type { ActionKind, ActionSpec, AttackKind, AttackSpec, FramePhase, PhaseSpan } from './moves.ts';
export type { ActionSegment, TurnSegment } from './fighter.ts';
