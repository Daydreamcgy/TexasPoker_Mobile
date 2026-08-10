import type { PlayerAction } from '../../shared/types';
import { BOT_ROLES } from '../../shared/roles';
import {
  getBotAction,
  getRoom,
  getPositionLabel,
  getStreetActionHistory,
  describeBoardTexture,
  potOddsLine,
} from './engine.js';

const SUIT_SYMBOL: Record<string, string> = {
  spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣',
};

const PHASE_LABEL: Record<string, string> = {
  preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌', showdown: '摊牌',
};

export interface BotDecision {
  action: PlayerAction;
  reason?: string; // 思考理由（气泡展示）
  talk?: string | null; // 牌桌发言（可虚报手牌进行心理战）
  bluff?: boolean; // 是否在诈唬（供后续发言模型使用）
  analysis?: string; // 内部推理（仅日志，不下发）
  source?: 'deepseek' | 'rule'; // 决策来源，便于日志判断是否走 LLM
  debug?: { systemPrompt: string; userPrompt: string; rawOutput: string }; // DeepSeek 输入输出（写入对局记录）
}

function logSeparator(title: string): void {
  console.log('');
  console.log('='.repeat(64));
  console.log(title);
  console.log('='.repeat(64));
}

/**
 * 机器人决策入口（混合策略）：
 * - useDeepSeek=false → 纯规则 AI
 * - useDeepSeek=true  → 优先 DeepSeek，失败/超时回退规则
 */
export async function decideBotAction(
  roomId: string,
  playerId: string,
  useDeepSeek: boolean,
): Promise<BotDecision> {
  const room = getRoom(roomId);
  if (!room) return { action: { type: 'fold' } };
  const player = room.players.find(p => p.playerId === playerId);
  if (!player) return { action: { type: 'fold' } };

  if (!useDeepSeek) {
    const action = getBotAction(roomId, playerId);
    return { action, reason: ruleReason(action, room, player), talk: null, bluff: false, source: 'rule' };
  }

  // 偶发失败（响应为空/解析失败）时重试一次，降低保底触发率
  let llmAttempt = await callDeepSeek(room, player);
  if (!llmAttempt.decision) {
    console.log(`[botAI] ${player.name} 首次 DeepSeek 尝试失败，重试一次`);
    llmAttempt = await callDeepSeek(room, player);
  }
  if (llmAttempt.decision) {
    console.log(`[botAI] ${player.name} DeepSeek 决策成功 ✓（来源：deepseek）`);
    return { ...llmAttempt.decision, source: 'deepseek', debug: llmAttempt.debug };
  }

  // 超时/失败/非法输出 → 回退规则
  console.log(`[botAI] ${player.name} DeepSeek 决策失败 ✗，回退规则 AI（来源：rule）`);
  const action = getBotAction(roomId, playerId);
  const fallbackReason = ruleReason(action, room, player);
  return {
    action,
    reason: `规则兜底：${fallbackReason || ''}`,
    talk: null,
    bluff: false,
    source: 'rule',
    // 保留失败那次 DeepSeek 的输入输出，便于分析
    debug: llmAttempt.debug,
  };
}

// 根据规则决策结果生成一句中文理由
const RULE_REASON: Record<string, (room: ReturnType<typeof getRoom>, player: NonNullable<ReturnType<typeof getRoom>>['players'][number]) => string> = {
  fold: (room, player) => {
    const callAmount = room!.state.currentBet - player.currentBet;
    return `手牌太弱，跟注 ${Math.max(0, callAmount)} 不划算，弃牌`;
  },
  check: () => '免费过牌，先看下一张牌',
  call: (room, player) => {
    const callAmount = room!.state.currentBet - player.currentBet;
    return `跟注 ${callAmount} 看看牌面发展`;
  },
  raise: (room, player) => {
    const raiseTo = room!.state.currentBet + room!.lastRaiseSize;
    return `手牌不错，加注到 ${raiseTo} 施压`;
  },
};

function ruleReason(
  action: PlayerAction,
  room: ReturnType<typeof getRoom>,
  player: NonNullable<ReturnType<typeof getRoom>>['players'][number],
): string {
  return RULE_REASON[action.type]?.(room, player) || '';
}

let warnedNoKey = false;

// 调用 DeepSeek API
async function callDeepSeek(
  room: NonNullable<ReturnType<typeof getRoom>>,
  player: NonNullable<ReturnType<typeof getRoom>>['players'][number],
): Promise<{ decision: BotDecision | null; debug?: BotDecision['debug'] }> {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    if (!warnedNoKey) {
      console.warn('[botAI] DEEPSEEK_API_KEY 未配置，DeepSeek 模式回退规则 AI');
      warnedNoKey = true;
    }
    return { decision: null };
  }
  const model = process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
  const baseUrl = process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';

  // 按角色思考深度生成不同的分析模板
  const roleConfig = BOT_ROLES.find(r => r.key === player.roleKey);
  const depth = roleConfig?.reasoning || 'standard';
  const thinkingLines: string[] = [];
  // 角色专属决策流程（每个角色的思考步骤，未配置时回退通用模板）
  const decisionProcess = roleConfig?.decisionProcess?.trim();
  if (decisionProcess) {
    thinkingLines.push('【决策流程】严格按照下面的流程思考和决策：');
    thinkingLines.push(...decisionProcess.split('\n'));
    thinkingLines.push('');
  }
  if (depth === 'simple') {
    thinkingLines.push('【分析输出要求】你打牌凭感觉，analysis 用一两句话即可，不用算复杂赔率：');
    thinkingLines.push('评估：我这手牌现在行不行，想不想继续玩');
    thinkingLines.push('决定：选动作（过牌/跟注/加注/弃牌/全下）');
  } else if (depth === 'deep') {
    thinkingLines.push('【分析输出要求】analysis 必须严格按下面五行模板输出，先推理再决定：');
    thinkingLines.push('评估：我的牌在这个牌面/位置算什么级别，有没有提升空间（outs/补牌）');
    thinkingLines.push('对手：他的风格、位置、下注尺度代表什么范围，我的牌在这个范围里排第几');
    thinkingLines.push('赔率：跟注需要多少胜率；隐含赔率与弃牌率如何');
    thinkingLines.push('历史：回顾每一街的行动，哪些信息缩小了对手范围');
    thinkingLines.push('计划：这手牌归类（价值/诈唬/摊牌价值/保护），选择动作与底池比例尺度');
  } else {
    thinkingLines.push('【分析输出要求】analysis 必须严格按下面四行模板输出，先推理再决定：');
    thinkingLines.push('评估：我的牌在这个牌面/位置算什么级别，有没有提升空间（outs/补牌）');
    thinkingLines.push('对手：他的风格、位置、下注尺度代表什么范围，我的牌在这个范围里排第几');
    thinkingLines.push('赔率：跟注需要多少胜率，我的牌够不够；加注/诈唬能让他弃掉什么');
    thinkingLines.push('计划：这手牌归类（价值/诈唬/摊牌价值/保护），选择动作与底池比例尺度');
  }

  const speechCfg = roleConfig?.speech;
  const systemContent = [
    `你是「${player.name}」，一名德州扑克桌上的真人风格玩家。`,
    '【角色设定】',
    player.personaPrompt?.trim() || player.personality?.trim() || '普通玩家，按牌理打牌。',
    '',
    ...thinkingLines,
    '',
    '【决策准则】',
    '1. 翻前：严格按位置选择起手牌；盲注位可防守但别过度跟注。',
    '2. 翻后：先看牌面结构（干燥/湿润、同花/顺子/公对面），再判断相对牌力。',
    '3. 算账：底池赔率、隐含赔率、弃牌率；不划算就弃牌，划算就跟或加。',
    '4. 加注尺度：默认 1/2~1 个底池，湿润牌面加大，避免无意义 mini-raise。',
    '5. 对手：紧手加注很强、松凶范围宽、跟注站别诈唬多打价值；诈唬选对手示弱、牌面有利、范围弱的时机。',
    '6. 全下是重武器：只用于强牌或精心设计的诈唬。',
    '7. 筹码深度：后手筹码越深（相对底池 SPR 越高），越可以打大尺度、留操作空间；后手越短，越倾向直接全下或简化决策。',
    '',
    '【发言准则】',
    '1. 像真人牌友：自然、口语化、有性格、有江湖气，可以调侃对手。',
    '2. 你清楚自己的真实手牌，但发言可以真、可以假，全看策略：诈唬时虚报强牌给压力；拿坚果时示弱、报烂牌勾引跟注；价值下注时假装犹豫。',
    '3. 假话要有演技、说得像真的；不要每把都虚报，可信度是资产。',
    '4. 加注、全下、大跟注、河牌等关键节点才说话；普通过牌跟注输出 null。',
    '5. 每句 10~40 个汉字，不套模板。',
    ...(speechCfg ? [`你的发言风格：${speechCfg.style}；话题偏好：${speechCfg.topics.join('、')}。`] : []),
    '',
    '只输出 JSON：{"analysis":"按四行模板输出的内部推理","action":"fold|check|call|raise|allin","amount":数字,"bluff":true或false,"talk":"发言或null","reason":"给旁观者的简短理由"}',
  ].join('\n');
  const prompt = buildPrompt(room, player);
  const debug: BotDecision['debug'] = { systemPrompt: systemContent, userPrompt: prompt, rawOutput: '' };
  logSeparator(`[botAI] ${player.name} DeepSeek 请求开始`);
  console.log(`[botAI] ${player.name} ── DeepSeek 输入（system）──`);
  console.log(systemContent);
  console.log(`[botAI] ${player.name} ── DeepSeek 输入（user）──`);
  console.log(prompt);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        max_tokens: 4000,
        messages: [
          {
            role: 'system',
            content: systemContent,
          },
          { role: 'user', content: prompt },
        ],
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.log(`[botAI] ${player.name} DeepSeek 请求失败 ✗（HTTP ${res.status}）`);
      return { decision: null, debug };
    }
    const data = await res.json();
    const message = data?.choices?.[0]?.message;
    // 兼容 deepseek-reasoner：答案可能在 reasoning_content，纯 content 可能为空
    const text: string = message?.content || message?.reasoning_content || '';
    console.log(`[botAI] ${player.name} ── DeepSeek 原始响应 ──`);
    console.log(JSON.stringify(data).slice(0, 2000));
    console.log(`[botAI] ${player.name} ── DeepSeek 输出（原始）──`);
    console.log(text);
    if (!text) {
      console.log(`[botAI] ${player.name} DeepSeek 响应内容为空 ✗（可能推理消耗完 token）`);
      return { decision: null, debug };
    }
    console.log(`[botAI] ${player.name} DeepSeek 请求成功 ✓（HTTP 200）`);
    const parsed = parseDecision(text, room, player, message?.reasoning_content || '');
    if (!parsed) return { decision: null, debug: { ...debug, rawOutput: text } };
    return { decision: parsed, debug: { ...debug, rawOutput: text } };
  } catch (err) {
    console.log(`[botAI] ${player.name} DeepSeek 请求异常 ✗：${err instanceof Error ? err.message : String(err)}`);
    return { decision: null, debug };
  } finally {
    clearTimeout(timer);
  }
}

// 本手逐街行动历史（来自对局记录器）
function buildStreetHistory(room: ReturnType<typeof getRoom>): string {
  const current = room?.currentHand;
  if (!current || current.streets.length === 0) return getStreetActionHistory(room!.state);
  const label: Record<string, string> = { preflop: '翻前', flop: '翻牌', turn: '转牌', river: '河牌' };
  const actLabel: Record<string, string> = { blind: '盲注', fold: '弃牌', check: '过牌', call: '跟注', raise: '加注', allin: '全下' };
  return current.streets
    .map(st => {
      if (st.actions.length === 0) return `${label[st.street] || st.street}：无行动`;
      const acts = st.actions.map(a => {
        const amount = a.action === 'raise' ? `到 ${a.amount}` : (a.action === 'call' || a.action === 'blind') && a.amount ? ` ${a.amount}` : a.action === 'allin' ? `（总 ${a.amount}）` : '';
        return `${a.name} ${actLabel[a.action] || a.action}${amount}`;
      }).join(' → ');
      return `${label[st.street] || st.street}：${acts}`;
    })
    .join('\n');
}

// 最近几手对局摘要
function buildRecentHands(room: ReturnType<typeof getRoom>): string {
  const recent = room?.handSummaries.slice(-4) || [];
  if (recent.length === 0) return '（本局第一手，暂无历史）';
  return recent
    .map(h => {
      const winnerText = h.winners.length > 0
        ? `${h.winners.map(w => w.name).join('、')} 赢得 ${h.winners.reduce((s, w) => s + w.amount, 0)}`
        : '无人赢池';
      const allIns = h.players.filter(p => p.allIn).map(p => `${p.name} 全下`).join('、');
      return `第 ${h.handNumber} 手：${winnerText}${allIns ? `（${allIns}）` : ''}`;
    })
    .join('\n');
}

// 对手近期倾向统计（近 6 手）
function buildOpponentTendencies(room: ReturnType<typeof getRoom>, player: NonNullable<ReturnType<typeof getRoom>>['players'][number]): string {
  const recent = room?.handSummaries.slice(-6) || [];
  if (recent.length === 0) return '';
  const opponents = room!.players.filter(p => p.isSitting && p.playerId !== player.playerId);
  const lines: string[] = [];
  for (const op of opponents) {
    const hands = recent.map(h => h.players.find(pp => pp.playerId === op.playerId)).filter((p): p is NonNullable<typeof p> => !!p);
    if (hands.length === 0) continue;
    const played = hands.length;
    const vpip = hands.filter(hp => !hp.folded).length;
    const raised = hands.filter(hp => hp.raised > 0).length;
    const won = hands.filter(hp => hp.won).length;
    const allIns = hands.filter(hp => hp.allIn).length;
    lines.push(
      `- ${op.name}：近 ${played} 手，进池 ${Math.round((vpip / played) * 100)}%（${vpip}/${played}），加注 ${Math.round((raised / played) * 100)}%（${raised}/${played}），全下 ${allIns} 次，胜 ${won} 手`,
    );
  }
  return lines.join('\n');
}

// 构建牌局上下文 Prompt
function buildPrompt(
  room: NonNullable<ReturnType<typeof getRoom>>,
  player: NonNullable<ReturnType<typeof getRoom>>['players'][number],
): string {
  const state = room.state;
  const callAmount = state.currentBet - player.currentBet;
  const minRaise = state.currentBet + room.lastRaiseSize;
  const maxBet = player.currentBet + player.chips; // 全下时加注后的总下注
  const seatedCount = state.players.filter(p => p.isSitting).length;

  const community = state.phase === 'preflop'
    ? '（未发）'
    : state.communityCards.map(c => `${c.rank}${SUIT_SYMBOL[c.suit] || c.suit}`).join(' ');

  const opponents = room.players
    .filter(p => p.isSitting && p.playerId !== player.playerId)
    .map(p => {
      const persona = p.isBot && p.personality ? `，角色：${p.personality}` : '';
      const status = p.isFolded ? '已弃牌' : p.isAllIn ? '已全下' : p.hasActed ? '已行动' : '未行动';
      return `- ${p.name}${p.isBot ? '（机器人）' : '（真人）'}${persona}：后手筹码 ${p.chips}，本街已投入 ${p.currentBet}，本手总投入 ${p.totalBetThisHand}，状态：${status}`;
    })
    .join('\n') || '（无其他玩家）';

  const streetHistory = buildStreetHistory(room);
  const recentHands = buildRecentHands(room);
  const tendencies = buildOpponentTendencies(room, player);
  // 口径说明：后手筹码 = 引擎实时剩余筹码（player.chips），与对局记录 md 显示口径一致
  const spr = state.pot > 0 ? Math.round(player.chips / state.pot) : 0;

  return [
    '【牌局状态】',
    `第 ${state.handNumber} 手 · ${PHASE_LABEL[state.phase] || state.phase} · 盲注 ${state.smallBlind}/${state.bigBlind} · ${seatedCount} 人桌`,
    `底池：${state.pot} · 当前最高下注：${state.currentBet}`,
    `【位置】${getPositionLabel(state, player) || '未知'}`,
    `【公共牌】${community} · ${describeBoardTexture(state.communityCards)}`,
    '【本手行动】',
    streetHistory,
    '【近期对局】',
    recentHands,
    ...(tendencies ? ['【对手近期倾向】', tendencies] : []),
    '',
    '【你的信息】',
    `手牌：${player.holeCardsInternal.map(c => `${c.rank}${SUIT_SYMBOL[c.suit] || c.suit}`).join(' ')}`,
    `后手筹码：${player.chips}（还可下注的剩余） · 本街已投入：${player.currentBet} · 本手总投入：${player.totalBetThisHand}`,
    `底池：${state.pot} · SPR（后手÷底池）：${spr > 0 ? `约 ${spr}` : '—'}`,
    `${potOddsLine(state, player)} · 最小加注到：${minRaise} · 全下总下注：${maxBet}`,
    `角色设定：${player.personality || '无'}`,
    '',
    '【对手信息】',
    opponents,
    '',
    '请按系统要求只输出 JSON。',
  ].join('\n');
}

// 解析并校验 LLM 输出（防注入非法操作）
function parseDecision(
  text: string,
  room: NonNullable<ReturnType<typeof getRoom>>,
  player: NonNullable<ReturnType<typeof getRoom>>['players'][number],
  rawReasoning = '',
): BotDecision | null {
  let obj: any = null;
  try {
    obj = JSON.parse(text);
  } catch {
    const m = text.match(/\{[\s\S]*\}/);
    if (m) {
      try { obj = JSON.parse(m[0]); } catch { return null; }
    }
  }
  if (!obj || typeof obj !== 'object') return null;

  const action = String(obj.action || '').toLowerCase();
  const amount = Math.floor(Number(obj.amount)) || 0;
  const reason = String(obj.reason || '').trim().slice(0, 40);
  // LLM 没输出 analysis 时，用原始思考过程兜底，保证日志里能看到推理
  const analysis = String(obj.analysis || '').trim().slice(0, 400)
    || (rawReasoning ? rawReasoning.trim().slice(0, 300) : '');
  const bluff = !!obj.bluff;
  const rawTalk = obj.talk;
  const talk = typeof rawTalk === 'string' && rawTalk.trim() ? rawTalk.trim().slice(0, 60) : null;
  const callAmount = room.state.currentBet - player.currentBet;

  switch (action) {
    case 'fold':
      return { action: callAmount > 0 ? { type: 'fold' } : { type: 'check' }, reason: reason || '手牌太弱，弃牌', talk, bluff, analysis };
    case 'call':
      return { action: callAmount > 0 ? { type: 'call' } : { type: 'check' }, reason: reason || '跟注看看', talk, bluff, analysis };
    case 'check':
      return { action: callAmount > 0 ? { type: 'call' } : { type: 'check' }, reason: reason || '过牌', talk, bluff, analysis };
    case 'allin':
      return { action: { type: 'allin' }, reason: reason || '全下梭哈', talk, bluff, analysis };
    case 'raise': {
      const maxBet = player.currentBet + player.chips;
      const minRaise = room.state.currentBet + room.lastRaiseSize;
      // 至少加注到最小加注额，超过则全下
      let raiseTo = Math.max(amount, minRaise);
      if (raiseTo > maxBet) raiseTo = maxBet;
      if (raiseTo <= room.state.currentBet) {
        return { action: callAmount > 0 ? { type: 'call' } : { type: 'check' }, reason: reason || '跟注', talk, bluff, analysis };
      }
      return { action: { type: 'raise', amount: raiseTo }, reason: reason || `加注到 ${raiseTo}`, talk, bluff, analysis };
    }
    default:
      return null;
  }
}

// ===== 赛后发言（摊牌后随机触发，符合人设）=====
type PostHandOutcome = 'win' | 'lose' | 'fold';
type RoomPlayer = NonNullable<ReturnType<typeof getRoom>>['players'][number];

const POST_HAND_LINES: Record<string, Partial<Record<PostHandOutcome, string[]>>> = {
  aggressive: {
    win: ['这把牌面天胡，挡都挡不住。', '运气来了，你们趁早认清现实。'],
    lose: ['这把我认了，下一把连本带利拿回来。', '让你一手，别得意太早。'],
    fold: ['这牌我弃得值，你们打。', '不跟你们玩了，这把算我让的。'],
  },
  tight: {
    win: ['牌不硬不进池，这就是纪律。', '该赢的跑不掉。'],
    lose: ['输给运气不丢人，我打得没错。', '翻牌前想清楚再说话。'],
    fold: ['纪律比输赢重要。', '这手不值得，弃了。'],
  },
  'calling-station': {
    win: ['看牌看到最后，运气它站我这边。', '老头我运气来了挡不住。'],
    lose: ['哎，牌运不好，下把继续看。', '输赢无所谓，开心最重要。'],
    fold: ['这把我不看了，你们打。', '先歇会，看你们表演。'],
  },
  maniac: {
    win: ['梭哈才是男人的浪漫！', '这把爽了，谁不服接着来！'],
    lose: ['哼，运气守恒，下一把加倍拿回来！', '输光也不皱眉头，这才叫打牌！'],
    fold: ['这把先让让，我怕把你们吓跑。', '不梭不舒服，但这把先放你们一马。'],
  },
  passive: {
    win: ['运气好运气好，小赢一把。', '没想到还能赢，谢谢大家。'],
    lose: ['输了一点，下次还是少玩点。', '这牌跟得有点冲动了。'],
    fold: ['我弃了，你们继续。', '风险太大，我还是先撤。'],
  },
  balanced: {
    win: ['概率站在我这边而已。', '打得对，赢得稳。'],
    lose: ['波动而已，长期看我没问题。', '这把输给牌运，不输给决策。'],
    fold: ['弃牌也是赢。', '这手负期望，走人。'],
  },
};

function fallbackPostHandTalk(player: RoomPlayer, outcome: PostHandOutcome): string | null {
  const lines = POST_HAND_LINES[player.roleKey || '']?.[outcome];
  if (!lines || lines.length === 0) return null;
  return lines[Math.floor(Math.random() * lines.length)];
}

// 生成一句符合人设的赛后发言（无 API Key 或失败时用预设台词兜底）
export async function generatePostHandTalk(roomId: string, botId: string): Promise<string | null> {
  const room = getRoom(roomId);
  if (!room) return null;
  const player = room.players.find(p => p.playerId === botId);
  if (!player || !player.isBot) return null;

  const state = room.state;
  const winners = state.winners || [];
  const won = winners.some(w => w.playerId === botId);
  const folded = player.isFolded;
  const outcome: PostHandOutcome = won ? 'win' : folded ? 'fold' : 'lose';
  const winnerNames = winners.map(w => room.players.find(p => p.playerId === w.playerId)?.name || '玩家').join('、') || '无人';
  const winAmount = winners.reduce((s, w) => s + (w.amount || 0), 0);
  const hole = player.holeCardsInternal.map(c => `${c.rank}${c.suit}`).join(' ');
  const community = state.communityCards.map(c => `${c.rank}${c.suit}`).join(' ');

  const speechCfg = BOT_ROLES.find(r => r.key === player.roleKey)?.speech;
  const styleLine = speechCfg
    ? `\n你的说话风格：${speechCfg.style}。话题偏好：${speechCfg.topics.join('、')}。`
    : '';

  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) return fallbackPostHandTalk(player, outcome);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com'}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: process.env.DEEPSEEK_MODEL || 'deepseek-v4-flash',
        temperature: 0.95,
        max_tokens: 100,
        messages: [
          {
            role: 'system',
            content: `你是「${player.name}」，一名德州扑克玩家。\n人设：${player.personality || '普通玩家'}。${styleLine}\n牌局结束后你会自然地赛后发言，符合你的性格和嘴风，口语化、有牌桌味道。`,
          },
          {
            role: 'user',
            content: `牌局刚结束：赢家是 ${winnerNames}，赢得 ${winAmount}。\n你的底牌：${hole}，公共牌：${community || '（无）'}。\n结果：${won ? '你赢了' : folded ? '你弃牌了' : '你输了'}。\n请说一句赛后发言，10~40 字，只说这句话本身，不要输出 JSON 或任何解释。`,
          },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return fallbackPostHandTalk(player, outcome);
    const data = await res.json();
    const text: string = data?.choices?.[0]?.message?.content || '';
    const cleaned = text.replace(/^["'“”\s]+|["'“”\s]+$/g, '').trim().slice(0, 60);
    return cleaned || fallbackPostHandTalk(player, outcome);
  } catch {
    return fallbackPostHandTalk(player, outcome);
  }
}
