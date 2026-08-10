import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

// 数字补间动画：从当前显示值平滑滚动到目标值
function useAnimatedNumber(target: number, duration = 800): number {
  const [display, setDisplay] = useState(target);
  const currentRef = useRef(target);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const from = currentRef.current;
    if (from === target) return;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const value = from + (target - from) * easeOutCubic(progress);
      currentRef.current = value;
      setDisplay(value);
      if (progress < 1) {
        rafRef.current = requestAnimationFrame(tick);
      }
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, [target, duration]);

  return display;
}

interface EquityDisplayProps {
  equity: number;
  leader?: boolean; // 当前胜率最高者：金色高亮
  size?: 'sm' | 'md';
}

export default function EquityDisplay({ equity, leader = false, size = 'md' }: EquityDisplayProps) {
  const animated = useAnimatedNumber(equity, 800);
  const [pulsing, setPulsing] = useState(false);

  // 数值变化时触发一次弹出高亮
  useEffect(() => {
    setPulsing(true);
    const timer = setTimeout(() => setPulsing(false), 650);
    return () => clearTimeout(timer);
  }, [equity]);

  return (
    <span
      className={cn(
        'font-display font-black tabular-nums leading-none',
        size === 'sm' ? 'text-[12px]' : 'text-[19px]',
        leader ? 'text-yellow-300' : 'text-white',
        pulsing && 'equity-pop',
      )}
      style={{ textShadow: '0 2px 6px rgba(0,0,0,0.8)' }}
    >
      {animated.toFixed(1)}
      <span className={cn('font-bold opacity-90 ml-px', size === 'sm' ? 'text-[8px]' : 'text-[11px]')}>%</span>
    </span>
  );
}
