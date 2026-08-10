import type { Server, Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '../../shared/types';
import type { PlayerAction } from '../../shared/types';
import { BOT_ROLES } from '../../shared/roles';
import {
  addBot,
  addPlayer,
  foldPlayerOnLeave,
  getActionPrompt,
  getPlayerHoleCards,
  getPublicState,
  getShowdownResult,
  getRoom,
  getPlayerHandName,
  getSpectatorView,
  handleAction,
  recordBotDecision,
  readyForNextHand,
  removePlayer,
  roomExists,
  removeBot,
  setPlayerConnection,
  sitDown,
  standUp,
  startNewHand,
} from './engine.js';
import { decideBotAction, generatePostHandTalk } from './botAI.js';

type SioServer = Server<ClientToServerEvents, ServerToClientEvents>;
type SioSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

// socket.id -> { roomId, playerId }
const sessionMap = new Map<string, { roomId: string; playerId: string }>();

// 正在排队机器人行动的房间（防止重复调度）
const pendingBotRooms = new Set<string>();
// 已开启“上帝视角”的 socket（仅房主，测试用）：与观众一样接收全部底牌 + 胜率
const revealViewSockets = new Set<string>();
// 机器人发言限频：每个房间最近一次发言时间
const lastBotTalkAt = new Map<string, number>();
// 人类玩家行动超时定时器（10 秒自动操作）
const pendingActionTimers = new Map<string, ReturnType<typeof setTimeout>>();
const HUMAN_ACTION_TIMEOUT_MS = 10000;
const DEAL_HAND_TIMEOUT_MS = 15000;
// 记录每个房间“本手是否已提示过第一个玩家”（发牌动画期间给 15 秒）
const handFirstPrompt = new Map<string, number>();
// 断线宽限：玩家在宽限期内重连则不弃牌（键：roomId:playerId）
const disconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
const DISCONNECT_GRACE_MS = 20000;

function clearDisconnectTimer(roomId: string, playerId: string): void {
  const key = `${roomId}:${playerId}`;
  const timer = disconnectTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    disconnectTimers.delete(key);
  }
}

function scheduleDisconnectFold(io: SioServer, roomId: string, playerId: string, playerName: string): void {
  const key = `${roomId}:${playerId}`;
  clearDisconnectTimer(roomId, playerId);
  const timer = setTimeout(() => {
    disconnectTimers.delete(key);
    if (!roomExists(roomId)) return;
    const player = getRoom(roomId)?.players.find(p => p.playerId === playerId);
    if (!player || player.isConnected || !player.isSitting) return;
    const didFold = foldPlayerOnLeave(roomId, playerId);
    if (didFold) {
      io.to(roomId).emit('system:message', `${playerName} 弃牌（长时间断线）`);
    }
    broadcastRoomState(io, roomId);
    const state = getPublicState(roomId);
    if (state?.phase === 'showdown') {
      const showdownResult = getShowdownResult(roomId);
      if (showdownResult) {
        io.to(roomId).emit('game:showdown', showdownResult);
      }
    } else if (state?.gameStarted) {
      promptNextPlayer(io, roomId);
      autoPlayBots(io, roomId);
    }
    maybeRefreshSpectatorView(io, roomId);
  }, DISCONNECT_GRACE_MS);
  disconnectTimers.set(key, timer);
}

export function bindSocketEvents(io: SioServer): void {
  io.on('connection', (socket: SioSocket) => {
    console.log('[socket] connected:', socket.id);

    socket.on('room:join', (payload, ack) => {
      const { roomId, playerName, playerId: existingId } = payload;
      if (!roomExists(roomId)) {
        ack({ success: false, message: '房间不存在' });
        return;
      }

      let playerId: string;
      const room = getRoom(roomId);
      // 同一 socket 重复 join 同一房间时复用原身份，避免产生重复玩家
      const sameRoomSession = sessionMap.get(socket.id);
      const prevPlayer = sameRoomSession && sameRoomSession.roomId === roomId
        ? room?.players.find(p => p.playerId === sameRoomSession.playerId)
        : undefined;
      const existing = existingId ? room?.players.find(p => p.playerId === existingId) : undefined;
      if (prevPlayer) {
        playerId = prevPlayer.playerId;
        prevPlayer.isConnected = true;
      } else if (existing) {
        // 刷新页面/断线重连：复用原玩家身份，保持房主身份与座位
        playerId = existing.playerId;
        existing.isConnected = true;
      } else {
        const result = addPlayer(roomId, playerName);
        if ('error' in result) {
          ack({ success: false, message: result.error });
          return;
        }
        playerId = result.playerId;
      }

      // 同一 socket 切换房间时，退出旧房间避免残留广播
      const prevSession = sessionMap.get(socket.id);
      if (prevSession && prevSession.roomId !== roomId) {
        socket.leave(prevSession.roomId);
      }
      sessionMap.set(socket.id, { roomId, playerId });
      socket.join(roomId);
      clearDisconnectTimer(roomId, playerId);
      setPlayerConnection(roomId, playerId, true);
      ack({ success: true, playerId, isHost: room?.state.hostId === playerId });

      // 广播房间状态
      broadcastRoomState(io, roomId);
      socket.emit('system:message', `欢迎 ${existing?.name || playerName} 加入房间`);
      // 观众加入/重连时立即收到当前底牌与胜率
      maybeRefreshSpectatorView(io, roomId);

      // 牌局进行中重连：补发自己的底牌、牌型与行动提示，避免刷新后只剩牌背/无法操作
      if (room?.state.gameStarted) {
        const state = room.state;
        const player = room.players.find(p => p.playerId === playerId);
        if (player?.isSitting) {
          const cards = getPlayerHoleCards(roomId, playerId);
          if (cards.length > 0) {
            socket.emit('game:new_hand', { handNumber: state.handNumber, yourCards: cards });
          }
          const myHand = getPlayerHandName(roomId, playerId);
          if (myHand) {
            socket.emit('game:my_hand', { handNumber: state.handNumber, handName: myHand });
          }
          if (player.seatIndex === state.currentPlayerIndex) {
            const prompt = getActionPrompt(roomId, playerId);
            if (prompt) {
              socket.emit('game:action_required', prompt);
            }
          }
        }
      }
    });

    socket.on('room:leave', (ack) => {
      const session = sessionMap.get(socket.id);
      if (!session) {
        ack();
        return;
      }
      const { roomId, playerId } = session;
      const player = getRoom(roomId)?.players.find(p => p.playerId === playerId);
      const name = player?.name || '玩家';
      clearDisconnectTimer(roomId, playerId);

      // 如果游戏进行中且玩家在座未弃牌，自动弃牌
      const didFold = foldPlayerOnLeave(roomId, playerId);
      if (didFold) {
        io.to(roomId).emit('system:message', `${name} 弃牌（离开房间）`);
      }

      removePlayer(roomId, playerId);
      sessionMap.delete(socket.id);
      revealViewSockets.delete(socket.id);
      socket.leave(roomId);
      if (roomExists(roomId)) {
        broadcastRoomState(io, roomId);
        io.to(roomId).emit('system:message', `${name} 离开了房间`);

        // 如果自动弃牌后进入了摊牌阶段，发送摊牌结果
        const state = getPublicState(roomId);
        if (state?.phase === 'showdown') {
          const showdownResult = getShowdownResult(roomId);
          if (showdownResult) {
            io.to(roomId).emit('game:showdown', showdownResult);
          }
        } else if (state?.gameStarted) {
          // 继续推进游戏（可能是机器人行动）
          promptNextPlayer(io, roomId);
          autoPlayBots(io, roomId);
        }
        maybeRefreshSpectatorView(io, roomId);
      }
      ack();
    });

    socket.on('game:sit', (seatIndex, ack) => {
      const session = sessionMap.get(socket.id);
      if (!session) {
        ack(false);
        return;
      }
      const player = getRoom(session.roomId)?.players.find(p => p.playerId === session.playerId);
      const name = player?.name || '玩家';
      const wasBroke = player && player.chips <= 0;
      const ok = sitDown(session.roomId, session.playerId, seatIndex);
      ack(ok);
      if (ok) {
        // 入座后强制收回上帝视角，座位玩家不允许看别人底牌
        revealViewSockets.delete(socket.id);
        broadcastRoomState(io, session.roomId);
        if (wasBroke) {
          io.to(session.roomId).emit('system:message', `${name} 带码入座`);
        } else {
          io.to(session.roomId).emit('system:message', `${name} 坐上 ${seatIndex + 1} 号座位`);
        }
      }
    });

    socket.on('game:stand', () => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      const player = getRoom(session.roomId)?.players.find(p => p.playerId === session.playerId);
      const name = player?.name || '玩家';
      if (standUp(session.roomId, session.playerId)) {
        const room = getRoom(session.roomId);
        // 离席转观众也不自动开上帝视角，需要手动开启
        revealViewSockets.delete(socket.id);
        broadcastRoomState(io, session.roomId);
        io.to(session.roomId).emit('system:message', `${name} 离开座位，转为观众`);
      }
    });

    socket.on('game:start', () => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      clearTimeout(pendingActionTimers.get(session.roomId));
      pendingActionTimers.delete(session.roomId);
      const result = startNewHand(session.roomId, session.playerId);
      if (!result.success) {
        socket.emit('error', result.message || '无法开始游戏');
        return;
      }
      broadcastNewHand(io, session.roomId);
      broadcastMyHand(io, session.roomId);
      broadcastRoomState(io, session.roomId);
      promptNextPlayer(io, session.roomId);
      autoPlayBots(io, session.roomId);
      maybeRefreshSpectatorView(io, session.roomId);
    });

    socket.on('game:add_bot', (payload, ack) => {
      // 兼容旧调用：只传 ack 不传 payload
      if (typeof payload === 'function') {
        ack = payload;
        payload = {};
      }
      const options = (payload || {}) as { role?: string; name?: string; personality?: string };
      const session = sessionMap.get(socket.id);
      if (!session) {
        ack?.({ success: false, message: '未加入房间' });
        return;
      }
      const room = getRoom(session.roomId);
      if (!room || room.state.hostId !== session.playerId) {
        ack?.({ success: false, message: '只有房主可以添加机器人' });
        return;
      }
      const result = addBot(session.roomId, options);
      if (!result.success) {
        ack?.({ success: false, message: result.message });
        return;
      }
      ack?.({ success: true, botName: result.botName });
      broadcastRoomState(io, session.roomId);
      io.to(session.roomId).emit('system:message', `机器人 ${result.botName} 加入了房间`);
    });

    socket.on('game:remove_bot', (botId, ack) => {
      const session = sessionMap.get(socket.id);
      if (!session) {
        ack?.({ success: false, message: '未加入房间' });
        return;
      }
      const room = getRoom(session.roomId);
      if (!room || room.state.hostId !== session.playerId) {
        ack?.({ success: false, message: '只有房主可以移除机器人' });
        return;
      }
      const result = removeBot(session.roomId, botId);
      if (!result.success) {
        ack?.(result);
        return;
      }
      ack?.({ success: true });
      broadcastRoomState(io, session.roomId);
      io.to(session.roomId).emit('system:message', `机器人 ${result.botName} 已移出房间`);
    });

    socket.on('game:spectator_toggle', (enabled) => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      const room = getRoom(session.roomId);
      // 房主或观众可自由切换透视视角
      if (!room) return;
      const isSpectator = room.state.spectators.includes(session.playerId);
      if (room.state.hostId !== session.playerId && !isSpectator) return;
      // 房间关闭观众看牌时，观众不能开启上帝视角
      if (isSpectator && !room.state.spectatorSeeCards) {
        revealViewSockets.delete(socket.id);
        return;
      }
      if (enabled) {
        revealViewSockets.add(socket.id);
        // 开启后立即推送当前底牌与胜率
        void getSpectatorView(session.roomId).then(view => {
          if (view) socket.emit('game:spectator_view', view);
        }).catch(err => {
          console.warn('[spectator] 计算胜率失败:', err instanceof Error ? err.message : err);
        });
      } else {
        revealViewSockets.delete(socket.id);
      }
    });

    socket.on('game:reveal', (ack) => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      const room = getRoom(session.roomId);
      if (!room || (room.state.phase !== 'showdown' && room.state.phase !== 'waiting') || !room.state.winners) {
        ack?.({ success: false });
        return;
      }
      const player = room.players.find(p => p.playerId === session.playerId);
      if (!player || !player.isSitting || (!player.isFolded && !player.foldedLastHand)) {
        ack?.({ success: false });
        return;
      }
      player.showCards = true;
      const result = getShowdownResult(session.roomId);
      if (result) {
        io.to(session.roomId).emit('game:showdown', result);
      }
      io.to(session.roomId).emit('system:message', `${player.name} 亮出底牌`);
      ack?.({ success: true });
    });

    socket.on('game:action', (action: PlayerAction) => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      clearTimeout(pendingActionTimers.get(session.roomId));
      pendingActionTimers.delete(session.roomId);
      const result = handleAction(session.roomId, session.playerId, action);
      if (!result.success) {
        socket.emit('error', result.message || '操作失败');
        return;
      }
      afterAction(io, session.roomId, session.playerId, action);
    });

    socket.on('chat:message', (text) => {
      const session = sessionMap.get(socket.id);
      if (!session) return;
      const player = getRoom(session.roomId)?.players.find(p => p.playerId === session.playerId);
      if (!player) return;
      io.to(session.roomId).emit('chat:message', {
        playerId: player.playerId,
        playerName: player.name,
        text: text.slice(0, 200),
        timestamp: Date.now(),
      });
    });

    socket.on('disconnect', () => {
      const session = sessionMap.get(socket.id);
      revealViewSockets.delete(socket.id);
      if (!session) return;
      const { roomId, playerId } = session;
      const player = getRoom(roomId)?.players.find(p => p.playerId === playerId);
      const name = player?.name || '玩家';

      // 断线后不立即弃牌：给宽限期重连，超时仍未重连才弃牌
      scheduleDisconnectFold(io, roomId, playerId, name);

      setPlayerConnection(roomId, playerId, false);
      sessionMap.delete(socket.id);
      if (roomExists(roomId)) {
        broadcastRoomState(io, roomId);
        io.to(roomId).emit('system:message', `${name} 断开连接`);
        maybeRefreshSpectatorView(io, roomId);
      }
    });
  });
}

function broadcastRoomState(io: SioServer, roomId: string): void {
  const state = getPublicState(roomId);
  if (!state) return;
  io.to(roomId).emit('room:state', state);
}

// 若有观众或已开启上帝视角的房主，重新计算并推送观众视角（全部底牌 + 实时胜率）
function maybeRefreshSpectatorView(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room) return;
  const state = room.state;
  if (!state.gameStarted || state.phase === 'waiting' || state.phase === 'showdown') return;
  if (revealViewSockets.size === 0) return;

  void getSpectatorView(roomId).then(view => {
    if (!view) return;
    const roomNow = getRoom(roomId);
    if (!roomNow) return;
    for (const [socketId, session] of sessionMap.entries()) {
      if (session.roomId !== roomId) continue;
      if (!revealViewSockets.has(socketId)) continue;
      io.to(socketId).emit('game:spectator_view', view);
    }
  }).catch(err => {
    console.warn('[spectator] 计算胜率失败:', err instanceof Error ? err.message : err);
  });
}

function broadcastNewHand(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room) return;
  for (const player of room.players) {
    if (player.isSitting && !player.isFolded) {
      const cards = getPlayerHoleCards(roomId, player.playerId);
      const socketId = findSocketIdByPlayerId(roomId, player.playerId);
      if (socketId) {
        io.to(socketId).emit('game:new_hand', {
          handNumber: room.state.handNumber,
          yourCards: cards,
        });
      }
    }
  }
}

// 推送玩家自己的实时牌型（默认功能，无需开启上帝视角）
function broadcastMyHand(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room || !room.state.gameStarted) return;
  for (const player of room.players) {
    if (!player.isSitting) continue;
    const socketId = findSocketIdByPlayerId(roomId, player.playerId);
    if (!socketId) continue;
    io.to(socketId).emit('game:my_hand', {
      handNumber: room.state.handNumber,
      handName: getPlayerHandName(roomId, player.playerId),
    });
  }
}

function promptNextPlayer(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room) return;
  const state = room.state;
  if (state.currentPlayerIndex < 0) return;
  const currentPlayer = room.players.find(p => p.seatIndex === state.currentPlayerIndex);
  if (!currentPlayer) return;
  const prompt = getActionPrompt(roomId, currentPlayer.playerId);
  if (!prompt) return;
  // 通过 socket id 发送给当前玩家
  const socketId = findSocketIdByPlayerId(roomId, currentPlayer.playerId);
  if (socketId) {
    io.to(socketId).emit('game:action_required', prompt);
  }

  // 人类玩家超时不操作则自动过牌/弃牌；发牌那一手的第一次提示给 15 秒
  clearTimeout(pendingActionTimers.get(roomId));
  pendingActionTimers.delete(roomId);
  if (!currentPlayer.isBot) {
    const firstPromptOfHand = handFirstPrompt.get(roomId) !== state.handNumber;
    if (firstPromptOfHand) handFirstPrompt.set(roomId, state.handNumber);
    const timeoutMs = firstPromptOfHand ? DEAL_HAND_TIMEOUT_MS : HUMAN_ACTION_TIMEOUT_MS;
    const timer = setTimeout(() => {
      pendingActionTimers.delete(roomId);
      const roomNow = getRoom(roomId);
      if (!roomNow || !roomNow.state.gameStarted || roomNow.state.phase === 'showdown' || roomNow.state.phase === 'waiting') return;
      const playerNow = roomNow.players.find(p => p.playerId === currentPlayer.playerId);
      if (!playerNow || playerNow.isBot || playerNow.isFolded || !playerNow.isSitting) return;
      if (roomNow.state.currentPlayerIndex !== currentPlayer.seatIndex) return;
      const promptNow = getActionPrompt(roomId, currentPlayer.playerId);
      if (!promptNow) return;
      const action = promptNow.canCheck ? { type: 'check' as const } : { type: 'fold' as const };
      const result = handleAction(roomId, currentPlayer.playerId, action);
      if (result.success) {
        io.to(roomId).emit('system:message', `${playerNow.name} 超时自动${action.type === 'check' ? '过牌' : '弃牌'}`);
        afterAction(io, roomId, currentPlayer.playerId, action);
      }
    }, timeoutMs);
    pendingActionTimers.set(roomId, timer);
  }
}

// 行动后的公共处理（真人或机器人共用）
function afterAction(io: SioServer, roomId: string, playerId: string, action: PlayerAction): void {
  const player = getRoom(roomId)?.players.find(p => p.playerId === playerId);
  const name = player?.name || '玩家';

  broadcastRoomState(io, roomId);

  // 发送行动消息到聊天
  const actionLabels: Record<string, string> = {
    fold: '弃牌',
    check: '过牌',
    call: '跟注',
    raise: '加注',
    allin: '全下',
  };
  io.to(roomId).emit('system:message', `${name} ${actionLabels[action.type] || action.type}${action.amount ? ' ' + action.amount : ''}`);

  // 发牌阶段变更消息
  const state = getPublicState(roomId);
  const phaseLabels: Record<string, string> = {
    flop: '翻牌',
    turn: '转牌',
    river: '河牌',
  };
  if (state?.phase && phaseLabels[state.phase]) {
    io.to(roomId).emit('system:message', `--- ${phaseLabels[state.phase]} ---`);
    // 翻牌/转牌/河牌后更新每个玩家自己的实时牌型
    broadcastMyHand(io, roomId);
  }

  // 如果进入摊牌阶段，发送摊牌结果
  if (state?.phase === 'showdown') {
    const showdownResult = getShowdownResult(roomId);
    if (showdownResult) {
      io.to(roomId).emit('game:showdown', showdownResult);
    }
    // 摊牌后：并发为每个机器人生成一句符合人设的赛后发言，随机错峰发出
    botPostHandComments(io, roomId);
    // 5 秒后准备下一手
    setTimeout(() => {
      readyForNextHand(roomId);
      broadcastRoomState(io, roomId);
    }, 6000);
    return;
  }
  // 弃牌 / 阶段变化会改变胜率，异步刷新观众视角（纯下注时命中缓存）
  maybeRefreshSpectatorView(io, roomId);
  promptNextPlayer(io, roomId);
  autoPlayBots(io, roomId);
}

// 摊牌后：每个机器人都随机有机会发言，LLM 并发生成，消息错峰 0.5~2.5 秒发出
function botPostHandComments(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room || room.state.phase !== 'showdown') return;
  const bots = room.players.filter(p => p.isBot && p.isSitting);
  if (bots.length === 0) return;
  const tasks = bots
    .filter(bot => Math.random() < (BOT_ROLES.find(r => r.key === bot.roleKey)?.speech.postHandChance ?? 0.65))
    .map(async bot => {
      const text = await generatePostHandTalk(roomId, bot.playerId);
      if (!text) return;
      const delay = 500 + Math.random() * 2000;
      setTimeout(() => {
        io.to(roomId).emit('chat:message', {
          playerName: bot.name,
          text,
          timestamp: Date.now(),
          system: false,
        });
      }, delay);
    });
  void Promise.allSettled(tasks);
}

// 如果当前行动者是机器人，自动执行其行动
function autoPlayBots(io: SioServer, roomId: string): void {
  const room = getRoom(roomId);
  if (!room) return;
  const state = room.state;
  if (!state.gameStarted || state.phase === 'showdown' || state.phase === 'waiting') return;
  const current = room.players.find(p => p.seatIndex === state.currentPlayerIndex);
  if (!current || !current.isBot) return;
  // 已有排队的机器人行动，避免重复调度（重复调 DeepSeek 浪费且竞争）
  if (pendingBotRooms.has(roomId)) return;
  pendingBotRooms.add(roomId);

  // 延迟模拟思考时间，然后执行机器人行动
  setTimeout(async () => {
    let ownsFlag = true;
    try {
      const room2 = getRoom(roomId);
      if (!room2) return;
      const state2 = room2.state;
      if (!state2.gameStarted || state2.phase === 'showdown' || state2.phase === 'waiting') return;
      const cur = room2.players.find(p => p.seatIndex === state2.currentPlayerIndex);
      if (!cur || !cur.isBot) return;

      // 根据房间设置的智能等级决策（DeepSeek 或 规则）
      const decision = await decideBotAction(roomId, cur.playerId, state2.botIntelligence === 'deepseek');
      // 后台日志：输出机器人完整决策（内部推理/行动/发言/诈唬标记）
      console.log(`[botAI] ${cur.name} 决策:`, JSON.stringify({
        source: decision.source || 'rule',
        action: decision.action,
        analysis: decision.analysis || '',
        reason: decision.reason || '',
        talk: decision.talk || null,
        bluff: decision.bluff || false,
      }));
      let action = decision.action;
      let reason = decision.reason || '';
      let result = handleAction(roomId, cur.playerId, action);
      if (!result.success) {
        // 兜底：弃牌（同步修正气泡理由，避免与实际动作不符）
        action = { type: 'fold' };
        reason = `行动被拒绝（${result.message || '非法操作'}），改为弃牌`;
        result = handleAction(roomId, cur.playerId, action);
      }
      if (result.success) {
        // 写入对局记录：机器人的 DeepSeek 输入输出与决策
        recordBotDecision(roomId, cur.playerId, decision);
        // 机器人牌桌发言气泡 + 聊天广播：带概率与限频，避免刷屏
        if (decision.talk) {
          const now = Date.now();
          const lastTalk = lastBotTalkAt.get(roomId) || 0;
          const talkChance = BOT_ROLES.find(r => r.key === cur.roleKey)?.speech.talkChance ?? 0.7;
          if (now - lastTalk >= 2000 && Math.random() < talkChance) {
            lastBotTalkAt.set(roomId, now);
            io.to(roomId).emit('game:bot_talk', {
              playerId: cur.playerId,
              name: cur.name,
              seatIndex: cur.seatIndex,
              text: decision.talk.slice(0, 60),
            });
            io.to(roomId).emit('chat:message', {
              playerName: cur.name,
              text: decision.talk.slice(0, 60),
              timestamp: now,
              system: false,
            });
          }
        }
        // 先释放排队标志，再交给 afterAction 调度下一个机器人（避免链式调度被自己挡住）
        pendingBotRooms.delete(roomId);
        ownsFlag = false;
        afterAction(io, roomId, cur.playerId, action);
      }
    } finally {
      if (ownsFlag) pendingBotRooms.delete(roomId);
    }
  }, 900);
}

// 反向查找：playerId -> socketId
function findSocketIdByPlayerId(_roomId: string, playerId: string): string | undefined {
  // 通过 sessionMap 反查
  for (const [sid, session] of sessionMap.entries()) {
    if (session.playerId === playerId) return sid;
  }
  return undefined;
}
