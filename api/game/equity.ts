/**
 * 实时胜率计算（观众视角）
 *
 * - 翻前：蒙特卡洛模拟（按人数自适应采样数），异步分片避免阻塞事件循环
 * - 翻牌：精确枚举所有剩余“转牌+河牌”组合
 * - 转牌：精确枚举所有剩余河牌
 * - 河牌：直接按当前牌面判定输赢 / 平分
 *
 * 说明：折叠玩家的底牌服务端已知且观众可见，因此一并从剩余牌堆中剔除，
 * 结果等价于“全知视角”的真实胜率。
 */
import type { Card, GamePhase, HandEvaluation, SpectatorView } from '../../shared/types';
import { createDeck } from './deck.js';
import { compareHand, evaluateBest } from './handEvaluator.js';

export interface EquityInput {
  handNumber: number;
  phase: GamePhase;
  communityCards: Card[];
  // playerId -> 底牌（所有在座玩家，含已弃牌玩家）
  holeCards: Record<string, Card[]>;
  // 参与胜率计算的玩家（未弃牌的在座玩家）
  activePlayerIds: string[];
}

function cardKey(card: Card): string {
  return `${card.rank}${card.suit}`;
}

// 按人数自适应蒙特卡洛采样次数
function pickIterations(activeCount: number): number {
  // 手机内嵌服务器 CPU 较弱，降低采样避免卡顿
  if (process.env.MOBILE_STATIC === '1') {
    if (activeCount <= 4) return 1500;
    if (activeCount <= 8) return 800;
    return 500;
  }
  if (activeCount <= 4) return 5000;
  if (activeCount <= 8) return 3000;
  return 1500;
}

// 从剩余牌堆中随机抽取 k 张（部分 Fisher-Yates，只洗前 k 个位置）
function sampleCards(remaining: Card[], k: number): Card[] {
  const pool = remaining.slice();
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(Math.random() * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, k);
}

function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

// 当前最佳牌型中文名：翻前只有对子/高牌
export function bestHandName(hole: Card[], board: Card[]): string {
  const seven = [...hole, ...board];
  if (seven.length >= 5) {
    return evaluateBest(seven).name;
  }
  return hole.length >= 2 && hole[0].rank === hole[1].rank ? '一对' : '高牌';
}

export async function computeEquity(input: EquityInput): Promise<SpectatorView> {
  const { handNumber, phase, communityCards, holeCards, activePlayerIds } = input;
  const activeIds = activePlayerIds.slice().sort();

  // 剩余牌堆 = 整副牌 - 所有已知底牌 - 公共牌
  const known = new Set<string>();
  for (const cards of Object.values(holeCards)) {
    for (const c of cards) known.add(cardKey(c));
  }
  for (const c of communityCards) known.add(cardKey(c));
  const remaining = createDeck().filter(c => !known.has(cardKey(c)));

  // 平局按份额累计：1 个赢家 +1，m 人平分则每人 +1/m
  const wins = new Map<string, number>();

  function accumulate(board: Card[]): void {
    const evals: Array<{ id: string; hand: HandEvaluation }> = [];
    for (const id of activeIds) {
      const hole = holeCards[id] || [];
      if (hole.length < 2) continue;
      evals.push({ id, hand: evaluateBest([...hole, ...board]) });
    }
    if (evals.length === 0) return;
    evals.sort((a, b) => compareHand(b.hand, a.hand));
    const best = evals[0].hand;
    const winners = evals.filter(e => compareHand(e.hand, best) === 0);
    const share = 1 / winners.length;
    for (const w of winners) {
      wins.set(w.id, (wins.get(w.id) || 0) + share);
    }
  }

  let samples = 0;
  const boardSoFar = [...communityCards];

  if (phase === 'preflop') {
    const toDeal = 5 - boardSoFar.length;
    const iterations = pickIterations(activeIds.length);
    for (let i = 0; i < iterations; i++) {
      if (i > 0 && i % 500 === 0) await yieldToEventLoop();
      accumulate([...boardSoFar, ...sampleCards(remaining, toDeal)]);
      samples++;
    }
  } else if (phase === 'flop') {
    for (let i = 0; i < remaining.length; i++) {
      for (let j = i + 1; j < remaining.length; j++) {
        accumulate([...boardSoFar, remaining[i], remaining[j]]);
        samples++;
      }
    }
  } else if (phase === 'turn') {
    for (const c of remaining) {
      accumulate([...boardSoFar, c]);
      samples++;
    }
  } else {
    // river / showdown：无剩余公共牌，直接判定
    accumulate(boardSoFar);
    samples = 1;
  }

  const equity: Record<string, number> = {};
  for (const id of activeIds) {
    const ratio = (wins.get(id) || 0) / samples;
    equity[id] = Math.round(ratio * 1000) / 10;
  }

  // 实时牌型：所有在座玩家（含已弃牌），翻前只有对子/高牌
  const handName: Record<string, string> = {};
  for (const id of Object.keys(holeCards)) {
    const hole = holeCards[id] || [];
    if (hole.length < 2) continue;
    handName[id] = bestHandName(hole, boardSoFar);
  }

  return {
    handNumber,
    phase,
    communityCards: boardSoFar,
    cards: holeCards,
    equity,
    handName,
    method: phase === 'preflop' ? 'monte-carlo' : 'exact',
    samples,
  };
}
