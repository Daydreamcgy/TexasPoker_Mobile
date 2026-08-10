import { create } from 'zustand';
import type {
  ActionPrompt,
  Card,
  GamePhase,
  PlayerState,
  RoomState,
  ShowdownResult,
  SpectatorView,
} from '../../shared/types';

interface ChatMessage {
  playerId?: string;
  playerName: string;
  text: string;
  timestamp: number;
  system?: boolean;
}

interface GameStore {
  // 玩家身份
  playerId: string | null;
  playerName: string;
  roomId: string | null;
  isHost: boolean;

  // 房间与游戏状态
  roomState: RoomState | null;
  myCards: Card[];
  actionPrompt: ActionPrompt | null;
  showdownResult: ShowdownResult | null;
  spectatorView: SpectatorView | null;
  myHand: { handNumber: number; handName: string } | null; // 玩家自己的实时牌型（默认功能）
  revealView: boolean; // 房主上帝视角开关（测试用）
  chatMessages: ChatMessage[];
  errorMessage: string | null;
  phase: GamePhase;

  // Actions
  setIdentity: (playerId: string, name: string, roomId: string, isHost: boolean) => void;
  setRoomState: (state: RoomState) => void;
  setMyCards: (cards: Card[]) => void;
  setActionPrompt: (prompt: ActionPrompt | null) => void;
  setShowdown: (result: ShowdownResult | null) => void;
  setSpectatorView: (view: SpectatorView | null) => void;
  setMyHand: (info: { handNumber: number; handName: string }) => void;
  setRevealView: (view: boolean) => void;
  addChatMessage: (msg: ChatMessage) => void;
  setError: (msg: string | null) => void;
  reset: () => void;

  // 派生
  currentPlayer: () => PlayerState | undefined;
  isMyTurn: () => boolean;
}

const IDENTITY_STORAGE = {
  playerId: 'texpoker_player_id',
  roomId: 'texpoker_room_id',
};

function loadStored(key: string): string {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) || '' : '';
  } catch {
    return '';
  }
}

export const useGameStore = create<GameStore>((set, get) => ({
  // 从本地恢复身份，刷新页面后仍保持原玩家/房主身份
  playerId: loadStored(IDENTITY_STORAGE.playerId) || null,
  playerName: loadStored('texpoker_name'),
  roomId: loadStored(IDENTITY_STORAGE.roomId) || null,
  isHost: false,
  roomState: null,
  myCards: [],
  actionPrompt: null,
  showdownResult: null,
  spectatorView: null,
  myHand: null,
  revealView: false,
  chatMessages: [],
  errorMessage: null,
  phase: 'waiting',

  setIdentity: (playerId, name, roomId, isHost) => {
    try {
      if (playerId) localStorage.setItem(IDENTITY_STORAGE.playerId, playerId);
      if (roomId) localStorage.setItem(IDENTITY_STORAGE.roomId, roomId);
    } catch {
      // 忽略存储异常
    }
    return set({ playerId, playerName: name, roomId, isHost });
  },
  setRoomState: (state) =>
    set((s) => {
      // 允许传入 null 清空房间状态（切换房间时使用）
      if (!state) {
        return {
          roomState: null,
          phase: 'waiting',
          showdownResult: null,
          spectatorView: null,
          myHand: null,
        };
      }
      return {
        roomState: state,
        isHost: s.playerId === state.hostId,
        phase: state.phase,
        // 等待房主开始下一手期间保留上一手的摊牌结果（河牌与亮牌手牌），新一手开始时清除
        showdownResult: state.gameStarted ? null : s.showdownResult,
        // 观战视角只在同一手内有效：新手或等待阶段自动清空
        spectatorView: state.gameStarted && s.spectatorView?.handNumber === state.handNumber
          ? s.spectatorView
          : null,
        // 自己的实时牌型同样只在同一手内有效
        myHand: state.gameStarted && s.myHand?.handNumber === state.handNumber
          ? s.myHand
          : null,
      };
    }),
  setMyCards: (cards) => set({ myCards: cards }),
  setActionPrompt: (prompt) => set({ actionPrompt: prompt }),
  setShowdown: (result) => set({ showdownResult: result }),
  setSpectatorView: (view) => set({ spectatorView: view }),
  setMyHand: (info) => set({ myHand: info }),
  setRevealView: (view) => set({ revealView: view }),
  addChatMessage: (msg) =>
    set((s) => ({ chatMessages: [...s.chatMessages.slice(-99), msg] })),
  setError: (msg) => set({ errorMessage: msg }),
  reset: () => {
    try {
      localStorage.removeItem(IDENTITY_STORAGE.playerId);
      localStorage.removeItem(IDENTITY_STORAGE.roomId);
    } catch {
      // 忽略存储异常
    }
    return set({
      playerId: null,
      playerName: '',
      roomId: null,
      isHost: false,
      roomState: null,
      myCards: [],
      actionPrompt: null,
      showdownResult: null,
      spectatorView: null,
      myHand: null,
      revealView: false,
      chatMessages: [],
      errorMessage: null,
      phase: 'waiting',
    });
  },

  currentPlayer: () => {
    const { roomState } = get();
    if (!roomState || roomState.currentPlayerIndex < 0) return undefined;
    return roomState.players.find(p => p.seatIndex === roomState.currentPlayerIndex);
  },
  isMyTurn: () => {
    const { roomState, playerId } = get();
    if (!roomState || !playerId) return false;
    return roomState.players.some(
      p => p.playerId === playerId && p.seatIndex === roomState.currentPlayerIndex
    );
  },
}));
