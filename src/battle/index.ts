/** 対戦ルールの窓口。外からはこのファイルだけを参照する */
export { Battle } from './battle.ts';
export type {
  BattleObservation,
  BattlePhase,
  BattleSetup,
  FighterObservation,
  HiddenSegment,
  TimelineSegment,
} from './battle.ts';
export type { BattleEvent, FighterId, HitEvent, InterruptedAction, Outcome } from './arena.ts';
export type { AttackForecast, ForecastStep, Travel } from './forecast.ts';
export {
  DEFAULT_HP,
  MAX_MOVEMENT_FRAMES,
  MOVEMENT_RECOVERY,
  REACTION_FRAMES,
  STAGE_HALF_WIDTH,
  TURN_FRAMES,
  WALK_SPEED,
  actionSpecOf,
  attackSpecOf,
  isAttack,
  isMovement,
  isMovementKind,
  phaseAt,
  phasesOf,
  totalFramesOf,
} from './moves.ts';
export type {
  ActionKind,
  ActionSpec,
  AttackKind,
  AttackSpec,
  Choice,
  FramePhase,
  MovementChoice,
  MovementKind,
  PhaseSpan,
  TechniqueKind,
} from './moves.ts';
export type { ActionSegment, RunningMovement, Stance, TurnSegment } from './fighter.ts';
