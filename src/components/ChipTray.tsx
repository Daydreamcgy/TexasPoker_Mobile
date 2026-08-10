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
