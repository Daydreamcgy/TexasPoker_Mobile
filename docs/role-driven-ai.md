# 角色驱动 AI 决策流程说明

> 分支：文档随 `main` 更新；对局记录与历史上下文实现在 `feature/deepseek-hand-history`
> 本文档说明机器人如何按照「角色配置」进行决策、发言，对局信息如何记录并喂给 DeepSeek，以及各参数在哪里生效。

## 1. 核心思想

每个机器人角色 = 一份**独立配置**（`shared/roles/<角色>.ts`），包含：

- 人设提示词（人格、具体操作、案例分析）——喂给 DeepSeek；
- 专属决策流程——告诉 DeepSeek「按什么步骤思考」；
- 思考深度（`simple` / `standard` / `deep`）——决定分析输出格式；
- 策略参数（加注/弃牌/诈唬概率、加注尺度）——驱动规则 AI；
- 发言配置（频率、话题、风格）——控制聊天行为。

```mermaid
flowchart LR
    R[角色配置<br/>shared/roles/xxx.ts] --> P[personality<br/>UI 简介]
    R --> PP[prompt<br/>人设·操作·案例]
    R --> DP[decisionProcess<br/>专属决策流程]
    R --> RS[reasoning<br/>思考深度]
    R --> RP[ruleParams<br/>策略参数]
    R --> SC[speech<br/>发言配置]
    PP --> SYS[DeepSeek System 提示词]
    DP --> SYS
    RS --> SYS
    RP --> RULE[规则 AI<br/>getBotAction]
    SC --> SOCK[发言概率 / 话题]
```

## 2. 整体决策流程

```mermaid
flowchart TD
    A[轮到机器人行动<br/>socket autoPlayBots · 延迟 900ms] --> B{房间 AI 等级}
    B -->|规则 AI| C[规则决策 getBotAction<br/>强度分档 × 角色概率参数]
    B -->|DeepSeek AI| D[组装提示词<br/>人设 + 决策流程 + 分析模板 + 牌局上下文]
    D --> E[调用 DeepSeek API<br/>max_tokens 4000 · 10s 超时]
    E -->|成功| F[解析校验 parseDecision<br/>金额 clamp / talk 截断]
    E -->|失败 / 空响应 / 超时| G[自动重试一次]
    G -->|仍失败| C
    F --> H{输出合法?}
    H -->|是| I[执行 handleAction]
    H -->|否| G
    C --> I
    I --> J[广播结果<br/>决策日志 / 发言气泡 / 聊天]
    J --> J2[记录本手行动与 DeepSeek 输入输出<br/>data/hands/<房间号>.jsonl]
    J2 --> K[推进下一位或进入摊牌]
```

## 3. 规则 AI 决策（getBotAction）

文件：`api/game/engine.ts`

流程：评估手牌强度（1~10）→ 按角色 `ruleParams` 查概率 → 掷随机数定动作。

| 强度档 | 动作逻辑 | 使用的参数 |
|---|---|---|
| 强牌 8+ | `roll < raiseChanceStrong` 则加注 | `raiseChanceStrong` |
| 中强 6-7 | `roll < raiseChanceMedium + bluffRate` 则加注 | `raiseChanceMedium`、`bluffRate` |
| 中等 4-5 | 面对下注时 `roll < foldChanceMedium` 则弃牌 | `foldChanceMedium` |
| 弱牌 1-3 | 面对下注时 `roll < foldChanceWeak` 则弃牌 | `foldChanceWeak` |

加注金额由 `raiseSize` 决定（基于 `minRaise + maxExtra × 系数`，封顶全下）：

| raiseSize | 系数 | 风格 |
|---|---|---|
| `small` | 0.4 | 小注试探 |
| `standard` | 0.7 | 标准尺度 |
| `pot` | 1.1 | 接近满池 |
| `large` | 1.6 | 超大注施压 |

## 4. DeepSeek 决策（botAI.ts）

### 4.1 提示词组装顺序

```
身份（我是「名字」，一名真人风格玩家）
├── 角色设定（prompt：人格 + 具体操作 + 案例分析）
├── 决策流程（decisionProcess：专属思考步骤）
├── 分析输出要求（按 reasoning 深度）
│     simple   → 一两句话，凭感觉
│     standard → 四行模板（评估/对手/赔率/计划）
│     deep     → 五行模板（多一行：回顾每街行动）
├── 决策准则（位置、赔率、尺度、对手、全下纪律）
└── 发言准则（风格 + 话题偏好 + 可虚报手牌）
```

### 4.2 输出格式

```json
{
  "analysis": "按模板输出的内部推理（仅日志）",
  "action": "fold|check|call|raise|allin",
  "amount": 0,
  "bluff": true,
  "talk": "牌桌发言或 null",
  "reason": "给旁观者的简短理由"
}
```

解析层（`parseDecision`）会做安全校验：加注金额 clamp 到 `[最小加注, 全下]`、跟注降级为过牌、`talk` 截断到 60 字、非法输出回退规则 AI。

### 4.3 牌局上下文（user prompt）

`buildPrompt` 组装发给模型的牌局快照 + 历史信息：

```
【牌局状态】第 N 手 · 阶段 · 盲注 · 人数；底池、当前最高下注
【位置】庄家 / 小盲 / 大盲 / 枪口 / 关煞（引擎计算）
【公共牌】牌面 + 结构描述（干燥/湿润、公对/同花面/顺子面）
【本手行动】逐街完整序列（翻前→翻牌→转牌→河牌，谁盲注/弃牌/过牌/跟注/加注到 X/全下）
【近期对局】最近 4 手结果（谁赢、赢多少、谁全下）
【对手近期倾向】最近 6 手统计（进池率、加注率、全下次数、胜手数）
【你的信息】手牌、筹码、本轮下注、底池赔率（引擎算好）、最小加注到、全下总下注、角色
【对手信息】每人筹码、本轮下注、状态（已行动/未行动/已弃牌/已全下）与角色
```

历史信息来自引擎的内存缓存（`currentHand.streets` + `handSummaries`），与落盘的 JSONL 记录同源。

### 4.4 兜底链

```
DeepSeek 调用失败/空响应/解析失败
  → 自动重试 1 次
  → 仍失败 → 规则 AI 兜底（日志标注 source: rule）
  → 规则 AI 也拒绝 → 弃牌
```

## 5. 发言与赛后发言（socket.ts）

- **行动发言**：DeepSeek 输出的 `talk` 按角色 `speech.talkChance` 概率放行，每房间 2 秒限频；以 `game:bot_talk` 气泡 + 聊天消息发出。
- **赛后发言**：摊牌后每个机器人按 `speech.postHandChance` 概率参与，**并发调用** DeepSeek（人设 + 本手结果 + 底牌），消息随机错峰 0.5~2.5 秒发出；API 不可用时使用预设台词兜底。

## 5.1 对局记录（data/hands/）

一局游戏（一个房间从创建到关闭）= 一份 JSONL 文件：`data/hands/<房间号>.jsonl`（已 gitignore）。

```
第 1 行  game    房间配置头（房间名、初始筹码、盲注、AI 等级、创建时间）
每手一行 hand   本手完整记录
末 行  gameEnd  房间关闭时间与总手数
```

每份 `hand` 记录包含：

- 玩家快照（座位、名字、是否机器人、角色、人设、手牌开始时筹码）与底牌（结束后归档）；
- 逐街行动序列：每个动作带金额、该玩家本街累计下注、动作后底池；
- 摊牌结果：赢家、赢额、牌型名、最终底池、结束时间；
- `botDecisions`：机器人每次决策的 system/user prompt、原始响应、解析结果（action/analysis/reason/talk/bluff）、来源（deepseek/rule）与所在街；**DeepSeek 失败回退时也保留失败尝试的输入输出**。

## 6. 角色参数速查

| 角色 | 思考深度 | 强牌加注率 | 中强加注率 | 中等弃牌率 | 行动发言率 | 赛后发言率 |
|---|---|---|---|---|---|---|
| 松凶型 | deep | 78% | 45%+25% | 20% | 80% | 75% |
| 紧手型 | standard | 55% | 15%+5% | 50% | 30% | 50% |
| 跟注站 | simple | 30% | 5% | 15% | 55% | 80% |
| 疯狂型 | simple | 85% | 70%+40% | 15% | 90% | 85% |
| 被动型 | simple | 35% | 8%+2% | 45% | 25% | 45% |
| 均衡型 | deep | 65% | 35%+12% | 35% | 45% | 60% |

## 7. 如何调教角色

修改对应文件即可，无需改引擎逻辑：

- `shared/roles/<角色>.ts`
  - `prompt`：改人设文案与案例分析；
  - `decisionProcess`：改思考步骤；
  - `ruleParams`：改规则 AI 概率与尺度；
  - `speech`：改发言频率/话题/风格。

## 8. 文件地图

| 文件 | 职责 |
|---|---|
| `shared/roles/types.ts` | 角色类型 + 默认参数 |
| `shared/roles/<角色>.ts` | 每个角色的完整配置 |
| `shared/roles/index.ts` | 汇总导出 `BOT_ROLES` |
| `api/game/engine.ts` | 规则 AI 决策（`getBotAction`）、牌局辅助函数 |
| `api/game/botAI.ts` | DeepSeek 提示词组装、调用、解析、赛后发言 |
| `api/game/handLog.ts` | 对局记录器（JSONL 落盘、跨手摘要类型） |
| `api/game/socket.ts` | 机器人调度、发言广播与限频 |
| `src/pages/Room.tsx` | 添加机器人 UI（角色选择） |
| `data/hands/` | 一局游戏一份对局记录（运行时生成，不提交） |
