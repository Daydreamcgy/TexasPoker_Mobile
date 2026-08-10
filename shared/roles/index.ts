// 角色配置入口：BOT_ROLES + 类型 + 默认参数
import type { BotRole } from './types';
import { aggressive } from './aggressive';
import { tight } from './tight';
import { callingStation } from './calling-station';
import { maniac } from './maniac';
import { passive } from './passive';
import { balanced } from './balanced';

export const BOT_ROLES: BotRole[] = [aggressive, tight, callingStation, maniac, passive, balanced];

export type { BotRole, BotRuleParams, BotSpeechConfig, ReasoningDepth } from './types';
export { DEFAULT_RULE_PARAMS } from './types';
