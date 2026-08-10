// 共享类型定义：前端与后端共用

export type Rank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K' | 'A';
export type Suit = 'spades' | 'hearts' | 'diamonds' | 'clubs';

export interface Card {
  rank: Rank;
  suit: Suit;
}

// 牌型枚举（值越大牌型越大）
export enum HandRank {
  HighCard = 1,
  Pair,
  TwoPair,
  ThreeOfAKind,
  Straight,
  Flush,
  FullHouse,
  FourOfAKind,
  StraightFlush,
  RoyalFlush,
}

export interface HandEvaluation {
  rank: HandRank;
  // 用于比较的同分位关键牌值（从大到小）
  tiebreakers: number[];
  // 构成该牌型的 5 张牌
  bestFive: Card[];
  // 牌型中文名
  name: string;
}

export type PlayerActionType = 'fold' | 'check' | 'call' | 'raise' | 'allin';

export interface PlayerAction {
  type: PlayerActionType;
  amount?: number;
}

export type GamePhase = 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export interface PlayerState {
  playerId: string;
  name: string;
  chips: number;
  score: number; // 积分（可负数，记录净盈亏）
  seatIndex: number;
  isSitting: boolean;
  isFolded: boolean;
  foldedLastHand?: boolean; // 本手是否弃过牌（摊牌/等待期间可亮牌）
  isAllIn: boolean;
  hasActed: boolean;
  currentBet: number;
  totalBetThisHand: number;
  // 手牌仅发送给本人，其他玩家收到时为 undefined
  holeCards?: Card[];
  isConnected: boolean;
  isBot?: boolean; // 是否为机器人
  personality?: string; // 机器人角色设定（供 AI 决策使用）
  roleKey?: string; // 机器人预设角色 key（供规则 AI 调整风格）
  personaPrompt?: string; // 机器人详细人设（底层提示词用，UI 只显示 personality 简介）
  lastAction?: PlayerActionType;
  showCards?: boolean;
}

export interface WinnerInfo {
  playerId: string;
  amount: number;
  hand?: HandEvaluation;
}

export interface ShowdownResult {
  winners: WinnerInfo[];
  playersRevealed: Array<{
    playerId: string;
    holeCards: Card[];
    hand?: HandEvaluation; // 牌数不足（如翻前全弃获胜）时无牌型
  }>;
}

export interface ActionPrompt {
  playerId: string;
  callAmount: number;
  minRaise: number;
  maxRaise: number;
  canCheck: boolean;
  canCall: boolean;
  bigBlind: number;
  pot: number;
}

// 观众视角：全部底牌 + 实时胜率（仅推送给观众，座位玩家收不到）
export interface SpectatorView {
  handNumber: number;
  phase: GamePhase;
  communityCards: Card[];
  // playerId -> 底牌（所有在座玩家，含已弃牌玩家）
  cards: Record<string, Card[]>;
  // playerId -> 胜率百分比（0~100，只包含未弃牌玩家，平局按份额拆分）
  equity: Record<string, number>;
  // playerId -> 当前最佳牌型中文名（所有在座玩家，翻前为一对/高牌）
  handName: Record<string, string>;
  method: 'exact' | 'monte-carlo';
  samples: number;
}

// 机器人角色配置已拆分到 shared/roles/（类型见 roles/types.ts，每个角色一个文件）
export { BOT_ROLES, DEFAULT_RULE_PARAMS } from './roles';
export type { BotRole, BotRuleParams, BotSpeechConfig, ReasoningDepth } from './roles';

export interface RoomState {
  roomId: string;
  roomName: string;
  hostName: string;
  hostId: string;
  initialChips: number;
  smallBlind: number;
  bigBlind: number;
  maxPlayers: number;
  botIntelligence: 'rule' | 'deepseek'; // 机器人智能等级
  targetHands: number; // 目标对局手数（0 = 不限），达到后展示最终积分排名
  finished: boolean; // 是否已完成目标手数，进入最终排名
  spectatorSeeCards: boolean; // 观众是否可以查看底牌/胜率（上帝视角）
  handNumber: number;
  players: PlayerState[];
  gameStarted: boolean;
  phase: GamePhase;
  communityCards: Card[];
  pot: number;
  currentBet: number;
  dealerIndex: number;
  currentPlayerIndex: number;
  lastAggressorIndex: number;
  winners?: WinnerInfo[];
  spectators: string[];
}

// Socket 事件类型
export interface ClientToServerEvents {
  'room:join': (payload: { roomId: string; playerName: string; playerId?: string }, ack: (res: { success: boolean; playerId?: string; message?: string; isHost?: boolean }) => void) => void;
  'room:leave': (ack: () => void) => void;
  'game:sit': (seatIndex: number, ack: (success: boolean) => void) => void;
  'game:stand': () => void;
  'game:action': (action: PlayerAction) => void;
  'game:start': () => void;
  'game:add_bot': (payload?: { role?: string; name?: string; personality?: string }, ack?: (res: { success: boolean; message?: string; botName?: string }) => void) => void;
  'game:remove_bot': (botId: string, ack?: (res: { success: boolean; message?: string; botName?: string }) => void) => void;
  'game:spectator_toggle': (enabled: boolean) => void;
  'game:reveal': (ack?: (res: { success: boolean }) => void) => void;
  'chat:message': (text: string) => void;
}

export interface ServerToClientEvents {
  'room:state': (state: RoomState) => void;
  'game:new_hand': (info: { handNumber: number; yourCards: Card[] }) => void;
  'game:my_hand': (info: { handNumber: number; handName: string }) => void;
  'game:action_required': (prompt: ActionPrompt) => void;
  'game:phase_change': (phase: GamePhase) => void;
  'game:showdown': (result: ShowdownResult) => void;
  'game:spectator_view': (view: SpectatorView) => void;
  'game:bot_talk': (info: { playerId: string; name: string; seatIndex: number; text: string }) => void;
  'chat:message': (msg: { playerId?: string; playerName: string; text: string; timestamp: number; system?: boolean }) => void;
  'system:message': (text: string) => void;
  'error': (message: string) => void;
}
