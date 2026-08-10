import type { Card, HandEvaluation } from '../../shared/types';
import { HandRank } from '../../shared/types';
import { RANK_VALUE } from './deck.js';

// 牌型中文名映射
const HAND_NAME: Record<HandRank, string> = {
  [HandRank.HighCard]: '高牌',
  [HandRank.Pair]: '一对',
  [HandRank.TwoPair]: '两对',
  [HandRank.ThreeOfAKind]: '三条',
  [HandRank.Straight]: '顺子',
  [HandRank.Flush]: '同花',
  [HandRank.FullHouse]: '葫芦',
  [HandRank.FourOfAKind]: '四条',
  [HandRank.StraightFlush]: '同花顺',
  [HandRank.RoyalFlush]: '皇家同花顺',
};

interface Combo {
  cards: Card[];
  rankCounts: Map<number, number>;
  suitCounts: Map<string, Card[]>;
}

// 从 5/6/7 张牌中找出最强 5 张组合
export function evaluateBest(cards: Card[]): HandEvaluation {
  if (cards.length < 5) {
    throw new Error('至少需要 5 张牌');
  }
  // 枚举所有 C(n,5) 组合
  const combos = combinations(cards, 5);
  let best: HandEvaluation | null = null;
  for (const combo of combos) {
    const ev = evaluateFive(combo);
    if (!best || compareHand(ev, best) > 0) {
      best = ev;
    }
  }
  return best!;
}

// 评估恰好 5 张牌的牌型
function evaluateFive(cards: Card[]): HandEvaluation {
  const values = cards.map(c => RANK_VALUE[c.rank]).sort((a, b) => b - a);
  const suits = cards.map(c => c.suit);

  const valueCounts = new Map<number, number>();
  for (const v of values) {
    valueCounts.set(v, (valueCounts.get(v) || 0) + 1);
  }

  const isFlush = suits.every(s => s === suits[0]);
  const { isStraight, straightHigh } = checkStraight(values);

  // 按出现次数降序、然后按点数降序排列
  const groups = Array.from(valueCounts.entries())
    .sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const counts = groups.map(g => g[1]);
  const tieValues = groups.map(g => g[0]);

  let rank: HandRank;
  if (isFlush && isStraight && straightHigh === 14) {
    rank = HandRank.RoyalFlush;
  } else if (isFlush && isStraight) {
    rank = HandRank.StraightFlush;
  } else if (counts[0] === 4) {
    rank = HandRank.FourOfAKind;
  } else if (counts[0] === 3 && counts[1] === 2) {
    rank = HandRank.FullHouse;
  } else if (isFlush) {
    rank = HandRank.Flush;
  } else if (isStraight) {
    rank = HandRank.Straight;
  } else if (counts[0] === 3) {
    rank = HandRank.ThreeOfAKind;
  } else if (counts[0] === 2 && counts[1] === 2) {
    rank = HandRank.TwoPair;
  } else if (counts[0] === 2) {
    rank = HandRank.Pair;
  } else {
    rank = HandRank.HighCard;
  }

  // 顺子/同花顺需要用 straightHigh 作为 tiebreaker
  let tiebreakers = tieValues;
  if (rank === HandRank.Straight || rank === HandRank.StraightFlush || rank === HandRank.RoyalFlush) {
    tiebreakers = [straightHigh];
  }

  return {
    rank,
    tiebreakers,
    bestFive: cards,
    name: HAND_NAME[rank],
  };
}

function checkStraight(valuesDesc: number[]): { isStraight: boolean; straightHigh: number } {
  const unique = Array.from(new Set(valuesDesc)).sort((a, b) => b - a);
  if (unique.length < 5) return { isStraight: false, straightHigh: 0 };
  // 普通顺子
  for (let i = 0; i <= unique.length - 5; i++) {
    if (unique[i] - unique[i + 4] === 4) {
      return { isStraight: true, straightHigh: unique[i] };
    }
  }
  // A-2-3-4-5 轮子（A 当 1）
  if (unique.includes(14) && unique.includes(2) && unique.includes(3) && unique.includes(4) && unique.includes(5)) {
    return { isStraight: true, straightHigh: 5 };
  }
  return { isStraight: false, straightHigh: 0 };
}

// 比较两手牌：正数 a 大，负数 b 大，0 相等
export function compareHand(a: HandEvaluation, b: HandEvaluation): number {
  if (a.rank !== b.rank) return a.rank - b.rank;
  for (let i = 0; i < Math.max(a.tiebreakers.length, b.tiebreakers.length); i++) {
    const av = a.tiebreakers[i] || 0;
    const bv = b.tiebreakers[i] || 0;
    if (av !== bv) return av - bv;
  }
  return 0;
}

// 从数组中取 k 个元素的所有组合
function combinations<T>(arr: T[], k: number): T[][] {
  const result: T[][] = [];
  const combo: T[] = [];
  function backtrack(start: number) {
    if (combo.length === k) {
      result.push([...combo]);
      return;
    }
    for (let i = start; i < arr.length; i++) {
      combo.push(arr[i]);
      backtrack(i + 1);
      combo.pop();
    }
  }
  backtrack(0);
  return result;
}

export { HAND_NAME };
