import { useEffect, useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Play, LogOut, Trophy, Users, Bot, UserX, Eye, MessageSquare, X, Maximize, Minimize } from 'lucide-react';
import { useGameStore } from '@/store/gameStore';
import { getSocket, disconnectSocket } from '@/lib/socket';
import { phaseLabel, formatChips } from '@/lib/poker';
import PokerCard from '@/components/PokerCard';
import PlayerSeat, { EmptySeat } from '@/components/PlayerSeat';
import ActionBar from '@/components/ActionBar';
import ChatSidebar from '@/components/ChatSidebar';
import ChipTray from '@/components/ChipTray';
import { useIsPortrait } from '@/hooks/useIsPortrait';
import { cn } from '@/lib/utils';
import { BOT_ROLES } from '../../shared/roles';
import type { PlayerAction, Card, SpectatorView } from '../../shared/types';

const QUICK_EMOJIS = ['😂', '😄', '😭', '😡', '💩', '🍀', '😱', '😎'];

export default function Room() {
  const { roomId = '' } = useParams();
  const navigate = useNavigate();
  const socketRef = useRef(getSocket());

  const {
    playerId, playerName, isHost, roomState, myCards,
    actionPrompt, showdownResult, spectatorView, myHand, revealView, errorMessage,
    chatMessages,
    setIdentity, setRoomState, setMyCards, setActionPrompt,
    setShowdown, setSpectatorView, setMyHand, setRevealView, addChatMessage, setError, reset,
  } = useGameStore();

  const [chatOpen, setChatOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const chatOpenRef = useRef(false);
  const [rankOpen, setRankOpen] = useState(false);
  const [confirmReveal, setConfirmReveal] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [leaveMenuOpen, setLeaveMenuOpen] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [collectAnim, setCollectAnim] = useState<{ playerId: string; amount: number; name: string } | null>(null);
  const [betAnims, setBetAnims] = useState<Array<{ key: number; playerId: string; seatIndex: number }>>([]);
  const betAnimKeyRef = useRef(0);
  const betAnimTimersRef = useRef<Map<string, number>>(new Map());
  const prevTotalBetRef = useRef<Map<string, number>>(new Map());
  const prevBetHandRef = useRef(-1);
  const potAnchorRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const [potCenter, setPotCenter] = useState({ l: '50%', t: '56%' });
  const [shuffling, setShuffling] = useState(false);
  const [dealing, setDealing] = useState(false);
  const [talkBubbles, setTalkBubbles] = useState<Array<{ id: number; playerId: string; name: string; seatIndex: number; text: string }>>([]);
  const talkIdRef = useRef(0);
  const talkTimersRef = useRef<Map<number, number>>(new Map());
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [showAddBot, setShowAddBot] = useState(false);
  const [tickerMsgs, setTickerMsgs] = useState<Array<{ id: number; text: string }>>([]);
  const tickerIdRef = useRef(0);
  const prevHandRef = useRef(0);
  const initialSyncRef = useRef(true);
  const turnRef = useRef({ hand: -1, idx: -1 });
  const portrait = useIsPortrait();

  const isSpectator = roomState ? roomState.spectators.includes(playerId || '') : false;

  // 全屏状态监听
  useEffect(() => {
    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // 打开聊天后未读归零
  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) setUnreadCount(0);
  }, [chatOpen]);

  // 达到目标手数后自动弹出最终排名
  useEffect(() => {
    if (roomState?.finished) setRankOpen(true);
  }, [roomState?.finished]);

  // 全员可见的回合倒计时：轮到人类玩家时显示；发牌后的第一次提示 15 秒，之后 10 秒
  useEffect(() => {
    if (!roomState || !roomState.gameStarted || roomState.phase === 'showdown' || roomState.phase === 'waiting') {
      setCountdown(null);
      return;
    }
    const current = roomState.players.find(p => p.seatIndex === roomState.currentPlayerIndex);
    if (!current || current.isBot) {
      setCountdown(null);
      return;
    }
    const changedHand = turnRef.current.hand !== roomState.handNumber;
    const changedIdx = turnRef.current.idx !== roomState.currentPlayerIndex;
    if (changedHand || changedIdx) {
      turnRef.current = { hand: roomState.handNumber, idx: roomState.currentPlayerIndex };
      const seconds = changedHand ? 15 : 10;
      setCountdown(seconds);
      const interval = setInterval(() => {
        setCountdown(prev => (prev === null || prev <= 1 ? 0 : prev - 1));
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [roomState?.currentPlayerIndex, roomState?.handNumber, roomState?.phase, roomState?.gameStarted, roomState?.players]);

  // 加入房间
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket.connected) socket.connect();
    setRoomState(null);
    setSpectatorView(null);
    setShowdown(null);
    setActionPrompt(null);
    setError(null);

    function joinRoom() {
      const { playerId: currentId, playerName: currentName } = useGameStore.getState();
      socket.emit('room:join', { roomId, playerName: currentName, playerId: currentId || undefined }, (res) => {
        if (res.success) {
          setIdentity(res.playerId || currentId, currentName, roomId, !!res.isHost);
        } else {
          setJoinError(res.message || '加入失败');
          setTimeout(() => navigate('/'), 1500);
        }
      });
    }

    function onConnect() {
      joinRoom();
    }

    function onRoomState(state: any) {
      setRoomState(state);
    }

    function onNewHand(info: { handNumber: number; yourCards: Card[] }) {
      setMyCards(info.yourCards);
      addChatMessage({ playerName: '系统', text: `第 ${info.handNumber} 手开始`, timestamp: Date.now(), system: true });
    }

    function onActionPrompt(prompt: any) {
      setActionPrompt(prompt);
    }

    function onShowdown(result: any) {
      setShowdown(result);
      if (result.winners?.length) {
        const names = result.winners.map((w: any) => {
          const p = useGameStore.getState().roomState?.players.find(pp => pp.playerId === w.playerId);
          return p?.name || '玩家';
        }).join(', ');
        addChatMessage({ playerName: '系统', text: `${names} 获胜 ${result.winners.reduce((s: number, w: any) => s + w.amount, 0)}`, timestamp: Date.now(), system: true });
      }
    }

    function onSpectatorView(view: SpectatorView) {
      setSpectatorView(view);
    }

    function onMyHand(info: { handNumber: number; handName: string }) {
      setMyHand(info);
    }

    function onBotTalk(info: { playerId: string; name: string; seatIndex: number; text: string }) {
      pushTalk(info.playerId, info.name, info.seatIndex, info.text);
    }

    function onChat(msg: any) {
      addChatMessage(msg);
      // 只统计真人发言，系统/过程消息不计数
      if (!msg.system && !chatOpenRef.current) setUnreadCount(n => n + 1);
      // 玩家发言时，在座位旁弹出气泡
      if (!msg.system && msg.playerId) {
        const p = useGameStore.getState().roomState?.players.find(pp => pp.playerId === msg.playerId);
        if (p && p.seatIndex >= 0) {
          pushTalk(msg.playerId, p.name, p.seatIndex, msg.text);
        }
      }
    }

    function onSystem(text: string) {
      addChatMessage({ playerName: '系统', text, timestamp: Date.now(), system: true });
      if (!/(弃牌|过牌|跟注|加注|全下)/.test(text)) return;
      const id = ++tickerIdRef.current;
      setTickerMsgs(prev => [...prev.slice(-2), { id, text }]);
    }

    function onError(message: string) {
      setError(message);
      setTimeout(() => setError(null), 3000);
    }

    function onConnectError(err: any) {
      setJoinError('无法连接服务器：' + (err?.message || '连接失败') + '，请确认 APP 保持在前台运行');
    }

    socket.on('connect', onConnect);
    socket.on('connect_error', onConnectError);
    socket.on('room:state', onRoomState);
    socket.on('game:new_hand', onNewHand);
    socket.on('game:action_required', onActionPrompt);
    socket.on('game:showdown', onShowdown);
    socket.on('game:spectator_view', onSpectatorView);
    socket.on('game:my_hand', onMyHand);
    socket.on('game:bot_talk', onBotTalk);
    socket.on('chat:message', onChat);
    socket.on('system:message', onSystem);
    socket.on('error', onError);

    if (socket.connected) {
      joinRoom();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('connect_error', onConnectError);
      socket.off('room:state', onRoomState);
      socket.off('game:new_hand', onNewHand);
      socket.off('game:action_required', onActionPrompt);
      socket.off('game:showdown', onShowdown);
      socket.off('game:spectator_view', onSpectatorView);
      socket.off('game:my_hand', onMyHand);
      socket.off('game:bot_talk', onBotTalk);
      socket.off('chat:message', onChat);
      socket.off('system:message', onSystem);
      socket.off('error', onError);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // 摊牌时触发收码动画
  useEffect(() => {
    if (!roomState) return;
    if (roomState.phase === 'showdown' && roomState.winners && roomState.winners.length > 0) {
      const w = roomState.winners[0];
      const player = roomState.players.find(p => p.playerId === w.playerId);
      const name = player?.name || '玩家';
      setCollectAnim({ playerId: w.playerId, amount: w.amount, name });
      const t = setTimeout(() => setCollectAnim(null), 4000);
      return () => clearTimeout(t);
    }
    if (roomState.phase === 'waiting' || roomState.phase === 'preflop') {
      setCollectAnim(null);
    }
  }, [roomState?.phase, roomState?.winners, roomState?.pot]);

  // 下注飞码动画
  useEffect(() => {
    if (!roomState) return;

    function triggerBetAnim(playerId: string, seatIndex: number) {
      const key = ++betAnimKeyRef.current;
      setBetAnims(prev => [...prev, { key, playerId, seatIndex }]);
      const old = betAnimTimersRef.current.get(playerId);
      if (old) window.clearTimeout(old);
      const timer = window.setTimeout(() => {
        setBetAnims(prev => prev.filter(a => a.playerId !== playerId));
        betAnimTimersRef.current.delete(playerId);
      }, 1200);
      betAnimTimersRef.current.set(playerId, timer);
    }

    if (prevBetHandRef.current === -1) {
      prevBetHandRef.current = roomState.handNumber;
      prevTotalBetRef.current.clear();
      for (const p of roomState.players) {
        prevTotalBetRef.current.set(p.playerId, p.totalBetThisHand ?? 0);
      }
      return;
    }

    if (roomState.handNumber !== prevBetHandRef.current) {
      prevBetHandRef.current = roomState.handNumber;
      prevTotalBetRef.current.clear();
      for (const p of roomState.players) {
        if (p.seatIndex >= 0 && (p.totalBetThisHand ?? 0) > 0) {
          triggerBetAnim(p.playerId, p.seatIndex);
        }
        prevTotalBetRef.current.set(p.playerId, p.totalBetThisHand ?? 0);
      }
      return;
    }

    for (const p of roomState.players) {
      const prev = prevTotalBetRef.current.get(p.playerId) ?? 0;
      const cur = p.totalBetThisHand ?? 0;
      if (cur > prev && p.seatIndex >= 0) {
        triggerBetAnim(p.playerId, p.seatIndex);
      }
      prevTotalBetRef.current.set(p.playerId, cur);
    }
  }, [roomState]);

  // 测量底池中心坐标（飞码终点）
  useEffect(() => {
    function measurePotCenter() {
      const potEl = potAnchorRef.current;
      const tableEl = tableRef.current;
      if (!potEl || !tableEl) return;
      const pr = potEl.getBoundingClientRect();
      const tr = tableEl.getBoundingClientRect();
      if (pr.width === 0 || pr.height === 0) return;
      setPotCenter({
        l: `${((pr.left + pr.width / 2 - tr.left) / tr.width) * 100}%`,
        t: `${((pr.top + pr.height / 2 - tr.top) / tr.height) * 100}%`,
      });
    }
    measurePotCenter();
    const t = window.setTimeout(measurePotCenter, 120);
    window.addEventListener('resize', measurePotCenter);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', measurePotCenter);
    };
  }, [roomState?.pot, roomState?.phase, roomState?.handNumber]);

  // 卸载时清理飞码定时器
  useEffect(() => {
    const timers = betAnimTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  // 卸载时清理说话气泡定时器
  useEffect(() => {
    const timers = talkTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  // 发牌动画
  useEffect(() => {
    if (!roomState) return;
    if (initialSyncRef.current) {
      initialSyncRef.current = false;
      if (roomState.handNumber > 0) {
        prevHandRef.current = roomState.handNumber;
        return;
      }
    }
    if (roomState.handNumber > 0 && roomState.handNumber !== prevHandRef.current) {
      prevHandRef.current = roomState.handNumber;
      setShuffling(true);
      setDealing(false);
      const t = setTimeout(() => { setShuffling(false); }, 2000);
      return () => { clearTimeout(t); };
    }
    if (roomState.handNumber === 0) {
      prevHandRef.current = 0;
    }
  }, [roomState?.handNumber]);

  useEffect(() => {
    if (!shuffling && prevHandRef.current > 0) {
      setDealing(true);
      const t = setTimeout(() => setDealing(false), 1500);
      return () => clearTimeout(t);
    } else {
      setDealing(false);
    }
  }, [shuffling]);

  // 各玩家当前下注
  const chipBets = roomState?.players
    .filter(p => p.isSitting && p.currentBet > 0)
    .map(p => ({
      playerId: p.playerId,
      name: p.name,
      amount: p.currentBet,
      seatIndex: p.seatIndex,
    })) || [];

  function handleLeave() {
    const socket = socketRef.current;
    socket.emit('room:leave', () => {
      disconnectSocket();
      reset();
      navigate('/');
    });
  }

  function handleStart() {
    socketRef.current.emit('game:start');
  }

  function handleAddBot(role?: string) {
    socketRef.current.emit('game:add_bot', { role }, (res: { success: boolean; message?: string; botName?: string }) => {
      if (!res.success) {
        setError(res.message || '添加机器人失败');
        setTimeout(() => setError(null), 3000);
        return;
      }
      setShowAddBot(false);
    });
  }

  function handleRemoveBot(botId: string) {
    socketRef.current.emit('game:remove_bot', botId, (res: { success: boolean; message?: string; botName?: string }) => {
      if (!res.success) {
        setError(res.message || '移除机器人失败');
        setTimeout(() => setError(null), 3000);
      }
    });
  }

  function handleSit(seatIndex: number) {
    socketRef.current.emit('game:sit', seatIndex, () => {});
    // 入座后回到普通视角，权限由服务端强制收回
    setRevealView(false);
    setSpectatorView(null);
  }

  function handleStand() {
    socketRef.current.emit('game:stand');
    // 离席转观众也回到普通视角，需手动开启上帝视角
    setRevealView(false);
    setSpectatorView(null);
  }

  function handleAction(action: PlayerAction) {
    socketRef.current.emit('game:action', action);
    setActionPrompt(null);
  }

  function handleToggleReveal() {
    const next = !revealView;
    setRevealView(next);
    socketRef.current.emit('game:spectator_toggle', next);
    if (!next) setSpectatorView(null);
  }

  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        (screen.orientation as any)?.unlock?.();
      } else {
        await document.documentElement.requestFullscreen?.();
        // 全屏时锁定竖屏，避免自动横屏
        (screen.orientation as any)?.lock?.('portrait')?.catch?.(() => {});
      }
    } catch {
      // 浏览器不支持时忽略
    }
  }

  // 说话气泡入队：新气泡顶上来，最多同时显示两个，旧的自动消失
  function pushTalk(playerId: string, name: string, seatIndex: number, text: string) {
    const id = ++talkIdRef.current;
    setTalkBubbles(prev => {
      const next = [...prev, { id, playerId, name, seatIndex, text }];
      return next.length > 2 ? next.slice(next.length - 2) : next;
    });
    const timer = window.setTimeout(() => {
      setTalkBubbles(prev => prev.filter(b => b.id !== id));
      talkTimersRef.current.delete(id);
    }, 3500);
    talkTimersRef.current.set(id, timer);
  }

  // 加载与错误状态
  if (joinError) {
    return (
      <div className="h-dvh flex items-center justify-center felt-texture">
        <div className="glass-card rounded-xl p-8 text-center mx-6">
          <div className="text-amber-200 text-lg mb-2">{joinError}</div>
          <div className="text-amber-100/60 text-sm">即将返回大厅...</div>
        </div>
      </div>
    );
  }

  if (!roomState) {
    return (
      <div className="h-dvh flex items-center justify-center felt-texture">
        <div className="text-amber-200 font-display tracking-widest animate-pulse">正在连接房间...</div>
      </div>
    );
  }

  // 计算座位布局（环形）
  const maxSeats = roomState.maxPlayers;
  const players = roomState.players;
  const me = players.find(p => p.playerId === playerId);
  const mySeatIndex = me?.seatIndex ?? -1;
  const myChips = me?.chips ?? 0;
  const myCurrentBet = me?.currentBet ?? 0;
  const isMyTurn = me?.seatIndex === roomState.currentPlayerIndex;
  const canSeeAll = revealView;
  const spectatorEquityMap = spectatorView?.equity || {};
  const maxEquity = Object.keys(spectatorEquityMap).length > 0
    ? Math.max(...Object.values(spectatorEquityMap))
    : 0;

  const seatMap = new Map<number, typeof players[number]>();
  for (const p of players) {
    if (p.seatIndex >= 0) seatMap.set(p.seatIndex, p);
  }

  const revealedMap = new Map<string, { holeCards: Card[]; hand: any }>();
  if (showdownResult) {
    for (const p of showdownResult.playersRevealed) {
      revealedMap.set(p.playerId, { holeCards: p.holeCards, hand: p.hand });
    }
  }
  const winnerIds = new Set(showdownResult?.winners.map(w => w.playerId) || []);
  // 自己弃牌后，在对局结束（摊牌或等待期间）可以亮牌
  const canReveal = !!me?.isSitting && (!!me?.isFolded || !!me?.foldedLastHand) && !revealedMap.has(playerId || '')
    && (roomState.phase === 'showdown' || (roomState.phase === 'waiting' && !!roomState.winners?.length));

  const seats = Array.from({ length: maxSeats }, (_, i) => i);
  const radiusX = portrait ? 44 : 44;
  const radiusY = portrait ? 24 : 32;
  const sittingCount = players.filter(p => p.isSitting).length;
  const baseScale = sittingCount >= 14 ? 0.5 : sittingCount >= 11 ? 0.62 : sittingCount >= 9 ? 0.75 : sittingCount >= 7 ? 0.85 : 1;
  // 竖屏空间充裕，人数多时也不用缩太小
  const seatScale = portrait
    ? (sittingCount >= 14 ? 0.56 : sittingCount >= 11 ? 0.8 : sittingCount >= 9 ? 0.9 : 1)
    : (sittingCount >= 14 ? 0.5 : sittingCount >= 11 ? 0.62 : sittingCount >= 9 ? 0.75 : sittingCount >= 7 ? 0.85 : 1);

  // 竖屏：座位按顺时针绕桌排布（自己底部 → 左下 → 左侧向上 → 顶部 → 右侧向下 → 右下），
  // 保证下注顺序在视觉上也是绕圈，而不是左右跳
  const portraitSeatMap = new Map<number, { left: string; top: string }>();
  if (portrait) {
    const count = maxSeats;
    // 自己未入座（观众/新玩家）时，把底部中心让给一个空座位，方便点击入座且不破坏绕圈顺序
    const anchor = mySeatIndex >= 0 ? mySeatIndex : (seats.find(i => !seatMap.has(i)) ?? 0);
    const others: number[] = [];
    for (let i = 1; i < count; i++) others.push((anchor + i) % count);
    const T = count >= 7 ? 3 : 1; // 顶部座位数（含左右上角）
    const side = count - 1 - (T === 3 ? 1 : 0);
    const L = Math.ceil(side / 2);
    const R = side - L;
    const TOP = 10;
    const BOT = 74;
    const lY = (p: number) => L <= 1 ? 44 : BOT - (p * (BOT - TOP)) / (L - 1);
    const rY = (p: number) => R <= 1 ? 44 : TOP + (p * (BOT - TOP)) / (R - 1);
    let idx = 0;
    // 左侧：从下往上
    for (let p = 0; p < L; p++) portraitSeatMap.set(others[idx++], { left: '12%', top: `${lY(p)}%` });
    // 顶部中间
    if (T === 3) portraitSeatMap.set(others[idx++], { left: '50%', top: `${TOP}%` });
    // 右侧：从上往下
    for (let p = 0; p < R; p++) portraitSeatMap.set(others[idx++], { left: '88%', top: `${rY(p)}%` });
    portraitSeatMap.set(anchor, { left: '50%', top: '80%' });
  }

  function seatPos(i: number, extraX = 0, extraY = 0) {
    const mapped = portraitSeatMap.get(i);
    if (mapped) {
      return {
        left: `${parseFloat(mapped.left) + extraX}%`,
        top: `${parseFloat(mapped.top) + extraY}%`,
      };
    }
    const offset = mySeatIndex >= 0 ? mySeatIndex : 0;
    // 竖屏时对手收敛到顶部半圆，避免左右座位压住中间公共牌
    const angleDeg = (360 * (i - offset)) / maxSeats + 90;
    let useAngle = angleDeg;
    if (portrait && i !== mySeatIndex) {
      const rel = ((angleDeg - 90 + 360) % 360) / 360; // 底部=0，顶部=0.5
      useAngle = 200 + rel * 140; // 从左上(200°)经顶部(270°)到右上(340°)
    }
    const angle = (useAngle * Math.PI) / 180;
    return {
      left: `${50 + (radiusX + extraX) * Math.cos(angle)}%`,
      top: `${50 + (radiusY + extraY) * Math.sin(angle)}%`,
    };
  }

  const currentPlayerName = roomState.currentPlayerIndex >= 0
    ? players.find(p => p.seatIndex === roomState.currentPlayerIndex)?.name
    : undefined;

  const rankedPlayers = [...players]
    .filter(p => p.isSitting)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  const ACTION_TEXT: Record<string, string> = {
    fold: '弃牌',
    check: '过牌',
    call: '跟注',
    raise: '加注',
    allin: '全下',
  };

  return (
    <div className="h-dvh w-full flex flex-col bg-[#2b1810] overflow-hidden relative select-none">
      {/* 顶部信息栏 */}
      <header className="flex items-center justify-between gap-1.5 px-2 py-1 bg-gradient-to-b from-[#2b1810] via-black/70 to-black/60 border-b border-amber-500/40 flex-shrink-0 z-30 safe-top">
        <button
          onClick={() => setLeaveMenuOpen(true)}
          className="btn-3d btn-blood !p-2.5 flex items-center justify-center"
          title="离开"
        >
          <LogOut className="w-4 h-4" />
        </button>

        <div className="min-w-0 flex-1 text-center px-1">
          <div className="flex items-center justify-center gap-1.5">
            <span className="font-display text-amber-200 text-xs truncate">{roomState.roomName}</span>
            <span className="px-1.5 py-px rounded-full bg-amber-500/15 border border-amber-400/30 text-[10px] text-amber-200 whitespace-nowrap">
              {phaseLabel(roomState.phase)}
            </span>
          </div>
          <div className="text-[11px] text-amber-100/80 truncate">
            房号 {roomState.roomId} · 第 {roomState.handNumber}{roomState.targetHands > 0 ? `/${roomState.targetHands}` : ''} 手
            {currentPlayerName && roomState.gameStarted && roomState.phase !== 'showdown' ? ` · 轮到 ${currentPlayerName}` : ''}
          </div>
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {(isHost || (isSpectator && roomState.spectatorSeeCards)) && roomState.gameStarted && (
            <button
              onClick={handleToggleReveal}
              className={cn(
                'p-2.5 rounded-full border transition flex items-center justify-center',
                revealView
                  ? 'bg-cyan-500/25 border-cyan-400/60 text-cyan-200'
                  : 'bg-amber-500/10 border-amber-400/30 text-amber-200/70',
              )}
              title="上帝视角"
            >
              <Eye className="w-4 h-4" />
            </button>
          )}
          <button
            onClick={() => setRankOpen(true)}
            className="p-2.5 rounded-full bg-amber-500/10 border border-amber-400/30 text-amber-200/80 flex items-center justify-center"
            title="排行榜"
          >
            <Trophy className="w-4 h-4" />
          </button>
          <button
            onClick={toggleFullscreen}
            className="p-2.5 rounded-full bg-amber-500/10 border border-amber-400/30 text-amber-200/80 flex items-center justify-center"
            title={isFullscreen ? '退出全屏' : '全屏'}
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>
          <button
            onClick={() => setChatOpen(true)}
            className="relative p-2.5 rounded-full bg-amber-500/10 border border-amber-400/30 text-amber-200/80 flex items-center justify-center"
            title="聊天"
          >
            <MessageSquare className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-red-500 text-white text-[8px] flex items-center justify-center font-bold">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* 主区域：牌桌 */}
      <main className="flex-1 relative overflow-hidden">
        {/* 座位与动画共用整个主区域坐标系，牌桌只占中间竖条 */}
        <div ref={tableRef} className="absolute inset-0">
          {/* 视觉牌桌：竖屏竖直胶囊桌，横屏椭圆桌 */}
          <div
            className={cn(
              'absolute wood-rail',
              portrait
                ? 'left-[21%] right-[21%] top-[9%] bottom-[24%] rounded-[2.5rem] wood-rail-capsule'
                : 'left-[3%] right-[3%] top-[5%] bottom-[10%] rounded-[50%]',
            )}
          >
            {/* 绒布桌面 */}
            <div
              className={cn(
                'absolute inset-[3%] felt-texture overflow-hidden',
                portrait ? 'rounded-[2.2rem]' : 'rounded-[50%]',
              )}
            >
              {/* 中央区域：公共牌 + 底池 */}
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2">
                {!roomState.gameStarted && roomState.phase === 'waiting' && (
                  <div className="text-center px-4">
                    <div className="text-amber-300/60 font-display text-[11px] tracking-[0.3em] uppercase">
                      {isHost ? '点击下方「开始游戏」' : '等待房主开始游戏...'}
                    </div>
                  </div>
                )}

                {/* 操作倒计时（轮到自己时显示） */}
                {countdown !== null && countdown > 0 && (
                  <div className="flex flex-col items-center gap-0.5">
                    <div className="relative w-10 h-10">
                      <svg viewBox="0 0 40 40" className="countdown-ring w-10 h-10">
                        <circle cx="20" cy="20" r="16" stroke="rgba(212,175,55,0.25)" />
                        <circle
                          cx="20"
                          cy="20"
                          r="16"
                          stroke="#d4af37"
                          strokeDasharray={`${2 * Math.PI * 16}`}
                          strokeDashoffset={`${2 * Math.PI * 16 * (1 - countdown / 10)}`}
                        />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center font-display text-amber-300 text-sm font-bold">
                        {countdown}
                      </span>
                    </div>
                    <span className="text-[9px] text-amber-100/60 tracking-wider">自动操作</span>
                  </div>
                )}

                {/* 阶段提示 */}
                {roomState.gameStarted && (
                  <div className="text-amber-300/60 font-display text-[9px] tracking-[0.4em] uppercase">
                    {phaseLabel(roomState.phase)}
                  </div>
                )}

                {/* 公共牌区 */}
                <div className="board-zone relative rounded-xl px-2 py-1.5">
                  <div className="absolute -top-2 left-1/2 -translate-x-1/2 px-2 text-[8px] text-amber-400/60 tracking-[0.3em] uppercase bg-emerald-800/80 rounded-full border border-amber-500/30 whitespace-nowrap">
                    公共牌
                  </div>
                  <div className="flex gap-1 items-center">
                    {[0, 1, 2, 3, 4].map(i => {
                      const card = roomState.communityCards[i];
                      if (card) {
                        return <PokerCard key={i} card={card} size={portrait ? 'xxs' : 'sm'} animateFlip />;
                      }
                      return (
                        <div
                          key={i}
                          className={cn(
                            'rounded-md border border-dashed border-amber-500/25 bg-black/10',
                            portrait ? 'w-7 h-11' : 'w-12 h-16',
                          )}
                        />
                      );
                    })}
                  </div>
                </div>

                {/* 下注筹码 + 底池 */}
                <ChipTray chipBets={chipBets} potAmount={roomState.pot} collectAnim={collectAnim} potAnchorRef={potAnchorRef} />

              </div>
            </div>
          </div>

            {/* 发牌动画遮罩（与座位同一坐标系，卡片从桌面中心飞向各座位） */}
            {shuffling && (() => {
              const seatedList = players.filter(p => p.isSitting);
              return (
                <div className="absolute inset-0 z-20 bg-black/40 overflow-hidden pointer-events-none">
                  {seatedList.flatMap((p, ti) =>
                    [0, 1].map((cardIdx) => {
                      const pos = seatPos(p.seatIndex);
                      return (
                        <div
                          key={`deal-${p.playerId}-${cardIdx}`}
                          className="shuffle-card-back animate-deal-fly"
                          style={{
                            '--from-l': '50%',
                            '--from-t': portrait ? '42.5%' : '47.5%',
                            '--target-l': pos.left,
                            '--target-t': pos.top,
                            zIndex: 50 + ti * 2 + cardIdx,
                            animationDelay: `${0.3 + ti * 0.15 + cardIdx * 0.08}s`,
                          } as React.CSSProperties}
                        />
                      );
                    })
                  )}
                </div>
              );
            })()}

            {/* 收码动画：筹码从底池飞向赢家座位 */}
            {collectAnim && (() => {
              const winner = players.find(p => p.playerId === collectAnim.playerId);
              if (!winner) return null;
              const pos = seatPos(winner.seatIndex);
              return (
                <div className="absolute inset-0 z-30 pointer-events-none">
                  {[0, 1, 2, 3, 4].map(i => (
                    <span
                      key={i}
                      className={cn('chip-icon chip-collect-fly', ['chip-gold', 'chip-red', 'chip-blue', 'chip-green', 'chip-black'][i % 5])}
                      style={{
                        '--target-l': pos.left,
                        '--target-t': pos.top,
                        animationDelay: `${i * 0.07}s`,
                        marginLeft: -7,
                        marginTop: -7,
                      } as React.CSSProperties}
                    />
                  ))}
                </div>
              );
            })()}

            {/* 下注飞码动画 */}
            {betAnims.length > 0 && (
              <div className="absolute inset-0 z-30 pointer-events-none">
                {betAnims.flatMap(anim =>
                  [0, 1, 2].map(i => {
                    const pos = seatPos(anim.seatIndex);
                    return (
                      <span
                        key={`${anim.key}-${i}`}
                        className={cn('chip-icon chip-bet-fly', ['chip-gold', 'chip-red', 'chip-blue', 'chip-green'][i % 4])}
                        style={{
                          '--from-l': pos.left,
                          '--from-t': pos.top,
                          '--to-l': potCenter.l,
                          '--to-t': potCenter.t,
                          animationDelay: `${i * 0.1}s`,
                        } as React.CSSProperties}
                      />
                    );
                  })
                )}
              </div>
            )}

            {/* 玩家座位环绕 */}
            {seats.map(i => {
              const pos = seatPos(i);
              const player = seatMap.get(i);
              if (!player) {
                return (
                  <div
                    key={i}
                    className="absolute"
                    style={{ left: pos.left, top: pos.top, transform: `translate(-50%, -50%) scale(${seatScale})` }}
                  >
                    <EmptySeat
                      seatIndex={i}
                      onSit={handleSit}
                      disabled={roomState.gameStarted}
                      compact
                    />
                  </div>
                );
              }
              const revealed = revealedMap.get(player.playerId);
              const spectatorHoleCards = canSeeAll && spectatorView?.handNumber === roomState.handNumber
                ? spectatorView.cards[player.playerId]
                : undefined;
              const showCards = !!revealed || (player.playerId === playerId && !player.isFolded) || !!spectatorHoleCards;
              const cards = player.playerId === playerId
                ? myCards
                : (spectatorHoleCards || revealed?.holeCards);
              const equity = canSeeAll && spectatorView?.handNumber === roomState.handNumber
                ? spectatorView.equity[player.playerId]
                : undefined;
              const equityLeader = equity !== undefined && maxEquity > 0 && equity === maxEquity;
              const handName = player.playerId === playerId
                ? (myHand?.handName || undefined)
                : (canSeeAll && spectatorView?.handNumber === roomState.handNumber
                  ? spectatorView.handName[player.playerId]
                  : undefined);

              // 横屏：自己在底部用横向手牌栏，避免被操作栏遮挡
              if (player.playerId === playerId && !portrait) {
                return (
                  <div key={i} className="absolute left-1/2 -translate-x-1/2 z-20" style={{ bottom: '78px' }}>
                    <div className="flex items-center gap-3 rounded-2xl bg-black/65 backdrop-blur-md border border-amber-500/40 px-4 py-2 shadow-2xl">
                      <div className="flex gap-1">
                        {myCards.length > 0
                          ? myCards.map((c, ci) => (
                              <PokerCard key={ci} card={c as any} size="sm" animateFlip highlight={winnerIds.has(player.playerId)} />
                            ))
                          : (
                            <>
                              <PokerCard back size="sm" />
                              <PokerCard back size="sm" />
                            </>
                          )}
                      </div>
                      <div className="leading-tight">
                        <div className="text-xs text-amber-200 font-medium">{player.name}</div>
                        <div className="flex items-center gap-1 mt-0.5">
                          <span className="chip-icon chip-gold sm" />
                          <span className="font-display text-sm text-amber-300 font-bold">{formatChips(player.chips)}</span>
                        </div>
                        {handName && (
                          <div className="text-[9px] text-amber-200/70">{handName}</div>
                        )}
                      </div>
                      {player.lastAction && (
                        <span className={cn(
                          'px-2 py-1 rounded-full text-[10px] font-display tracking-wider',
                          player.lastAction === 'fold' ? 'bg-red-900 text-red-200' :
                          (player.isAllIn || player.lastAction === 'allin') ? 'bg-gradient-to-b from-yellow-300 to-amber-500 text-black' :
                          player.lastAction === 'raise' ? 'bg-orange-600 text-white' :
                          player.lastAction === 'call' ? 'bg-emerald-600 text-white' :
                          'bg-blue-700 text-white',
                        )}>
                          {(player.isAllIn || player.lastAction === 'allin') ? 'ALL IN' : ACTION_TEXT[player.lastAction]}
                          {player.lastAction !== 'check' && player.lastAction !== 'fold' ? ` ${formatChips(player.currentBet)}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={i}
                  className="absolute"
                  style={{ left: pos.left, top: pos.top, transform: `translate(-50%, -50%) scale(${seatScale})` }}
                >
                  <PlayerSeat
                    player={player}
                    isCurrentPlayer={player.seatIndex === roomState.currentPlayerIndex}
                    isDealer={player.seatIndex === roomState.dealerIndex}
                    isSmallBlind={player.seatIndex === nextSeat(roomState, roomState.dealerIndex, maxSeats)}
                    isBigBlind={player.seatIndex === nextSeat(roomState, nextSeat(roomState, roomState.dealerIndex, maxSeats), maxSeats)}
                    isWinner={winnerIds.has(player.playerId)}
                    isMe={player.playerId === playerId}
                    isHost={player.playerId === roomState.hostId}
                    showKickBot={isHost && !roomState.gameStarted && player.isBot}
                    onKickBot={() => handleRemoveBot(player.playerId)}
                    showCards={showCards}
                    cards={cards as any}
                    seatIndex={i}
                    dealing={dealing}
                    hideCards={roomState.handNumber !== prevHandRef.current || shuffling}
                    equity={equity}
                    equityLeader={equityLeader}
                    handName={handName}
                    onClick={player.playerId === playerId ? () => setEmojiPickerOpen(v => !v) : undefined}
                    compact
                  />
                  {revealed && !canSeeAll && (
                    <div className="mt-0.5 text-center">
                      <span className="px-1.5 py-px rounded-full bg-black/45 border border-amber-400/35 text-amber-200 text-[8px] font-display tracking-wider whitespace-nowrap shadow-sm">
                        {revealed.hand?.name}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
        </div>

        {/* 说话气泡（最多同时两个，旧的被顶上去） */}
        {talkBubbles.map((b, idx) => {
          const pos = seatPos(b.seatIndex);
          const isPushed = talkBubbles.length === 2 && idx === 0 && talkBubbles[0].seatIndex === talkBubbles[1].seatIndex;
          return (
            <div
              key={b.id}
              className={cn(
                'absolute pointer-events-none',
                isPushed ? 'animate-talk-up z-20 opacity-70' : 'z-30',
              )}
              style={{
                left: `clamp(90px, ${pos.left}, calc(100% - 90px))`,
                top: `clamp(70px, ${pos.top}, calc(100% - 70px))`,
                ...(isPushed ? {} : { transform: 'translate(-50%, -50%)' }),
              }}
            >
              <div className="animate-action-pop">
                <div className="relative px-3 py-1.5 rounded-xl bg-black/85 border border-amber-400/40 shadow-lg max-w-[180px]">
                  <div className="text-[18px] text-amber-100 leading-snug break-words max-w-[9em]">
                    {b.text}
                  </div>
                </div>
              </div>
            </div>
          );
        })}

        {/* 错误提示 */}
        {errorMessage && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-red-900/85 border border-red-500 text-red-100 text-xs text-center max-w-[92%]">
            {errorMessage}
          </div>
        )}
      </main>

      {/* 等待阶段：房主操作 */}
      {isHost && !roomState.gameStarted && roomState.phase === 'waiting' && (
        <div className="absolute bottom-0 left-2 right-2 z-40 flex gap-2 pb-2 safe-bottom">
          <button
            onClick={() => setShowAddBot(true)}
            title="添加机器人"
            className="w-12 btn-3d btn-ivory !px-0 flex items-center justify-center"
          >
            <Bot className="w-5 h-5" />
          </button>
          {canReveal && (
            <button
              onClick={() => socketRef.current.emit('game:reveal')}
              className="flex-1 btn-3d btn-gold !py-3 flex items-center justify-center gap-2 text-sm"
            >
              摊牌
            </button>
          )}
          <button
            onClick={handleStart}
            className="flex-[1.4] btn-3d btn-gold !py-3 flex items-center justify-center gap-2 text-sm"
          >
            <Play className="w-4 h-4" />
            开始游戏
          </button>
        </div>
      )}

      {/* 操作栏 */}
      <div className="absolute bottom-0 left-0 right-0 z-40 px-2 pb-2 safe-bottom">
        {canReveal && (roomState.phase === 'showdown' || !isHost) ? (
          <button
            onClick={() => socketRef.current.emit('game:reveal')}
            className="w-full btn-3d btn-gold !py-3.5 flex items-center justify-center gap-2 text-base"
          >
            摊牌
          </button>
        ) : (
          <ActionBar
            prompt={isMyTurn ? actionPrompt : null}
            myChips={myChips}
            myCurrentBet={myCurrentBet}
            onAction={handleAction}
          />
        )}
      </div>

      {/* 排行榜底栏 */}
      {rankOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 animate-fade-in" onClick={() => setRankOpen(false)}>
          <div
            className="w-full max-h-[70dvh] rounded-t-2xl border-t border-amber-500/40 bg-[#14100c]/95 backdrop-blur-xl flex flex-col animate-sheet-in"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-amber-500/20 flex-shrink-0 safe-top">
              <h3 className="font-display text-amber-200 text-sm tracking-wider flex items-center gap-2">
                <Trophy className="w-4 h-4" />
                {roomState.finished ? '最终排名' : '排行榜'}
              </h3>
              <button onClick={() => setRankOpen(false)} className="p-2 rounded-full text-amber-100/60 active:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto scroll-thin px-3 py-2 space-y-1 min-h-0">
              <div className="flex items-center justify-between px-3 pb-1 text-[10px] text-amber-100/50">
                <span>名次 / 玩家</span>
                <span className="flex items-center gap-3">
                  <span className="w-12 text-right">得分</span>
                  <span className="w-14 text-right">筹码</span>
                </span>
              </div>
              {rankedPlayers.map((p, idx) => (
                <div
                  key={p.playerId}
                  className={cn(
                    'flex items-center justify-between px-3 py-2.5 rounded-xl text-sm',
                    p.playerId === playerId ? 'bg-amber-500/15' : 'bg-white/5',
                  )}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={cn(
                      'w-5 h-5 rounded-full text-[10px] flex items-center justify-center font-bold flex-shrink-0',
                      idx === 0 ? 'bg-yellow-500 text-black' :
                      idx === 1 ? 'bg-gray-400 text-black' :
                      idx === 2 ? 'bg-amber-700 text-amber-100' :
                      'bg-amber-500/20 text-amber-300',
                    )}>
                      {idx + 1}
                    </span>
                    <span className="truncate text-amber-100/90">{p.name}</span>
                    {p.isBot && <span className="text-[9px] px-1.5 py-px rounded bg-purple-700/80 text-purple-100 flex-shrink-0">AI</span>}
                    {p.playerId === roomState.hostId && <span className="text-[9px] px-1.5 py-px rounded bg-yellow-600/80 text-yellow-100 flex-shrink-0">房主</span>}
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0 ml-2">
                    <span className={cn(
                      'font-mono text-xs w-12 text-right',
                      (p.score ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400',
                    )}>
                      {(p.score ?? 0) >= 0 ? '+' : ''}{p.score ?? 0}
                    </span>
                    <span className="font-mono text-xs text-amber-200/80 w-14 text-right">
                      {formatChips(p.chips)}
                    </span>
                  </div>
                </div>
              ))}
              {rankedPlayers.length === 0 && (
                <div className="text-amber-100/30 text-[10px] text-center py-4">暂无玩家</div>
              )}
            </div>

            {/* 观众列表 */}
            {roomState.spectators.length > 0 && (
              <div className="px-4 py-2 border-t border-amber-500/15 flex-shrink-0">
                <div className="font-display text-amber-300/60 text-[10px] tracking-wider mb-1">
                  观众 ({roomState.spectators.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {roomState.spectators.map(sid => {
                    const sp = players.find(p => p.playerId === sid);
                    return (
                      <span key={sid} className="text-[10px] text-amber-100/40 bg-white/5 px-2 py-0.5 rounded-full">
                        {sp?.name || sid}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 上帝视角开关 */}
            {(isHost || (isSpectator && roomState.spectatorSeeCards)) && roomState.gameStarted && (
              <div className="px-4 py-3 border-t border-amber-500/15 flex items-center justify-between safe-bottom">
                <span className="text-xs text-amber-100/70">上帝视角（查看全部底牌）</span>
                <button
                  onClick={() => {
                    if (revealView) {
                      handleToggleReveal();
                      return;
                    }
                    if (!confirmReveal) {
                      setConfirmReveal(true);
                      setTimeout(() => setConfirmReveal(false), 3000);
                      return;
                    }
                    setConfirmReveal(false);
                    handleToggleReveal();
                  }}
                  className={cn(
                    'px-4 py-2 rounded-full text-[11px] font-display tracking-wider transition flex items-center gap-1.5',
                    revealView
                      ? 'bg-cyan-500/25 border border-cyan-400/60 text-cyan-200'
                      : confirmReveal
                        ? 'bg-red-600/30 border border-red-400/70 text-red-200'
                        : 'bg-amber-500/10 border border-amber-400/30 text-amber-200/70',
                  )}
                >
                  <Eye className="w-4 h-4" />
                  {revealView ? '已开启' : confirmReveal ? '再点一次确认' : '开启'}
                </button>
              </div>
            )}

            {roomState.finished && isHost && (
              <div className="px-4 py-3 border-t border-amber-500/15">
                <button
                  onClick={() => { setRankOpen(false); handleStart(); }}
                  className="btn-3d btn-gold w-full !py-3 flex items-center justify-center gap-2 text-sm"
                >
                  <Play className="w-4 h-4" />
                  再来一局（积分清零）
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 添加机器人底栏 */}
      {showAddBot && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 animate-fade-in" onClick={() => setShowAddBot(false)}>
          <div
            className="w-full rounded-t-2xl border-t border-amber-500/40 bg-[#14100c]/95 backdrop-blur-xl p-4 pb-5 safe-bottom animate-sheet-in"
            onClick={e => e.stopPropagation()}
          >
            <h3 className="font-display text-amber-200 text-base flex items-center gap-2 mb-1">
              <Bot className="w-5 h-5" />
              添加机器人
            </h3>
            <p className="text-[11px] text-amber-100/50 mb-3">选择角色，或直接随机添加</p>
            <div className="grid grid-cols-2 gap-2 max-h-[40dvh] overflow-y-auto scroll-thin pr-1">
              {BOT_ROLES.map(role => (
                <button
                  key={role.key}
                  onClick={() => handleAddBot(role.key)}
                  className="text-left px-3 py-2.5 rounded-xl bg-black/30 border border-amber-500/25 active:border-amber-400/60 active:bg-amber-500/10 transition"
                >
                  <div className="font-display text-amber-200 text-xs">{role.label}</div>
                  <div className="text-[10px] text-amber-100/50 mt-0.5 leading-snug line-clamp-2">{role.personality}</div>
                </button>
              ))}
            </div>
            <div className="flex gap-2 pt-3">
              <button onClick={() => handleAddBot()} className="btn-3d btn-gold flex-1 !py-3 flex items-center justify-center gap-2 text-sm">
                <Bot className="w-4 h-4" />
                随机添加
              </button>
              <button onClick={() => setShowAddBot(false)} className="btn-3d btn-ivory !py-3 px-5 text-sm">取消</button>
            </div>
          </div>
        </div>
      )}

      {/* 离开菜单：左上角按钮点开，自己选离席还是离开房间 */}
      {leaveMenuOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 animate-fade-in"
          onClick={() => setLeaveMenuOpen(false)}
        >
          <div
            className="glass-card rounded-2xl p-5 w-[min(320px,90vw)] space-y-3"
            onClick={e => e.stopPropagation()}
          >
            <button
              onClick={() => { setLeaveMenuOpen(false); handleStand(); }}
              disabled={roomState.gameStarted || !me?.isSitting}
              className="btn-3d btn-ivory w-full !py-3 flex items-center justify-center gap-2 text-sm disabled:opacity-40"
            >
              离开座位
            </button>
            <button
              onClick={() => { setLeaveMenuOpen(false); handleLeave(); }}
              className="btn-3d btn-blood w-full !py-3 flex items-center justify-center gap-2 text-sm"
            >
              离开房间
            </button>
            <button
              onClick={() => setLeaveMenuOpen(false)}
              className="btn-3d btn-ivory w-full !py-2.5 text-sm"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 表情选择器打开时，点其它地方关闭 */}
      {emojiPickerOpen && (
        <div className="fixed inset-0 z-[60]" onClick={() => setEmojiPickerOpen(false)} />
      )}

      {/* 点自己卡片弹出的常用表情面板 */}
      {emojiPickerOpen && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-[70]">
          <div className="grid grid-cols-4 gap-2 p-3 rounded-2xl bg-black/90 border border-amber-500/40 shadow-2xl animate-sheet-in">
            {QUICK_EMOJIS.map(e => (
              <button
                key={e}
                onClick={() => {
                  pushTalk(playerId, playerName, mySeatIndex, e);
                  setEmojiPickerOpen(false);
                }}
                className="w-11 h-11 flex items-center justify-center rounded-lg bg-white/5 active:bg-amber-500/20 text-2xl"
              >
                {e}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 聊天抽屉 */}
      <ChatSidebar open={chatOpen} onToggle={() => setChatOpen(false)} />
    </div>
  );
}

function nextSeat(state: any, fromSeat: number, maxSeats: number): number {
  if (fromSeat < 0) return -1;
  const seated = state.players.filter((p: any) => p.isSitting).map((p: any) => p.seatIndex);
  for (let i = 1; i <= maxSeats; i++) {
    const seat = (fromSeat + i) % maxSeats;
    if (seated.includes(seat)) return seat;
  }
  return -1;
}
