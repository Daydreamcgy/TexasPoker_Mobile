import { useEffect, useState } from 'react';
import { Flag, CheckCircle, Coins, TrendingUp, Flame, X } from 'lucide-react';
import type { ActionPrompt } from '../../shared/types';
import { cn } from '@/lib/utils';

interface ActionBarProps {
  prompt: ActionPrompt | null;
  myChips: number;
  myCurrentBet: number;
  disabled?: boolean;
  onAction: (action: { type: 'fold' | 'check' | 'call' | 'raise' | 'allin'; amount?: number }) => void;
}

export default function ActionBar({ prompt, myChips, myCurrentBet, disabled, onAction }: ActionBarProps) {
  const [raiseAmount, setRaiseAmount] = useState(0);
  const [showRaise, setShowRaise] = useState(false);

  useEffect(() => {
    if (prompt) {
      setRaiseAmount(Math.min(prompt.minRaise, prompt.maxRaise));
      setShowRaise(false);
    }
  }, [prompt]);

  if (!prompt) {
    return null;
  }

  const canCheck = prompt.canCheck;
  const callAmount = prompt.callAmount;
  const minRaise = prompt.minRaise;
  const maxRaise = prompt.maxRaise;
  const pot = prompt.pot;
  const sliderPct = maxRaise > minRaise ? ((raiseAmount - minRaise) / (maxRaise - minRaise)) * 100 : 0;

  function clampRaiseTo(amount: number): number {
    if (minRaise > maxRaise) return maxRaise;
    return Math.min(maxRaise, Math.max(minRaise, Math.floor(amount)));
  }

  const halfPotRaiseTo = clampRaiseTo(myCurrentBet + callAmount + (pot + callAmount) / 2);
  const potRaiseTo = clampRaiseTo(myCurrentBet + pot + callAmount * 2);

  function handleRaise() {
    if (raiseAmount >= maxRaise) {
      onAction({ type: 'allin' });
    } else {
      onAction({ type: 'raise', amount: raiseAmount });
    }
    setShowRaise(false);
  }

  return (
    <>
      {/* 加注底栏 */}
      {showRaise && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60 animate-fade-in">
          <div className="w-full rounded-t-2xl border-t border-amber-500/40 bg-[#1a0f09]/95 backdrop-blur-xl px-4 pt-4 pb-5 safe-bottom animate-sheet-in">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs text-amber-100/70 tracking-wider uppercase">加注到</span>
              <span className="font-display text-3xl text-amber-300 font-bold">{raiseAmount}</span>
              <button onClick={() => setShowRaise(false)} className="p-2 rounded-full text-amber-100/50 active:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setRaiseAmount(Math.max(minRaise, raiseAmount - prompt.bigBlind))}
                className="w-12 h-12 rounded-xl bg-amber-500/15 active:bg-amber-500/35 text-amber-200 text-xl font-bold border border-amber-500/25"
              >
                −
              </button>
              <input
                type="range"
                className="raise-slider flex-1"
                min={minRaise}
                max={maxRaise}
                step={prompt.bigBlind}
                value={raiseAmount}
                onChange={e => setRaiseAmount(Number(e.target.value))}
                style={{ ['--val' as any]: `${sliderPct}%` }}
              />
              <button
                onClick={() => setRaiseAmount(Math.min(maxRaise, raiseAmount + prompt.bigBlind))}
                className="w-12 h-12 rounded-xl bg-amber-500/15 active:bg-amber-500/35 text-amber-200 text-xl font-bold border border-amber-500/25"
              >
                +
              </button>
            </div>
            <div className="flex justify-between text-[10px] text-amber-100/50 mt-1">
              <span>最小 {minRaise}</span>
              <span>最大 {maxRaise} (全下)</span>
            </div>
            <div className="grid grid-cols-4 gap-2 mt-4">
              <QuickBetButton label="最小" value={minRaise} onClick={() => setRaiseAmount(minRaise)} />
              <QuickBetButton label="1/2 底池" value={halfPotRaiseTo} onClick={() => setRaiseAmount(halfPotRaiseTo)} />
              <QuickBetButton label="底池" value={potRaiseTo} onClick={() => setRaiseAmount(potRaiseTo)} />
              <QuickBetButton label="全下" value={maxRaise} onClick={() => setRaiseAmount(maxRaise)} />
            </div>
            <div className="flex gap-2 mt-4">
              <button
                onClick={handleRaise}
                className="btn-3d btn-gold flex-1 !py-3 flex items-center justify-center gap-2 text-sm"
              >
                <TrendingUp className="w-4 h-4" />
                确认加注到 {raiseAmount}
              </button>
              <button
                onClick={() => setShowRaise(false)}
                className="btn-3d btn-ivory !py-3 px-5 text-sm"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 底部操作栏 */}
      {!showRaise && (
        <div className="w-full flex items-stretch gap-2">
          <ActionButton
            label="弃牌"
            amount={null}
            danger
            disabled={disabled}
            onClick={() => onAction({ type: 'fold' })}
          >
            <Flag className="w-4 h-4" />
          </ActionButton>

          {canCheck ? (
            <ActionButton
              label="过牌"
              amount={null}
              disabled={disabled}
              onClick={() => onAction({ type: 'check' })}
            >
              <CheckCircle className="w-4 h-4" />
            </ActionButton>
          ) : (
            <ActionButton
              label="跟注"
              amount={callAmount}
              disabled={disabled || !prompt.canCall}
              onClick={() => onAction({ type: 'call' })}
            >
              <Coins className="w-4 h-4" />
            </ActionButton>
          )}

          <ActionButton
            label="加注"
            amount={null}
            disabled={disabled || minRaise > maxRaise}
            onClick={() => setShowRaise(true)}
          >
            <TrendingUp className="w-4 h-4" />
          </ActionButton>

          <ActionButton
            label="全下"
            amount={myChips}
            allin
            disabled={disabled || myChips <= 0}
            onClick={() => onAction({ type: 'allin' })}
          >
            <Flame className="w-4 h-4" />
          </ActionButton>
        </div>
      )}
    </>
  );
}

function ActionButton({
  label,
  amount,
  danger = false,
  allin = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  amount: number | null;
  danger?: boolean;
  allin?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 rounded-xl py-2.5',
        'border font-display tracking-wider text-xs transition active:translate-y-0.5 disabled:opacity-40',
        danger
          ? 'border-red-400/60 bg-gradient-to-b from-red-600 to-red-800 text-white shadow-lg shadow-red-950/40'
          : allin
            ? 'border-orange-400/70 bg-gradient-to-b from-orange-500 to-red-700 text-white shadow-lg shadow-red-950/40'
            : 'border-amber-400/50 bg-gradient-to-b from-amber-100 via-amber-300 to-amber-500 text-amber-950 shadow-lg shadow-black/40',
      )}
    >
      {children}
      <span className="truncate max-w-full px-0.5">{label}</span>
      {amount !== null && (
        <span className={cn('font-mono font-bold text-[11px] leading-none', danger ? 'text-red-100' : 'text-amber-900')}>
          {amount}
        </span>
      )}
    </button>
  );
}

function QuickBetButton({ label, value, onClick }: { label: string; value: number; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="py-2 rounded-lg bg-amber-500/15 active:bg-amber-500/35 text-amber-200 text-xs font-display tracking-wider border border-amber-500/25"
    >
      <span className="block leading-tight">{label}</span>
      <span className="block mt-0.5 font-mono text-[11px] text-amber-100/70 leading-tight">{value}</span>
    </button>
  );
}
