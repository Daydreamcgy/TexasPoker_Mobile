// 机器人角色配置类型：每个角色拥有独立的策略参数、思考深度与发言偏好

export type ReasoningDepth = 'simple' | 'standard' | 'deep';

export interface BotRuleParams {
  raiseChanceStrong: number;  // 强牌（8+）加注概率
  raiseChanceMedium: number;  // 中强（6-7）加注概率
  foldChanceMedium: number;   // 中等（4-5）面对下注的弃牌概率
  foldChanceWeak: number;     // 弱牌（1-3）面对下注的弃牌概率
  bluffRate: number;          // 中等牌力诈唬加注的额外概率
  raiseSize: 'small' | 'standard' | 'pot' | 'large'; // 加注尺度偏好
}

export interface BotSpeechConfig {
  talkChance: number;      // 行动时开口发言的概率（0~1）
  postHandChance: number;  // 摊牌后赛后发言的概率（0~1）
  topics: string[];        // 话题偏好
  style: string;           // 发言风格一句话
}

export interface BotRole {
  key: string;
  label: string;
  personality: string; // 简短介绍（UI 显示用）
  prompt: string; // 详细人设：人格设定 + 具体操作 + 案例分析（底层提示词用）
  decisionProcess: string; // 专属决策流程（注入 DeepSeek 提示词的思考步骤）
  reasoning: ReasoningDepth; // 思考深度：简单看牌 / 标准分析 / 深度复盘
  ruleParams: BotRuleParams; // 规则 AI 独立策略参数
  speech: BotSpeechConfig;   // 独立发言频率与话题偏好
}

export const DEFAULT_RULE_PARAMS: BotRuleParams = {
  raiseChanceStrong: 0.6,
  raiseChanceMedium: 0.35,
  foldChanceMedium: 0.35,
  foldChanceWeak: 0.7,
  bluffRate: 0.1,
  raiseSize: 'standard',
};
