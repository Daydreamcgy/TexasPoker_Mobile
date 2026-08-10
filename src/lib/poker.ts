import type { Card, Suit } from '../../shared/types';

export const SUIT_SYMBOL: Record<Suit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

export const SUIT_COLOR: Record<Suit, 'red' | 'black'> = {
  spades: 'black',
  hearts: 'red',
  diamonds: 'red',
  clubs: 'black',
};

export function formatChips(amount: number): string {
  if (amount >= 10000) return `${(amount / 1000).toFixed(1)}k`;
  if (amount >= 1000) return amount.toLocaleString();
  return String(amount);
}

// 根据筹码金额生成视觉筹码堆叠
export function chipStack(amount: number): Array<'red' | 'blue' | 'green' | 'black' | 'gold'> {
  if (amount <= 0) return [];
  const stack: Array<'red' | 'blue' | 'green' | 'black' | 'gold'> = [];
  const gold = Math.floor(amount / 1000);
  const black = Math.floor((amount % 1000) / 100);
  const green = Math.floor((amount % 100) / 25);
  const blue = Math.floor((amount % 25) / 5);
  const red = Math.floor(amount % 5);
  for (let i = 0; i < Math.min(gold, 3); i++) stack.push('gold');
  for (let i = 0; i < Math.min(black, 3); i++) stack.push('black');
  for (let i = 0; i < Math.min(green, 3); i++) stack.push('green');
  for (let i = 0; i < Math.min(blue, 2); i++) stack.push('blue');
  for (let i = 0; i < Math.min(red, 2); i++) stack.push('red');
  return stack.slice(0, 8);
}

export function cardLabel(card: Card): string {
  return `${card.rank}${SUIT_SYMBOL[card.suit]}`;
}

// 阶段中文名
export function phaseLabel(phase: string): string {
  const map: Record<string, string> = {
    waiting: '等待开始',
    preflop: '翻前',
    flop: '翻牌',
    turn: '转牌',
    river: '河牌',
    showdown: '摊牌',
  };
  return map[phase] || phase;
}
