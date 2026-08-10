import type {
  Card,
  GamePhase,
  PlayerAction,
  PlayerState,
  RoomState,
  ShowdownResult,
  SpectatorView,
  WinnerInfo,
} from '../../shared/types';
import { BOT_ROLES, DEFAULT_RULE_PARAMS, type BotRuleParams } from '../../shared/roles';
import { createDeck, dealHoleCards, shuffle, RANK_VALUE } from './deck.js';
import { compareHand, evaluateBest } from './handEvaluator.js';
import { bestHandName, computeEquity } from './equity.js';
import { appendGameEnd, appendHandPartial, appendHandRecord, createGameFile } from './handLog.js';
import type { BotDecisionRecord, HandRecord, HandSummary, LogActionType } from './handLog.js';

// 内部扩展状态：保存完整牌堆、玩家手牌等敏感信息
interface InternalPlayer extends PlayerState {
  holeCardsInternal: Card[];
}

interface InternalRoom {
  state: RoomState;
  players: InternalPlayer[];
  deck: Card[];
  // 当前下注轮起始玩家索引
  bettingRoundStartIndex: number;
  // 当前轮次已经行动过的最高下注
  lastRaiseSize: number;
  // 当前正在记录的这一手牌
  currentHand: HandRecord | null;
  // 最近几手摘要（供 DeepSeek 提示词读取）
  handSummaries: HandSummary[];
  // 本局已完成的牌手数
  totalHands: number;
  // 观众视角胜率缓存（key 变化才重算）
  spectatorViewCache: { key: string; snapshot: SpectatorView } | null;
  // 进行中的胜率计算（防止同一 key 并发重复计算）
  spectatorViewPromise: { key: string; promise: Promise<SpectatorView | null> } | null;
}

// 房间仓库
const rooms = new Map<string, InternalRoom>();

function generateRoomId(): string {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function generatePlayerId(): string {
  return 'p_' + Math.random().toString(36).substring(2, 10);
}

export function createRoom(params: {
  hostName: string;
  roomName: string;
  initialChips: number;
  smallBlind: number;
  bigBlind: number;
  maxPlayers: number;
  botIntelligence?: 'rule' | 'deepseek';
  targetHands?: number;
  spectatorSeeCards?: boolean;
}): { roomId: string; hostName: string } {
  let roomId = generateRoomId();
  while (rooms.has(roomId)) roomId = generateRoomId();

  // 房主不在此处加入，由后续 socket:join 统一加入
  const state: RoomState = {
    roomId,
    roomName: params.roomName,
    hostName: params.hostName,
    hostId: '', // 房主加入后填充
    initialChips: params.initialChips,
    smallBlind: params.smallBlind,
    bigBlind: params.bigBlind,
    maxPlayers: Math.min(16, Math.max(2, params.maxPlayers || 6)),
    botIntelligence: params.botIntelligence || 'rule',
    targetHands: Math.max(0, Math.min(100, Number(params.targetHands) || 0)),
    finished: false,
    spectatorSeeCards: params.spectatorSeeCards !== false,
    handNumber: 0,
    players: [],
    gameStarted: false,
    phase: 'waiting',
    communityCards: [],
    pot: 0,
    currentBet: 0,
    dealerIndex: -1,
    currentPlayerIndex: -1,
    lastAggressorIndex: -1,
    spectators: [],
  };

  rooms.set(roomId, {
    state,
    players: [],
    deck: [],
    bettingRoundStartIndex: 0,
    lastRaiseSize: 0,
    currentHand: null,
    handSummaries: [],
    totalHands: 0,
    spectatorViewCache: null,
    spectatorViewPromise: null,
  });
  createGameFile({
    roomId,
    roomName: params.roomName,
    initialChips: params.initialChips,
    smallBlind: params.smallBlind,
    bigBlind: params.bigBlind,
    maxPlayers: params.maxPlayers,
    botIntelligence: params.botIntelligence || 'rule',
    createdAt: Date.now(),
  });

  return { roomId, hostName: params.hostName };
}

export function roomExists(roomId: string): boolean {
  return rooms.has(roomId);
}

export function getRoom(roomId: string): InternalRoom | undefined {
  return rooms.get(roomId);
}

export function listRooms(): Array<{ roomId: string; roomName: string; playerCount: number; maxPlayers: number; hostName: string }> {
  const list = [];
  for (const room of rooms.values()) {
    list.push({
      roomId: room.state.roomId,
      roomName: room.state.roomName,
      playerCount: room.players.length,
      maxPlayers: room.state.maxPlayers,
      hostName: room.state.hostName,
    });
  }
  return list;
}

// 把内部玩家信息同步到公开 state（隐藏手牌）
function syncPlayers(room: InternalRoom): void {
  room.state.players = room.players.map(p => {
    // 剥离内部字段，避免底牌泄漏到公开状态
    const { holeCardsInternal, ...publicPlayer } = p;
    return {
      ...publicPlayer,
      holeCards: undefined, // 默认隐藏
    };
  });
}

// 给特定玩家发送的手牌（外部调用）
export function getPlayerHoleCards(roomId: string, playerId: string): Card[] {
  const room = rooms.get(roomId);
  if (!room) return [];
  const player = room.players.find(p => p.playerId === playerId);
  return player?.holeCardsInternal || [];
}

// 玩家当前最佳牌型（默认功能：推送给玩家本人）
export function getPlayerHandName(roomId: string, playerId: string): string {
  const room = rooms.get(roomId);
  if (!room) return '';
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return '';
  return bestHandName(player.holeCardsInternal, room.state.communityCards);
}

// 观众视角快照：全部在座玩家底牌 + 实时胜率（按 key 缓存，异步计算）
export function getSpectatorView(roomId: string): Promise<SpectatorView | null> {
  const room = rooms.get(roomId);
  if (!room) return Promise.resolve(null);
  const state = room.state;
  if (!state.gameStarted || state.phase === 'waiting' || state.phase === 'showdown') {
    return Promise.resolve(null);
  }
  const seated = room.players.filter(p => p.isSitting);
  if (seated.length === 0) return Promise.resolve(null);

  const activePlayerIds = seated
    .filter(p => !p.isFolded)
    .map(p => p.playerId)
    .sort();
  const communitySig = state.communityCards.map(c => `${c.rank}${c.suit}`).join(',');
  const key = `${state.handNumber}|${state.phase}|${communitySig}|${activePlayerIds.join(',')}`;

  if (room.spectatorViewCache?.key === key) {
    return Promise.resolve(room.spectatorViewCache.snapshot);
  }
  if (room.spectatorViewPromise?.key === key) {
    return room.spectatorViewPromise.promise;
  }

  const holeCards: Record<string, Card[]> = {};
  for (const p of seated) {
    holeCards[p.playerId] = [...p.holeCardsInternal];
  }

  const promise = computeEquity({
    handNumber: state.handNumber,
    phase: state.phase,
    communityCards: [...state.communityCards],
    holeCards,
    activePlayerIds,
  })
    .then(snapshot => {
      room.spectatorViewCache = { key, snapshot };
      return snapshot;
    })
    .finally(() => {
      if (room.spectatorViewPromise?.key === key) {
        room.spectatorViewPromise = null;
      }
    });

  room.spectatorViewPromise = { key, promise };
  return promise;
}

// 玩家加入房间（以观战者身份）
export function addPlayer(roomId: string, playerName: string): { playerId: string } | { error: string } {
  const room = rooms.get(roomId);
  if (!room) return { error: '房间不存在' };
  if (room.players.length >= room.state.maxPlayers) {
    // 允许观战
    const playerId = generatePlayerId();
    room.state.spectators.push(playerId);
    return { playerId };
  }
  const playerId = generatePlayerId();
  const player: InternalPlayer = {
    playerId,
    name: playerName,
    chips: room.state.initialChips,
    score: 0,
    seatIndex: -1,
    isSitting: false,
    isFolded: false,
    isAllIn: false,
    hasActed: false,
    currentBet: 0,
    totalBetThisHand: 0,
    holeCardsInternal: [],
    isConnected: true,
  };
  room.players.push(player);
  // 第一个加入的玩家成为房主，自动入座 0 号座位
  if (!room.state.hostId) {
    room.state.hostId = playerId;
    room.state.hostName = playerName;
    player.seatIndex = 0;
    player.isSitting = true;
  } else {
    // 默认以观众身份进入（未入座前可查看全部底牌与实时胜率）；入座后自动退出观众
    if (!room.state.spectators.includes(playerId)) {
      room.state.spectators.push(playerId);
    }
  }
  syncPlayers(room);
  return { playerId };
}

export function removePlayer(roomId: string, playerId: string): void {
  const room = rooms.get(roomId);
  if (!room) return;
  room.players = room.players.filter(p => p.playerId !== playerId);
  room.state.spectators = room.state.spectators.filter(id => id !== playerId);
  // 如果房主离开，转让房主给第一个真人；若只剩机器人则删除房间
  if (room.state.hostId === playerId) {
    const humans = room.players.filter(p => !p.isBot);
    if (humans.length > 0) {
      room.state.hostId = humans[0].playerId;
      room.state.hostName = humans[0].name;
    } else {
      closeGameLog(room);
      rooms.delete(roomId);
      return;
    }
  }
  // 如果房间空了，删除房间
  if (room.players.length === 0) {
    closeGameLog(room);
    rooms.delete(roomId);
    return;
  }
  syncPlayers(room);
}

// 机器人名字池
const BOT_NAMES = ['阿尔法', '贝塔', '伽马', '德尔塔', '艾普西龙', '泽塔', '伊塔', '西塔', '艾欧塔', '卡帕'];

// 房主添加机器人到第一个空座位
export function addBot(roomId: string, options?: { role?: string; name?: string; personality?: string }): { success: boolean; botName?: string; message?: string } {
  const room = rooms.get(roomId);
  if (!room) return { success: false, message: '房间不存在' };
  if (room.state.gameStarted) return { success: false, message: '游戏进行中无法添加机器人' };

  // 找第一个空座位
  const seatedSeats = room.players.filter(p => p.isSitting).map(p => p.seatIndex);
  let seatIndex = -1;
  for (let i = 0; i < room.state.maxPlayers; i++) {
    if (!seatedSeats.includes(i)) { seatIndex = i; break; }
  }
  if (seatIndex < 0) return { success: false, message: '没有空座位' };

  const botCount = room.players.filter(p => p.isBot).length;
  const customName = options?.name?.trim();
  const botName = customName || `机器人·${BOT_NAMES[botCount % BOT_NAMES.length]}`;
  // 未指定角色时随机一个预设角色
  const roleKey = options?.role || 'random';
  const role = roleKey === 'random'
    ? BOT_ROLES[Math.floor(Math.random() * BOT_ROLES.length)]
    : BOT_ROLES.find(r => r.key === roleKey);
  const personality = options?.personality?.trim() || role?.personality || '';

  const bot: InternalPlayer = {
    playerId: generatePlayerId(),
    name: botName,
    chips: room.state.initialChips,
    score: 0,
    seatIndex,
    isSitting: true,
    isFolded: false,
    isAllIn: false,
    hasActed: false,
    currentBet: 0,
    totalBetThisHand: 0,
    holeCardsInternal: [],
    isConnected: true,
    isBot: true,
    personality,
    roleKey: role?.key,
    personaPrompt: options?.personality?.trim() ? '' : role?.prompt || '',
  };
  room.players.push(bot);
  syncPlayers(room);
  return { success: true, botName };
}

// 房主移除机器人（仅等待阶段，避免中途移除导致牌局状态错乱）
export function removeBot(roomId: string, botId: string): { success: boolean; message?: string; botName?: string } {
  const room = rooms.get(roomId);
  if (!room) return { success: false, message: '房间不存在' };
  if (room.state.gameStarted) return { success: false, message: '游戏进行中无法移除机器人' };
  const bot = room.players.find(p => p.playerId === botId && p.isBot);
  if (!bot) return { success: false, message: '该玩家不是机器人' };
  room.players = room.players.filter(p => p.playerId !== botId);
  room.state.spectators = room.state.spectators.filter(id => id !== botId);
  syncPlayers(room);
  return { success: true, botName: bot.name };
}

// 记录机器人的决策输入输出到当前手牌日志（供日后分析）
export function recordBotDecision(
  roomId: string,
  playerId: string,
  decision: {
    source?: 'deepseek' | 'rule';
    action: PlayerAction;
    analysis?: string;
    reason?: string;
    talk?: string | null;
    bluff?: boolean;
    debug?: { systemPrompt: string; userPrompt: string; rawOutput: string };
  },
): void {
  const room = rooms.get(roomId);
  if (!room || !room.currentHand) return;
  const player = room.players.find(p => p.playerId === playerId);
  const record: BotDecisionRecord = {
    playerId,
    name: player?.name || '',
    roleKey: player?.roleKey,
    street: room.state.phase,
    source: decision.source === 'deepseek' ? 'deepseek' : 'rule',
    action: decision.action,
    analysis: decision.analysis,
    reason: decision.reason,
    talk: decision.talk,
    bluff: decision.bluff,
    systemPrompt: decision.debug?.systemPrompt,
    userPrompt: decision.debug?.userPrompt,
    rawOutput: decision.debug?.rawOutput,
  };
  room.currentHand.botDecisions.push(record);
}

// 机器人决策：根据手牌强度返回行动
export function getBotAction(roomId: string, playerId: string): PlayerAction {
  const room = rooms.get(roomId);
  if (!room) return { type: 'fold' };
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return { type: 'fold' };

  const state = room.state;
  const callAmount = state.currentBet - player.currentBet;

  // 手牌强度（1-10）
  let strength: number;
  if (state.phase === 'preflop') {
    strength = preflopStrength(player.holeCardsInternal);
  } else {
    const seven = [...player.holeCardsInternal, ...state.communityCards];
    strength = evaluateBest(seven).rank;
  }

  const roll = Math.random();

  // 每个角色拥有独立的策略参数
  const params = BOT_ROLES.find(r => r.key === player.roleKey)?.ruleParams || DEFAULT_RULE_PARAMS;

  // 强牌（8+）
  if (strength >= 8) {
    if (roll < params.raiseChanceStrong) return { type: 'raise', amount: botRaiseAmount(room, player, params.raiseSize) };
    return callAmount > 0 ? { type: 'call' } : { type: 'check' };
  }
  // 中强（6-7）：加注概率 + 角色诈唬率
  if (strength >= 6) {
    if (roll < params.raiseChanceMedium + params.bluffRate) return { type: 'raise', amount: botRaiseAmount(room, player, params.raiseSize) };
    if (callAmount > 0) return { type: 'call' };
    return { type: 'check' };
  }
  // 中等（4-5）
  if (strength >= 4) {
    if (callAmount > 0) return roll < params.foldChanceMedium ? { type: 'fold' } : { type: 'call' };
    return { type: 'check' };
  }
  // 弱牌（1-3）
  if (callAmount > 0 && roll < params.foldChanceWeak) return { type: 'fold' };
  if (callAmount > 0) return { type: 'call' };
  return { type: 'check' };
}

// 翻前手牌粗略强度
function preflopStrength(cards: Card[]): number {
  if (cards.length < 2) return 1;
  const [a, b] = cards;
  const va = RANK_VALUE[a.rank];
  const vb = RANK_VALUE[b.rank];
  if (va === vb) {
    if (va >= 13) return 10;
    if (va >= 10) return 8;
    if (va >= 7) return 6;
    return 4;
  }
  const hi = Math.max(va, vb);
  const lo = Math.min(va, vb);
  const suited = a.suit === b.suit ? 1 : 0;
  if (hi >= 13 && lo >= 12) return 9;
  if (hi >= 13 && lo >= 11) return 8;
  if (hi >= 13 && lo >= 10) return 7;
  if (hi >= 12 && lo >= 9) return 6;
  if (hi >= 11 && lo >= 8) return 5;
  if (hi >= 10 && lo >= 8 && suited) return 5;
  if (hi >= 10 && lo >= 7) return 4;
  if (hi >= 9 && suited) return 3;
  return 2;
}

// 机器人加注金额（不低于最小加注，最多全下）
function botRaiseAmount(room: InternalRoom, player: InternalPlayer, sizing: BotRuleParams['raiseSize'] = 'standard'): number {
  const state = room.state;
  const minRaise = state.currentBet + room.lastRaiseSize;
  const maxExtra = Math.max(state.bigBlind * 4, state.currentBet);
  let target: number;
  switch (sizing) {
    case 'small':
      target = minRaise + Math.floor(maxExtra * 0.4);
      break;
    case 'pot':
      target = minRaise + Math.floor(maxExtra * 1.1);
      break;
    case 'large':
      target = minRaise + Math.floor(maxExtra * 1.6);
      break;
    default:
      target = minRaise + Math.floor(maxExtra * 0.7);
      break;
  }
  return Math.min(target, player.currentBet + player.chips);
}

// ===== 以下辅助函数供 DeepSeek 机器人 prompt 构建使用 =====

// 相对庄家的位置标签
export function getPositionLabel(state: RoomState, player: PlayerState): string {
  if (!state.gameStarted || state.dealerIndex < 0 || player.seatIndex < 0) return '';
  const maxSeats = state.maxPlayers;
  const relative = (player.seatIndex - state.dealerIndex + maxSeats) % maxSeats;
  const seatedCount = state.players.filter(p => p.isSitting).length;
  if (relative === 0) return '庄家（BTN）';
  if (relative === 1) return '小盲（SB）';
  if (relative === 2) return '大盲（BB）';
  if (seatedCount <= 4) return '枪口（UTG）';
  if (seatedCount === 5) return '中间位（MP）';
  const positions = ['枪口（UTG）', '枪口+1（UTG+1）', '中间位（MP）', '关煞位（CO）'];
  return positions[Math.min(relative - 3, positions.length - 1)] || '中间位';
}

// 本街行动历史（按座位顺序拼接）
export function getStreetActionHistory(state: RoomState): string {
  const label: Record<string, string> = { fold: '弃牌', check: '过牌', call: '跟注', raise: '加注', allin: '全下' };
  const acted = state.players
    .filter(p => p.isSitting && p.lastAction)
    .sort((a, b) => a.seatIndex - b.seatIndex);
  if (acted.length === 0) return '你第一个行动';
  return acted
    .map(p => `${p.name} ${label[p.lastAction!] || p.lastAction}${p.currentBet > 0 ? ` ${p.currentBet}` : ''}`)
    .join(' → ');
}

// 公共牌牌面结构描述
export function describeBoardTexture(cards: Card[]): string {
  if (cards.length < 3) return '（暂无公共牌）';
  const ranks = cards.map(c => c.rank);
  const rankValues = ranks.map(r => RANK_VALUE[r] ?? 0).sort((a, b) => a - b);
  const paired = new Set(ranks).size < ranks.length;
  const straightDraw = rankValues.some((v, i) => i > 0 && rankValues[i] - rankValues[i - 1] === 1);
  const suitCounts = new Map<string, number>();
  for (const c of cards) suitCounts.set(c.suit, (suitCounts.get(c.suit) || 0) + 1);
  const flushDraw = [...suitCounts.values()].some(n => n >= 3);
  const parts = [
    paired ? '有公对' : '无公对',
    flushDraw ? '有同花面' : '无同花面',
    straightDraw ? '有顺子面' : '无顺子面',
  ];
  const wet = paired || flushDraw || straightDraw;
  return `${wet ? '湿润' : '干燥'}牌面；${parts.join('，')}`;
}

// 底池赔率提示
export function potOddsLine(state: RoomState, player: PlayerState): string {
  const callAmount = Math.max(0, state.currentBet - player.currentBet);
  if (callAmount <= 0) return '无需跟注（可过牌）';
  const need = Math.round((callAmount / (state.pot + callAmount)) * 100);
  return `跟注 ${callAmount}，底池 ${state.pot}，约需 ${need}% 胜率才划算`;
}

export function setPlayerConnection(roomId: string, playerId: string, connected: boolean): void {
  const room = rooms.get(roomId);
  if (!room) return;
  const player = room.players.find(p => p.playerId === playerId);
  if (player) player.isConnected = connected;
}

// 玩家离开房间时的弃牌处理（防止游戏卡死）
export function foldPlayerOnLeave(roomId: string, playerId: string): boolean {
  const room = rooms.get(roomId);
  if (!room) return false;
  if (!room.state.gameStarted) return false;
  if (room.state.phase === 'showdown' || room.state.phase === 'waiting') return false;
  const player = room.players.find(p => p.playerId === playerId);
  if (!player || !player.isSitting || player.isFolded) return false;
  player.isFolded = true;
  player.foldedLastHand = true;
  player.lastAction = 'fold';
  recordHandAction(room, player, 'fold', undefined, player.currentBet, room.state.pot);
  advanceTurn(room);
  syncPlayers(room);
  return true;
}

// 玩家入座（筹码不足时自动补 initialChips）
export function sitDown(roomId: string, playerId: string, seatIndex: number): boolean {
  const room = rooms.get(roomId);
  if (!room) return false;
  if (room.state.gameStarted) return false;
  if (seatIndex < 0 || seatIndex >= room.state.maxPlayers) return false;
  // 座位已被占
  if (room.players.some(p => p.seatIndex === seatIndex)) return false;
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return false;
  player.seatIndex = seatIndex;
  player.isSitting = true;
  // 观众入座后不再是观众（防止继续收到透视数据）
  room.state.spectators = room.state.spectators.filter(id => id !== playerId);
  // 筹码不足时自动补码
  if (player.chips <= 0) {
    player.chips = room.state.initialChips;
  }
  syncPlayers(room);
  return true;
}

export function standUp(roomId: string, playerId: string): boolean {
  const room = rooms.get(roomId);
  if (!room) return false;
  if (room.state.gameStarted) return false;
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return false;
  player.seatIndex = -1;
  player.isSitting = false;
  // 离席后转为观众：可查看全部底牌与实时胜率
  if (!room.state.spectators.includes(playerId)) {
    room.state.spectators.push(playerId);
  }
  syncPlayers(room);
  return true;
}

// 获取入座玩家（按座位顺序）
function getSeatedPlayers(room: InternalRoom): InternalPlayer[] {
  return room.players
    .filter(p => p.isSitting)
    .sort((a, b) => a.seatIndex - b.seatIndex);
}

// 开始新一手牌
export function startNewHand(roomId: string, playerId: string): { success: boolean; message?: string } {
  const room = rooms.get(roomId);
  if (!room) return { success: false, message: '房间不存在' };
  if (room.state.hostId !== playerId) return { success: false, message: '只有房主可以开始游戏' };
  const seated = getSeatedPlayers(room);
  if (seated.length < 2) return { success: false, message: '至少需要 2 名玩家入座' };
  if (room.state.gameStarted) return { success: false, message: '游戏已开始' };

  // 上一轮达到目标手数后，重新开始新的一轮：积分清零
  if (room.state.finished) {
    room.state.finished = false;
    room.state.handNumber = 0;
    for (const p of room.players) {
      p.score = 0;
    }
  }

  room.state.gameStarted = true;
  room.state.handNumber += 1;
  room.state.phase = 'preflop';
  room.state.communityCards = [];
  room.state.pot = 0;
  room.state.currentBet = 0;
  room.state.winners = undefined;
  room.state.lastAggressorIndex = -1;
  room.lastRaiseSize = room.state.bigBlind;

  // 重置玩家状态
  for (const p of room.players) {
    p.isFolded = false;
    p.foldedLastHand = false;
    p.isAllIn = false;
    p.hasActed = false;
    p.currentBet = 0;
    p.totalBetThisHand = 0;
    p.holeCardsInternal = [];
    p.lastAction = undefined;
    p.showCards = false;
  }

  // 移动庄家位
  if (room.state.dealerIndex < 0) {
    room.state.dealerIndex = seated[0].seatIndex;
  } else {
    room.state.dealerIndex = nextActiveSeat(room, room.state.dealerIndex);
  }

  // 洗牌发牌
  room.deck = shuffle(createDeck());
  for (const p of seated) {
    const { dealt, remaining } = dealHoleCards(room.deck, 2);
    p.holeCardsInternal = dealt;
    room.deck = remaining;
  }

  // 下盲注
  const sbIndex = nextActiveSeat(room, room.state.dealerIndex);
  const bbIndex = nextActiveSeat(room, sbIndex);
  const sbPlayer = room.players.find(p => p.seatIndex === sbIndex);
  const bbPlayer = room.players.find(p => p.seatIndex === bbIndex);
  // 初始化这一手的完整记录
  room.currentHand = {
    type: 'hand',
    handNumber: room.state.handNumber,
    startedAt: Date.now(),
    dealerSeat: room.state.dealerIndex,
    players: room.players.map(p => ({
      playerId: p.playerId,
      name: p.name,
      seatIndex: p.seatIndex,
      isBot: p.isBot,
      roleKey: p.roleKey,
      personality: p.personality,
      chips: p.chips,
      score: p.score,
    })),
    holeCards: {},
    streets: [{ street: 'preflop', communityCards: [], actions: [] }],
    botDecisions: [],
    result: { communityCards: [], winners: [], pot: 0, endedAt: 0 },
  };
  if (sbPlayer && bbPlayer) {
    postBlind(sbPlayer, room.state.smallBlind, room);
    postBlind(bbPlayer, room.state.bigBlind, room);
    room.state.currentBet = room.state.bigBlind;
  }

  // 翻前从大盲下家开始行动
  room.state.currentPlayerIndex = nextActiveSeat(room, bbIndex);
  room.bettingRoundStartIndex = room.state.currentPlayerIndex;
  syncPlayers(room);
  return { success: true };
}

function postBlind(player: InternalPlayer, amount: number, room: InternalRoom): void {
  const actual = Math.min(amount, Math.max(0, player.chips));
  player.chips -= actual;
  player.currentBet = actual;
  player.totalBetThisHand = actual;
  room.state.pot += actual;
  recordHandAction(room, player, 'blind', actual, player.currentBet, room.state.pot);
  if (player.chips <= 0) player.isAllIn = true;
}

// 记录一条行动到当前手牌日志
function recordHandAction(
  room: InternalRoom,
  player: InternalPlayer,
  action: LogActionType,
  amount: number | undefined,
  streetBet: number,
  potAfter: number,
): void {
  if (!room.currentHand) return;
  const street = room.currentHand.streets[room.currentHand.streets.length - 1];
  street.actions.push({
    seatIndex: player.seatIndex,
    playerId: player.playerId,
    name: player.name,
    action,
    amount,
    streetBet,
    potAfter,
  });
}

// 一手结束：补齐底牌与结果，写入对局文件
function finalizeHandRecord(room: InternalRoom, finalPot: number): void {
  if (!room.currentHand) return;
  try {
    const h = room.currentHand;
    fillHoleCards(room);
  h.result = {
    communityCards: [...room.state.communityCards],
    winners: (room.state.winners || []).map(w => ({
      playerId: w.playerId,
      amount: w.amount,
      handName: w.hand?.name,
    })),
    pot: finalPot,
    endedAt: Date.now(),
  };
  appendHandRecord(room.state.roomId, h);
  // 生成跨手摘要并保留最近 6 手
  room.handSummaries.push({
    handNumber: h.handNumber,
    winners: (room.state.winners || []).map(w => ({
      playerId: w.playerId,
      name: room.players.find(p => p.playerId === w.playerId)?.name || '',
      amount: w.amount,
    })),
    pot: finalPot,
    players: room.players.map(p => {
      const wonAmount = (room.state.winners || []).find(w => w.playerId === p.playerId)?.amount || 0;
      const raises = h.streets
        .flatMap(s => s.actions)
        .filter(a => a.playerId === p.playerId && (a.action === 'raise' || a.action === 'allin')).length;
      return {
        playerId: p.playerId,
        name: p.name,
        seatIndex: p.seatIndex,
        isBot: p.isBot,
        roleKey: p.roleKey,
        folded: p.isFolded,
        won: (room.state.winners || []).some(w => w.playerId === p.playerId),
        net: wonAmount - p.totalBetThisHand,
        raised: raises,
        allIn: p.isAllIn,
      };
    }),
  });
    if (room.handSummaries.length > 6) room.handSummaries.shift();
    room.totalHands += 1;
    room.currentHand = null;
  } catch (err) {
    console.warn('[handLog] 归档手牌失败（不影响对局继续）:', err instanceof Error ? err.message : err);
  }
}

// 把当前底牌填入记录（部分落盘与最终归档共用）
function fillHoleCards(room: InternalRoom): void {
  if (!room.currentHand) return;
  room.currentHand.holeCards = {};
  for (const p of room.players) {
    room.currentHand.holeCards[p.playerId] = p.holeCardsInternal;
  }
}

// 对局文件收尾（房间关闭时）
function closeGameLog(room: InternalRoom): void {
  try {
    if (room.currentHand) {
      finalizeHandRecord(room, room.state.pot);
    }
    appendGameEnd(room.state.roomId, Date.now(), room.totalHands);
  } catch (err) {
    console.warn('[handLog] 收尾对局记录失败:', err instanceof Error ? err.message : err);
  }
}

// 找下一个未弃牌、未全下的座位
function nextActiveSeat(room: InternalRoom, fromSeat: number): number {
  const seated = getSeatedPlayers(room).map(p => p.seatIndex);
  if (seated.length === 0) return -1;
  const maxSeat = room.state.maxPlayers;
  for (let i = 1; i <= maxSeat; i++) {
    const seat = (fromSeat + i) % maxSeat;
    if (!seated.includes(seat)) continue;
    const player = room.players.find(p => p.seatIndex === seat);
    if (!player) continue;
    if (player.isFolded || player.isAllIn) continue;
    return seat;
  }
  return -1;
}

// 处理玩家行动
export function handleAction(roomId: string, playerId: string, action: PlayerAction): { success: boolean; message?: string } {
  const room = rooms.get(roomId);
  if (!room) return { success: false, message: '房间不存在' };
  if (!room.state.gameStarted) return { success: false, message: '游戏未开始' };
  if (room.state.phase === 'showdown') return { success: false, message: '本手已结束' };

  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return { success: false, message: '玩家不存在' };
  if (player.seatIndex !== room.state.currentPlayerIndex) return { success: false, message: '当前不是你的回合' };
  if (player.isFolded || player.isAllIn) return { success: false, message: '你已无法行动' };

  const callAmount = room.state.currentBet - player.currentBet;
  let actedAmount: number | undefined;

  switch (action.type) {
    case 'fold': {
      player.isFolded = true;
      player.foldedLastHand = true;
      player.lastAction = 'fold';
      break;
    }
    case 'check': {
      if (callAmount > 0) return { success: false, message: '当前需要跟注' };
      player.lastAction = 'check';
      break;
    }
    case 'call': {
      if (callAmount <= 0) return { success: false, message: '当前无需跟注，请过牌' };
      const actual = Math.min(callAmount, Math.max(0, player.chips));
      player.chips -= actual;
      player.currentBet += actual;
      player.totalBetThisHand += actual;
      room.state.pot += actual;
      if (player.chips <= 0) player.isAllIn = true;
      player.lastAction = 'call';
      actedAmount = actual;
      break;
    }
    case 'raise': {
      const raiseTo = action.amount || 0;
      if (raiseTo <= room.state.currentBet) return { success: false, message: '加注金额必须高于当前下注' };
      let additional = raiseTo - player.currentBet;
      const isAllIn = additional >= player.chips;
      additional = Math.min(additional, Math.max(0, player.chips));
      // 最小加注 = 上次加注幅度；全下时可以低于最小加注
      const minRaise = room.state.currentBet + room.lastRaiseSize;
      const totalBetAfter = player.currentBet + additional;
      if (totalBetAfter < minRaise && !isAllIn) {
        return { success: false, message: `最小加注到 ${minRaise}` };
      }
      player.chips -= additional;
      player.currentBet = totalBetAfter;
      player.totalBetThisHand += additional;
      room.state.pot += additional;
      if (totalBetAfter > room.state.currentBet) {
        room.lastRaiseSize = totalBetAfter - room.state.currentBet;
        room.state.currentBet = totalBetAfter;
        room.state.lastAggressorIndex = player.seatIndex;
        // 加注后，其他玩家需要重新行动
        for (const p of room.players) {
          if (p.playerId !== playerId && !p.isFolded && !p.isAllIn) {
            p.hasActed = false;
          }
        }
      }
      if (player.chips <= 0) player.isAllIn = true;
      player.lastAction = 'raise';
      actedAmount = totalBetAfter;
      break;
    }
    case 'allin': {
      const allInAdditional = Math.max(0, player.chips);
      const allInAmount = player.currentBet + allInAdditional;
      if (allInAmount > room.state.currentBet) {
        // 全下构成加注
        const raiseDelta = allInAmount - room.state.currentBet;
        if (raiseDelta >= room.lastRaiseSize) {
          room.lastRaiseSize = raiseDelta;
        }
        room.state.currentBet = allInAmount;
        room.state.lastAggressorIndex = player.seatIndex;
        for (const p of room.players) {
          if (p.playerId !== playerId && !p.isFolded && !p.isAllIn) {
            p.hasActed = false;
          }
        }
      }
      player.chips -= allInAdditional;
      player.currentBet = allInAmount;
      player.totalBetThisHand += allInAdditional;
      room.state.pot += allInAdditional;
      player.isAllIn = true;
      player.lastAction = 'allin';
      actedAmount = allInAmount;
      break;
    }
    default:
      return { success: false, message: '未知操作' };
  }

  recordHandAction(room, player, action.type, actedAmount, player.currentBet, room.state.pot);
  player.hasActed = true;
  advanceTurn(room);
  syncPlayers(room);
  return { success: true };
}

// 推进到下一玩家或下一阶段
function advanceTurn(room: InternalRoom): void {
  // 仅剩 1 人未弃牌 → 直接结束
  const activePlayers = room.players.filter(p => p.isSitting && !p.isFolded);
  if (activePlayers.length <= 1) {
    endHand(room);
    return;
  }

  // 判断本轮是否结束：
  // 所有未弃牌、未全下的玩家都已行动（hasActed），且下注额都匹配当前最高下注
  const stillToAct: InternalPlayer[] = [];
  for (const p of room.players) {
    if (!p.isSitting) continue;
    if (p.isFolded) continue;
    if (p.isAllIn) continue;
    if (!p.hasActed || p.currentBet !== room.state.currentBet) {
      stillToAct.push(p);
    }
  }

  if (stillToAct.length === 0) {
    // 本轮结束，进入下一阶段
    advancePhase(room);
    return;
  }

  // 找下一个需要行动的玩家
  const next = nextActiveSeat(room, room.state.currentPlayerIndex);
  room.state.currentPlayerIndex = next;
}

function advancePhase(room: InternalRoom): void {
  // 重置本轮下注
  for (const p of room.players) {
    p.currentBet = 0;
    p.hasActed = false;
    p.lastAction = undefined;
  }
  room.state.currentBet = 0;
  room.state.lastAggressorIndex = -1;
  room.lastRaiseSize = room.state.bigBlind;

  switch (room.state.phase) {
    case 'preflop':
      room.state.phase = 'flop';
      // 发 3 张公共牌（烧 1 张）
      const { remaining: afterBurn1 } = dealHoleCards(room.deck, 1);
      room.deck = afterBurn1;
      const { dealt: flop, remaining: afterFlop } = dealHoleCards(room.deck, 3);
      room.state.communityCards.push(...flop);
      room.deck = afterFlop;
      break;
    case 'flop':
      room.state.phase = 'turn';
      const { remaining: afterBurn2 } = dealHoleCards(room.deck, 1);
      room.deck = afterBurn2;
      const { dealt: turn, remaining: afterTurn } = dealHoleCards(room.deck, 1);
      room.state.communityCards.push(...turn);
      room.deck = afterTurn;
      break;
    case 'turn':
      room.state.phase = 'river';
      const { remaining: afterBurn3 } = dealHoleCards(room.deck, 1);
      room.deck = afterBurn3;
      const { dealt: river, remaining: afterRiver } = dealHoleCards(room.deck, 1);
      room.state.communityCards.push(...river);
      room.deck = afterRiver;
      break;
    case 'river':
      // 摊牌
      showdown(room);
      return;
  }

  // 记录新一街的公共牌与行动序列
  if (room.currentHand) {
    room.currentHand.streets.push({
      street: room.state.phase as 'flop' | 'turn' | 'river',
      communityCards: [...room.state.communityCards],
      actions: [],
    });
    // 街级增量落盘：即使服务中途崩溃，已完成的街也能保留
    fillHoleCards(room);
    appendHandPartial(room.state.roomId, room.currentHand);
  }

  // 翻后从庄家左手开始（第一个未弃牌玩家）
  room.state.currentPlayerIndex = nextActiveSeat(room, room.state.dealerIndex);
  room.bettingRoundStartIndex = room.state.currentPlayerIndex;

  // 检查是否所有玩家都全下 → 直接发完剩余公共牌
  const canAct = room.players.filter(p => p.isSitting && !p.isFolded && !p.isAllIn);
  if (canAct.length <= 1) {
    // 自动推进到下一阶段
    advancePhase(room);
    return;
  }
}

function endHand(room: InternalRoom): void {
  // 只剩 1 人，直接获胜
  const remaining = room.players.filter(p => p.isSitting && !p.isFolded);
  if (remaining.length === 1) {
    const winner = remaining[0];
    const finalPot = room.state.pot;
    winner.chips += finalPot;
    room.state.winners = [{ playerId: winner.playerId, amount: finalPot }];
    room.state.pot = 0;
    room.state.phase = 'showdown';
    winner.showCards = true; // 公开赢家手牌，与 showdown() 行为一致
    updateScores(room);
    syncPlayers(room);
    finalizeHandRecord(room, finalPot);
    return;
  }
  showdown(room);
}

function showdown(room: InternalRoom): void {
  room.state.phase = 'showdown';
  const finalPot = room.state.pot;
  const contenders = room.players.filter(p => p.isSitting && !p.isFolded);

  // 评估每位玩家最佳牌型
  const evaluations = contenders.map(p => {
    const seven = [...p.holeCardsInternal, ...room.state.communityCards];
    return {
      player: p,
      hand: evaluateBest(seven),
    };
  });

  // 找出最强牌型
  evaluations.sort((a, b) => compareHand(b.hand, a.hand));
  const bestHand = evaluations[0].hand;
  const winners = evaluations.filter(e => compareHand(e.hand, bestHand) === 0);

  // 平分底池
  const share = Math.floor(room.state.pot / winners.length);
  const remainder = room.state.pot - share * winners.length;
  room.state.winners = winners.map((w, idx) => ({
    playerId: w.player.playerId,
    amount: share + (idx === 0 ? remainder : 0),
    hand: w.hand,
  }));
  for (const w of winners) {
    w.player.chips += share;
  }
  if (remainder > 0) {
    winners[0].player.chips += remainder;
  }
  room.state.pot = 0;

  // 更新积分
  updateScores(room);

  // 标记摊牌玩家公开手牌
  for (const e of evaluations) {
    e.player.showCards = true;
  }
  syncPlayers(room);
  finalizeHandRecord(room, finalPot);
}

// 本手结束后更新各玩家积分（净盈亏 = 赢得的底池 - 本手下注总额）
function updateScores(room: InternalRoom): void {
  for (const p of room.players) {
    if (!p.isSitting) continue;
    const won = room.state.winners?.find(w => w.playerId === p.playerId);
    const wonAmount = won ? won.amount : 0;
    p.score += wonAmount - p.totalBetThisHand;
  }
}

// 获取摊牌结果详情
export function getShowdownResult(roomId: string): ShowdownResult | null {
  const room = rooms.get(roomId);
  if (!room || !room.state.winners) return null;
  if (room.state.phase !== 'showdown' && room.state.phase !== 'waiting') return null;
  const revealed = room.players
    .filter(p => p.isSitting && p.showCards)
    .map(p => {
      const seven = [...p.holeCardsInternal, ...room.state.communityCards];
      return {
        playerId: p.playerId,
        holeCards: p.holeCardsInternal,
        // 牌数不足（如翻前全弃直接获胜）时无法评牌型，仅亮出底牌，避免抛异常
        hand: seven.length >= 5 ? evaluateBest(seven) : undefined,
      };
    });
  return {
    winners: room.state.winners,
    playersRevealed: revealed,
  };
}

// 准备下一手
export function readyForNextHand(roomId: string): void {
  const room = rooms.get(roomId);
  if (!room) return;
  room.state.gameStarted = false;
  room.state.phase = 'waiting';
  // 保留上一手的结果（赢家、公共牌、亮牌玩家的手牌），等待房主开始下一手期间可核查
  room.state.currentBet = 0;
  room.state.currentPlayerIndex = -1;
  room.state.lastAggressorIndex = -1;
  for (const p of room.players) {
    p.currentBet = 0;
    p.totalBetThisHand = 0;
    p.hasActed = false;
    p.isFolded = false;
    p.isAllIn = false;
    p.lastAction = undefined;
    // 筹码归零时自动离座
    if (p.isSitting && p.chips <= 0) {
      p.seatIndex = -1;
      p.isSitting = false;
      // 破产离座也转为观众
      if (!room.state.spectators.includes(p.playerId)) {
        room.state.spectators.push(p.playerId);
      }
    }
  }
  syncPlayers(room);

  // 达到目标手数后停止自动开新局，进入最终积分排名
  if (room.state.targetHands > 0 && room.state.handNumber >= room.state.targetHands) {
    room.state.finished = true;
  }
}

// 获取当前应行动玩家的提示信息
export function getActionPrompt(roomId: string, playerId: string) {
  const room = rooms.get(roomId);
  if (!room) return null;
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return null;
  if (player.seatIndex !== room.state.currentPlayerIndex) return null;
  if (player.isFolded || player.isAllIn) return null;

  const callAmount = room.state.currentBet - player.currentBet;
  return {
    playerId,
    callAmount: Math.max(0, callAmount),
    // 以下都是“加注到（raise-to）”语义，与 handleAction 中的校验保持一致
    minRaise: room.state.currentBet + room.lastRaiseSize,
    maxRaise: player.currentBet + player.chips,
    canCheck: callAmount === 0,
    canCall: callAmount > 0,
    bigBlind: room.state.bigBlind,
    pot: room.state.pot,
  };
}

// 公开状态（屏蔽他人手牌）
export function getPublicState(roomId: string): RoomState | null {
  const room = rooms.get(roomId);
  if (!room) return null;
  return room.state;
}
