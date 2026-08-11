// 对局回合信息记录器：一局游戏一份 JSONL 文件
// 文件结构：首行 game 头信息，随后每行一个 hand 记录，末行 gameEnd
import fs from 'node:fs';
import path from 'node:path';
import type { Card } from '../../shared/types';
import type { PlayerAction } from '../../shared/types';
import { BOT_ROLES } from '../../shared/roles';

export type LogActionType = PlayerAction['type'] | 'blind';

export interface ActionRecord {
  seatIndex: number;
  playerId: string;
  name: string;
  action: LogActionType;
  amount?: number; // raise=加注到总额 / call=跟注额 / allin=总下注 / blind=盲注额
  streetBet: number; // 该玩家本街累计下注
  potAfter: number;  // 动作后底池
}

export interface BotDecisionRecord {
  playerId: string;
  name: string;
  roleKey?: string;
  street: string;
  source: 'deepseek' | 'rule';
  action: PlayerAction;
  analysis?: string;
  reason?: string;
  talk?: string | null;
  bluff?: boolean;
  systemPrompt?: string;
  userPrompt?: string;
  rawOutput?: string;
}

export interface StreetRecord {
  street: 'preflop' | 'flop' | 'turn' | 'river';
  communityCards: Card[];
  actions: ActionRecord[];
}

export interface HandRecord {
  type: 'hand';
  finalized?: boolean; // true=完整手牌（摊牌后）；false=街级部分记录（崩溃恢复用）
  handNumber: number;
  startedAt: number;
  dealerSeat: number;
  players: Array<{
    playerId: string;
    name: string;
    seatIndex: number;
    isBot?: boolean;
    roleKey?: string;
    personality?: string;
    chips: number;
    score?: number; // 本手开始时的累计积分（净盈亏）
  }>;
  holeCards: Record<string, Card[]>; // playerId -> 底牌（本手结束后归档）
  streets: StreetRecord[];
  botDecisions: BotDecisionRecord[];
  result: {
    communityCards: Card[];
    winners: Array<{ playerId: string; amount: number; handName?: string }>;
    pot: number;
    endedAt: number;
  };
}

// 跨手摘要：供 DeepSeek 提示词读取对手近期倾向
export interface HandSummary {
  handNumber: number;
  winners: Array<{ playerId: string; name: string; amount: number }>;
  pot: number;
  players: Array<{
    playerId: string;
    name: string;
    seatIndex: number;
    isBot?: boolean;
    roleKey?: string;
    folded: boolean;
    won: boolean;
    net: number;
    raised: number;
    allIn: boolean;
  }>;
}

interface GameHeader {
  type: 'game';
  roomId: string;
  roomName: string;
  initialChips: number;
  smallBlind: number;
  bigBlind: number;
  maxPlayers: number;
  botIntelligence: string;
  createdAt: number;
}

interface GameEnd {
  type: 'gameEnd';
  endedAt: number;
  totalHands: number;
}

const DATA_DIR = path.join(process.env.APP_DATA_DIR || process.cwd(), 'data', 'hands');

function gameFilePath(roomId: string): string {
  return path.join(DATA_DIR, `${roomId}.jsonl`);
}

function markdownFilePath(roomId: string): string {
  return path.join(DATA_DIR, `${roomId}.md`);
}

function ensureDir(): void {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  } catch {
    // 忽略目录创建失败
  }
}

export function createGameFile(meta: Omit<GameHeader, 'type'>): void {
  ensureDir();
  const header: GameHeader = { type: 'game', ...meta };
  try {
    fs.appendFileSync(gameFilePath(meta.roomId), JSON.stringify(header) + '\n', 'utf8');
  } catch (err) {
    console.warn('[handLog] 创建对局文件失败:', err instanceof Error ? err.message : err);
  }
  try {
    fs.writeFileSync(markdownFilePath(meta.roomId), renderGameMarkdownHeader(header), 'utf8');
  } catch (err) {
    console.warn('[handLog] 创建可读记录失败:', err instanceof Error ? err.message : err);
  }
}

export function appendHandRecord(roomId: string, hand: HandRecord, finalized = true): void {
  try {
    fs.appendFileSync(gameFilePath(roomId), JSON.stringify({ ...hand, finalized }) + '\n', 'utf8');
  } catch (err) {
    console.warn('[handLog] 写入手牌记录失败:', err instanceof Error ? err.message : err);
  }
  try {
    if (finalized) {
      fs.appendFileSync(markdownFilePath(roomId), renderHandMarkdown(hand), 'utf8');
    }
  } catch (err) {
    console.warn('[handLog] 写入可读记录失败:', err instanceof Error ? err.message : err);
  }
}

// 街级部分记录：每完成一条街写入一次，崩溃时也能恢复大部分数据
export function appendHandPartial(roomId: string, hand: HandRecord): void {
  // 手机内嵌服务器跳过逐条写入，避免每次操作都卡一下
  if (process.env.MOBILE_STATIC === '1') return;
  appendHandRecord(roomId, hand, false);
}

export function appendGameEnd(roomId: string, endedAt: number, totalHands: number): void {
  const end: GameEnd = { type: 'gameEnd', endedAt, totalHands };
  try {
    fs.appendFileSync(gameFilePath(roomId), JSON.stringify(end) + '\n', 'utf8');
  } catch (err) {
    console.warn('[handLog] 写入对局结束记录失败:', err instanceof Error ? err.message : err);
  }
  try {
    fs.appendFileSync(markdownFilePath(roomId), renderGameEndMarkdown(roomId, endedAt, totalHands), 'utf8');
  } catch (err) {
    console.warn('[handLog] 写入可读结束记录失败:', err instanceof Error ? err.message : err);
  }
}

// ===== 人类可读 Markdown 渲染 =====
const SUIT_SYMBOL: Record<string, string> = { spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣' };
const ACTION_LABEL: Record<string, string> = { blind: '盲注', fold: '弃牌', check: '过牌', call: '跟注', raise: '加注到', allin: '全下' };
const STREET_LABEL: Record<string, string> = { preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌' };

function cardStr(c: Card): string {
  return `${c.rank}${SUIT_SYMBOL[c.suit] || c.suit}`;
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

export function renderGameMarkdownHeader(meta: GameHeader): string {
  return [
    `# 对局记录：${meta.roomName}（${meta.roomId}）`,
    '',
    `> 创建时间：${fmtTime(meta.createdAt)} · 初始筹码 ${meta.initialChips} · 盲注 ${meta.smallBlind}/${meta.bigBlind} · 最大人数 ${meta.maxPlayers} · AI：${meta.botIntelligence}`,
    '',
    '---',
    '',
  ].join('\n');
}

export function renderHandMarkdown(h: HandRecord): string {
  const lines: string[] = [];
  lines.push(`## 第 ${h.handNumber} 手（${fmtTime(h.startedAt)}）`, '');
  lines.push(`**庄家**：座位 ${h.dealerSeat}`, '');

  // 玩家与底牌（按积分降序，积分相同按筹码降序）
  const rankedPlayers = [...h.players].sort(
    (a, b) => (b.score ?? -Infinity) - (a.score ?? -Infinity) || b.chips - a.chips,
  );
  lines.push('### 玩家与底牌', '', '| 排名 | 玩家 | 角色 | 底牌 | 筹码 | 积分 |', '|---|---|---|---|---|---|');
  rankedPlayers.forEach((p, i) => {
    const role = roleLabel(p.roleKey);
    const cards = (h.holeCards[p.playerId] || []).map(cardStr).join(' ') || '（未参与/无牌）';
    lines.push(`| ${i + 1} | ${p.name} | ${role} | ${cards} | ${p.chips} | ${p.score ?? '—'} |`);
  });
  lines.push('');

  // 行动时间线：按街分组表格
  lines.push('### 行动时间线', '');
  for (const st of h.streets) {
    const streetLabel = STREET_LABEL[st.street] || st.street;
    const board = st.communityCards.length > 0 ? st.communityCards.map(cardStr).join(' ') : '无';
    lines.push(`**${streetLabel}**（公共牌：${board}）`, '');
    lines.push('| 行动者 | 角色 | 手牌 | 动作 | 金额 | 本街累计下注 | 动作后底池 | 后手筹码 |');
    lines.push('|---|---|---|---|---|---|---|---|');
    for (const a of st.actions) {
      const role = roleLabel(h.players.find(p => p.playerId === a.playerId)?.roleKey);
      const cards = (h.holeCards[a.playerId] || []).map(cardStr).join(' ') || '—';
      const chipsBehind = chipsBehindForAction(h, a.playerId, h.streets.indexOf(st), a);
      lines.push(`| ${a.name} | ${role} | ${cards} | ${ACTION_LABEL[a.action] || a.action} | ${a.amount ?? ''} | ${a.streetBet} | ${a.potAfter} | ${chipsBehind ?? '—'} |`);
    }
    lines.push('');
  }

  // 机器人思考与发言（不含原始输入输出）
  if (h.botDecisions.length > 0) {
    lines.push('### 机器人思考与发言', '');
    for (const d of h.botDecisions) {
      const actionText = `${ACTION_LABEL[d.action.type] || d.action.type}${d.action.amount ? ' ' + d.action.amount : ''}`;
      const cards = (h.holeCards[d.playerId] || []).map(cardStr).join(' ') || '—';
      const streetIdx = h.streets.findIndex(s => s.street === d.street);
      const board = streetIdx >= 0 && h.streets[streetIdx].communityCards.length > 0
        ? h.streets[streetIdx].communityCards.map(cardStr).join(' ')
        : '无';
      const chipsBehind = decisionChipsBehind(h, d);
      lines.push(`#### ${d.name}（${roleLabel(d.roleKey)}）· 手牌 ${cards} · ${STREET_LABEL[d.street] || d.street} · ${actionText}`, '');
      lines.push(`- 当时公共牌：${board}`);
      if (chipsBehind !== null) lines.push(`- 后手筹码：${chipsBehind}（该动作后剩余）`);
      lines.push(`- 来源：${d.source === 'deepseek' ? 'DeepSeek ✓' : '规则 AI（DeepSeek 失败回退）'}`);
      if (d.analysis) lines.push(`- 思考（analysis）：${d.analysis.replace(/\n/g, ' ')}`);
      if (d.reason) lines.push(`- 理由（reason）：${d.reason}`);
      if (d.talk) lines.push(`- 发言（talk）：${d.talk}`);
      if (d.bluff !== undefined) lines.push(`- 诈唬标记（bluff）：${d.bluff}`);
      lines.push('');
    }
  }

  lines.push('### 摊牌结果', '');
  if (h.result.winners.length === 0) {
    lines.push('- 无赢家（对局中断）');
  } else {
    for (const w of h.result.winners) {
      const name = h.players.find(p => p.playerId === w.playerId)?.name || w.playerId;
      lines.push(`- **${name}** 赢得 ${w.amount}${w.handName ? `（${w.handName}）` : ''}`);
    }
  }
  lines.push(`- 底池：${h.result.pot} · 结束时间：${fmtTime(h.result.endedAt)}`, '', '---', '');
  return lines.join('\n');
}

// 计算某条动作后该玩家的后手筹码（手牌开始筹码 − 已投入总额）
function chipsBehindForAction(
  h: HandRecord,
  playerId: string,
  streetIdx: number,
  action: ActionRecord,
): number | null {
  const player = h.players.find(p => p.playerId === playerId);
  if (!player) return null;
  let committed = 0;
  for (let i = 0; i < streetIdx; i++) {
    const last = [...h.streets[i].actions].reverse().find(a => a.playerId === playerId);
    if (last) committed += last.streetBet;
  }
  return player.chips - committed - action.streetBet;
}

// 计算某条机器人决策时的后手筹码（按决策顺序对齐同街动作）
function decisionChipsBehind(h: HandRecord, d: BotDecisionRecord): number | null {
  const streetIdx = h.streets.findIndex(s => s.street === d.street);
  if (streetIdx < 0) return null;
  const st = h.streets[streetIdx];
  const dIndex = h.botDecisions.indexOf(d);
  const priorCount = h.botDecisions.filter((bd, i) => i < dIndex && bd.playerId === d.playerId && bd.street === d.street).length;
  const matched = st.actions.filter(a => a.playerId === d.playerId)[priorCount];
  if (!matched) return null;
  return chipsBehindForAction(h, d.playerId, streetIdx, matched);
}

function roleLabel(key?: string): string {
  if (!key) return '真人';
  return BOT_ROLES.find(r => r.key === key)?.label || key;
}

export function renderGameEndMarkdown(roomId: string, endedAt: number, totalHands: number): string {
  const summary = buildGameSummary(roomId);
  return [
    '## 对局结束',
    '',
    summary,
    `房间 ${roomId} 共 ${totalHands} 手 · ${fmtTime(endedAt)}`,
    '',
  ].join('\n');
}

// 从 JSONL 聚合各玩家信息，生成角色与积分排名总结表
function buildGameSummary(roomId: string): string {
  let rawHands: HandRecord[] = [];
  try {
    const lines = fs.readFileSync(gameFilePath(roomId), 'utf8').trim().split('\n').filter(Boolean);
    rawHands = lines.map(l => JSON.parse(l)).filter((o: any) => o.type === 'hand');
  } catch {
    return '';
  }
  // 同一手可能存在多条街级部分记录，只保留最后一条（完整记录在最后，追加顺序保证）
  const hands = [...new Map(rawHands.map(h => [h.handNumber, h])).values()];
  if (hands.length === 0) return '';

  const players: Record<string, { name: string; roleKey?: string; hands: number; wins: number; score: number; busts: number; chips: number }> = {};
  for (const h of hands) {
    for (const p of h.players) {
      if (!players[p.playerId]) {
        players[p.playerId] = { name: p.name, roleKey: p.roleKey, hands: 0, wins: 0, score: 0, busts: 0, chips: p.chips };
      }
    }
    for (const p of h.players) {
      let totalBet = 0;
      for (const st of h.streets) {
        const last = [...st.actions].reverse().find(a => a.playerId === p.playerId);
        if (last) totalBet += last.streetBet;
      }
      const won = (h.result.winners.find(w => w.playerId === p.playerId) || {}).amount || 0;
      const net = won - totalBet;
      const s = players[p.playerId];
      if (p.seatIndex >= 0) s.hands++; // 只统计在座玩家的参战手数
      if (won > 0) s.wins++;
      s.score += net;
      s.chips = p.chips + net; // 下一手快照会覆盖；最后一手即为终局筹码
      if (p.chips + net <= 0) s.busts++;
    }
  }

  const ranked = Object.values(players).sort((a, b) => b.score - a.score || b.chips - a.chips);
  const lines = [
    '### 角色与积分排名总结',
    '',
    '| 排名 | 玩家 | 角色 | 参战手数 | 胜手数 | 胜率 | 积分 | 破产 | 终局筹码 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  ranked.forEach((s, i) => {
    const winRate = s.hands > 0 ? ((s.wins / s.hands) * 100).toFixed(1) + '%' : '-';
    lines.push(`| ${i + 1} | ${s.name} | ${roleLabel(s.roleKey)} | ${s.hands} | ${s.wins} | ${winRate} | ${s.score} | ${s.busts} | ${s.chips} |`);
  });
  return lines.join('\n');
}
