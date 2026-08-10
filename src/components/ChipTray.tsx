import { formatChips } from '@/lib/poker';
import { cn } from '@/lib/utils';
import type { RefObject } from 'react';

interface ChipBet {
  playerId: string;
  name: string;
  amount: number;
  seatIndex: number;
}

interface ChipTrayProps {
  chipBets: ChipBet[];
  potAmount: number;
  /** 正在进行的收码动画金额 */
  collectAnim?: { playerId: string; amount: number; name: string } | null;
  /** 底池元素锚点，用于定位飞筹码终点 */
  potAnchorRef?: RefObject<HTMLDivElement>;
}

export default function ChipTray({ chipBets, potAmount, collectAnim, potAnchorRef }: ChipTrayProps) {
  // 有下注数据的才显示
  const activeBets = chipBets.filter(b => b.amount > 0);

  if (activeBets.length === 0 && potAmount === 0 && !collectAnim) return null;

  return (
    <div className="flex flex-col items-center gap-2">
      {/* 各玩家下注筹码堆 */}
      {activeBets.length > 0 && (
        <div className="flex flex-wrap justify-center gap-1.5 max-w-[560px]">
          {activeBets.map((bet, idx) => (
            <div
              key={bet.playerId}
              className={cn(
                'flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px]',
                'bg-black/30 border border-amber-500/20 animate-bet-in'
              )}
            >
              {/* 筹码图标（轮换颜色） */}
              <span className={cn('chip-icon', ['', 'chip-red', 'chip-blue', 'chip-green', 'chip-black'][idx % 5] || '')} />
              <span className="text-amber-300/80 font-mono font-bold">{formatChips(bet.amount)}</span>
              <span className="text-amber-100/40">{bet.name}</span>
            </div>
          ))}
        </div>
      )}

      {/* 底池 */}
      {potAmount > 0 && (
        <div
          ref={potAnchorRef}
          className={cn(
          'flex items-center gap-2 px-4 py-1.5 rounded-full',
          'bg-black/40 border border-amber-500/40',
          collectAnim && 'animate-pot-glow',
        )}>
          <span className="flex -space-x-1.5">
            <span className="chip-icon chip-red lg" />
            <span className="chip-icon chip-green lg" />
            <span className="chip-icon chip-gold lg" />
          </span>
          <span className="text-xs text-amber-100/60 tracking-wider">底池</span>
          <span className="font-display text-lg text-amber-300 font-bold">{formatChips(potAmount)}</span>
        </div>
      )}

      {/* 收码动画提示 */}
      {collectAnim && (
        <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-yellow-500/20 border border-yellow-400/50 animate-pot-collect">
          <span className="chip-icon chip-gold" />
          <span className="text-yellow-300 font-bold">+{formatChips(collectAnim.amount)}</span>
          <span className="text-yellow-100/80 text-xs">{collectAnim.name}</span>
        </div>
      )}
    </div>
  );
}
