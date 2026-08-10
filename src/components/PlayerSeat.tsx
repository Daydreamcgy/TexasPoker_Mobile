import { Eye, User, Bot as BotIcon, Crown } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { PlayerState } from '../../shared/types';
import PokerCard from './PokerCard';
import EquityDisplay from './EquityDisplay';
import { formatChips } from '@/lib/poker';
import { cn } from '@/lib/utils';

interface PlayerSeatProps {
  player: PlayerState;
  isCurrentPlayer: boolean;
  isDealer: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
  isWinner: boolean;
  isMe: boolean;
  isHost?: boolean;
  showCards: boolean;
  cards?: { rank: string; suit: string }[];
  seatIndex: number;
  dealing?: boolean;
  hideCards?: boolean;
  showKickBot?: boolean;
  onKickBot?: () => void;
  showStand?: boolean;
  onStand?: () => void;
  equity?: number;
  equityLeader?: boolean;
  handName?: string;
  compact?: boolean;
}

const ACTION_LABEL: Record<string, string> = {
  fold: '弃牌',
  check: '过牌',
  call: '跟注',
  raise: '加注',
  allin: '全下',
};

export default function PlayerSeat({
  player,
  isCurrentPlayer,
  isDealer,
  isSmallBlind,
  isBigBlind,
  isWinner,
  isMe,
  isHost = false,
  showCards,
  cards,
  seatIndex,
  dealing = false,
  hideCards = false,
  showKickBot = false,
  onKickBot,
  showStand = false,
  onStand,
  equity,
  equityLeader = false,
  handName,
  compact = false,
}: PlayerSeatProps) {
  const [revealed, setRevealed] = useState(false);
  const displayName = player.name.includes('·') ? player.name.split('·').pop()! : player.name;

  useEffect(() => {
    if (hideCards) {
      setRevealed(false);
      return;
    }
    if (dealing && showCards && cards?.length) {
      const delay = 300 + (seatIndex % 4) * 120;
      const t = setTimeout(() => setRevealed(true), delay);
      return () => clearTimeout(t);
    }
    if (!dealing) {
      setRevealed(true);
    }
  }, [hideCards, dealing, showCards, cards?.length, seatIndex]);

  return (
    <div
      className={cn(
        'player-seat relative flex flex-col items-center rounded-lg px-1.5 py-1',
        'bg-black/55 backdrop-blur-sm border border-white/10',
        'min-w-0',
        compact && 'max-w-[78px]',
        isCurrentPlayer && 'active',
        player.isFolded && 'folded',
        isWinner && 'winner',
      )}
    >
      {/* 徽章（庄家/盲注/机器人/房主）放到座位上方，不挤占名字 */}
      {(isDealer || isSmallBlind || isBigBlind || player.isBot || isHost) && (
        <div className="absolute -top-6 left-1/2 -translate-x-1/2 flex items-center gap-0.5 z-10">
          {isDealer && <span className="w-3.5 h-3.5 rounded-full bg-white text-black text-[8px] font-bold flex items-center justify-center shadow-md">D</span>}
          {isSmallBlind && <span className="w-3.5 h-3.5 rounded-full bg-blue-600 text-white text-[8px] font-bold flex items-center justify-center shadow-md">SB</span>}
          {isBigBlind && <span className="w-3.5 h-3.5 rounded-full bg-purple-600 text-white text-[8px] font-bold flex items-center justify-center shadow-md">BB</span>}
          {player.isBot
            ? <span title={player.personality ? `角色设定：${player.personality}` : '机器人'}><BotIcon className="w-3 h-3 text-purple-300 flex-shrink-0" /></span>
            : <User className="w-3 h-3 text-amber-100/70 flex-shrink-0" />}
          {isHost && <Crown className="w-3 h-3 text-yellow-400 flex-shrink-0" />}
          {player.isBot && <span className="text-[7px] px-1 rounded bg-purple-700/80 text-purple-100 font-display flex-shrink-0">AI</span>}
        </div>
      )}

      {/* 名字独占一行 */}
      <div className="flex items-center justify-center gap-0.5 w-full mb-1">
        <span className={cn('text-[11px] font-medium truncate', compact ? 'max-w-[60px]' : 'max-w-[72px]', isMe ? 'text-amber-300' : 'text-amber-100')}>
          {displayName}
        </span>
        {isMe && <span className="text-[9px] text-amber-400/70 flex-shrink-0">(我)</span>}
      </div>

      {/* 手牌 + 行动标识 */}
      <div className="relative flex gap-0.5 min-h-[52px] items-center justify-center w-full">
        {player.isSitting ? (
          showCards && cards && cards.length > 0 ? (
            revealed && !hideCards ? (
              cards.map((c, i) => (
                <div key={i} className={cn(player.lastAction === 'fold' && 'animate-fold')}>
                  <PokerCard card={c as any} size="xs" animateFlip highlight={isWinner} />
                </div>
              ))
            ) : (
              <>
                <PokerCard back size="xs" />
                <PokerCard back size="xs" />
              </>
            )
          ) : player.isFolded ? (
            <div className="relative">
              <div className="flex gap-0.5 opacity-40">
                <PokerCard back size="xs" />
                <PokerCard back size="xs" />
              </div>
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="px-1.5 py-px rounded-full bg-gray-800/80 border border-gray-500/40 text-gray-300 text-[9px] whitespace-nowrap">
                  已弃牌
                </span>
              </div>
            </div>
          ) : (
            <>
              <PokerCard back size="xs" />
              <PokerCard back size="xs" />
            </>
          )
        ) : (
          <div className="text-[9px] text-amber-100/30">空位</div>
        )}
        {player.isSitting && !player.isFolded && (player.lastAction || player.currentBet > 0) && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className={cn(
              'px-2 py-0.5 rounded-full text-[11px] font-display tracking-wider whitespace-nowrap shadow-md animate-action-pop',
              player.lastAction === 'allin' ? 'bg-red-600 text-white' :
              player.lastAction === 'raise' ? 'bg-gradient-to-b from-yellow-300 to-amber-500 text-black' :
              player.lastAction === 'call' ? 'bg-emerald-600/80 text-white' :
              player.lastAction === 'check' ? 'bg-blue-700/90 text-white' :
              'bg-black/60 text-amber-200/90',
            )}>
              {player.lastAction === 'check'
                ? '过牌'
                : player.lastAction
                  ? `${ACTION_LABEL[player.lastAction]} ${formatChips(player.currentBet)}`
                  : `下注 ${formatChips(player.currentBet)}`}
            </span>
          </div>
        )}
      </div>

      {/* 筹码 + 胜率 */}
      <div className="flex items-center h-[16px] mt-1 gap-1">
        {equity !== undefined && <EquityDisplay equity={equity} leader={equityLeader} size="sm" />}
        <span className="flex items-center gap-0.5">
          <span className="chip-icon chip-gold sm" />
          <span className={cn('font-display text-xs font-bold leading-none', isWinner ? 'text-yellow-300' : 'text-amber-300')}>
            {formatChips(player.chips)}
          </span>
        </span>
      </div>

      {/* 实时牌型 */}
      {handName && (
        <div className="h-[14px] mt-0.5 flex items-center justify-center max-w-full">
          <span className="px-1.5 py-px rounded-full bg-black/45 border border-amber-400/35 text-amber-200 text-[9px] font-display tracking-wider whitespace-nowrap shadow-sm">
            {handName}
          </span>
        </div>
      )}

      {/* 全下标识 */}
      {player.isAllIn && (
        <div className="absolute -top-12 left-1/2 -translate-x-1/2 px-1.5 py-px rounded-full bg-yellow-500 text-black text-[8px] font-display font-bold tracking-wider shadow-md z-20 whitespace-nowrap">
          ALL IN
        </div>
      )}

      {/* 断线/观战提示 */}
      {!player.isConnected && player.isSitting && (
        <div className="absolute -top-1.5 -right-1.5">
          <Eye className="w-3 h-3 text-amber-400/60" />
        </div>
      )}

      {/* 房主踢机器人 */}
      {showKickBot && (
        <button
          onClick={onKickBot}
          className="mt-0.5 px-2 py-0.5 rounded-md bg-red-900/70 border border-red-500/40 text-red-100 text-[9px] font-display tracking-wider active:bg-red-700/80"
        >
          踢出
        </button>
      )}

      {/* 离席 */}
      {showStand && (
        <button
          onClick={onStand}
          className="mt-0.5 px-2 py-0.5 rounded-md bg-amber-900/60 border border-amber-400/50 text-amber-100 text-[9px] font-display tracking-wider active:bg-amber-700/70"
        >
          离席
        </button>
      )}
    </div>
  );
}

export function EmptySeat({
  seatIndex,
  onSit,
  disabled,
  compact = false,
}: {
  seatIndex: number;
  onSit?: (i: number) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-lg',
        'bg-black/15 border border-dashed border-amber-500/20',
        compact ? 'min-w-[56px] min-h-[40px] px-1 py-0.5' : 'min-w-[64px] min-h-[52px] px-1.5 py-1',
        !disabled && 'cursor-pointer active:border-amber-400/60 active:bg-amber-500/10',
      )}
      onClick={() => !disabled && onSit?.(seatIndex)}
    >
      <div className="text-amber-100/30 text-[9px] tracking-wider">座位 {seatIndex + 1}</div>
      {!disabled && (
        <div className="text-amber-400/60 text-[10px] mt-0.5 font-display">点击入座</div>
      )}
    </div>
  );
}
