import { Router } from 'express';
import fs from 'fs';
import dotenv from 'dotenv';

const router: Router = Router();

const CACHE_TTL_MS = 30_000;

interface DeepSeekCheckResult {
  available: boolean;
  status: 'ok' | 'auth_failed' | 'bad_request' | 'unreachable';
  latencyMs?: number;
  httpStatus?: number;
}

type EnvLike = Record<string, string | undefined>;

// 每次实时读取 .env，避免修改后必须重启后端（生产环境无 .env 时回退 process.env）
function readEnv(): EnvLike {
  try {
    const parsed = dotenv.parse(fs.readFileSync('.env', 'utf8'));
    return { ...process.env, ...parsed };
  } catch {
    return process.env as EnvLike;
  }
}

function envFingerprint(env: EnvLike): string {
  return `${env.DEEPSEEK_API_KEY || ''}|${env.DEEPSEEK_MODEL || ''}|${env.DEEPSEEK_BASE_URL || ''}`;
}

let cached: (DeepSeekCheckResult & { envKey: string }) | null = null;
let cachedAt = 0;

// 真实调用一次 DeepSeek（最小请求），验证 key / 模型 / 地址是否可用
async function testDeepSeekConnection(): Promise<DeepSeekCheckResult> {
  const env = readEnv();
  const apiKey = env.DEEPSEEK_API_KEY;
  const model = env.DEEPSEEK_MODEL || 'deepseek-v4-flash';
  const baseUrl = env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com';
  const start = Date.now();
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 1,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const latencyMs = Date.now() - start;
    if (res.ok) return { available: true, status: 'ok', latencyMs };
    if (res.status === 401 || res.status === 403) {
      return { available: false, status: 'auth_failed', latencyMs, httpStatus: res.status };
    }
    return { available: false, status: 'bad_request', latencyMs, httpStatus: res.status };
  } catch {
    return { available: false, status: 'unreachable', latencyMs: Date.now() - start };
  }
}

// DeepSeek 环境/连接检查：进入首页时由前端自动调用，只返回状态，不返回任何密钥
router.get('/status', async (_req, res) => {
  const env = readEnv();
  const missing: string[] = [];
  if (!env.DEEPSEEK_API_KEY) missing.push('DEEPSEEK_API_KEY');
  if (!env.DEEPSEEK_MODEL) missing.push('DEEPSEEK_MODEL');
  if (!env.DEEPSEEK_BASE_URL) missing.push('DEEPSEEK_BASE_URL');

  if (missing.includes('DEEPSEEK_API_KEY')) {
    res.json({ success: true, available: false, missing, status: 'no_env', checkedAt: Date.now() });
    return;
  }

  const envKey = envFingerprint(env);
  if (cached && cached.envKey === envKey && Date.now() - cachedAt < CACHE_TTL_MS) {
    res.json({
      success: true,
      available: cached.available,
      missing,
      status: cached.status,
      latencyMs: cached.latencyMs,
      httpStatus: cached.httpStatus,
      checkedAt: cachedAt,
    });
    return;
  }

  const result = await testDeepSeekConnection();
  cached = { ...result, envKey };
  cachedAt = Date.now();
  res.json({ success: true, available: result.available, missing, ...result, checkedAt: cachedAt });
});

export default router;
