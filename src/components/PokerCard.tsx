import type { Card } from '../../shared/types';
import { SUIT_COLOR, SUIT_SYMBOL } from '@/lib/poker';
import { cn } from '@/lib/utils';

interface PokerCardProps {
  card?: Card;
  back?: boolean;
  size?: 'xxs' | 'xs' | 'sm' | 'md' | 'lg';
  highlight?: boolean;
  className?: string;
  animateDeal?: boolean;
  animateFlip?: boolean;
}

const SIZE_MAP = {
  xxs: { w: 'w-7', h: 'h-11', text: 'text-[7px]', suit: 'text-xs' },
  xs: { w: 'w-9', h: 'h-[52px]', text: 'text-[9px]', suit: 'text-base' },
  sm: { w: 'w-12', h: 'h-16', text: 'text-xs', suit: 'text-lg' },
  md: { w: 'w-[60px]', h: 'h-[84px]', text: 'text-sm', suit: 'text-3xl' },
  lg: { w: 'w-20', h: 'h-28', text: 'text-base', suit: 'text-4xl' },
};

export default function PokerCard({
  card,
  back = false,
  size = 'md',
  highlight = false,
  className,
  animateDeal = false,
  animateFlip = false,
}: PokerCardProps) {
  const s = SIZE_MAP[size];

  if (back || !card) {
    return (
      <div
        className={cn(
          'poker-card back rounded-md flex-shrink-0',
          s.w, s.h,
          animateDeal && 'card-deal',
          className
        )}
      />
    );
  }

  const color = SUIT_COLOR[card.suit];
  const symbol = SUIT_SYMBOL[card.suit];

  return (
    <div
      className={cn(
        'poker-card rounded-md flex-shrink-0',
        s.w, s.h,
        color,
        highlight && 'ring-2 ring-yellow-300 ring-offset-2 ring-offset-emerald-900',
        animateDeal && 'card-deal',
        animateFlip && 'card-flip',
        className
      )}
    >
      <div className={cn('corner-tl font-display', s.text)}>
        <div>{card.rank}</div>
        <div>{symbol}</div>
      </div>
      <div className={cn('suit-big', s.suit)}>{symbol}</div>
      <div className={cn('corner-br font-display', s.text)}>
        <div>{card.rank}</div>
        <div>{symbol}</div>
      </div>
    </div>
  );
}
