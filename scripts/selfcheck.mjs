#!/usr/bin/env node
// 一键自测：自动打开手机尺寸页面、建房开局、截图并检查布局问题。
// 依赖：本机已运行 `npm run dev`（前端 5199 / 后端 3002）。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const BASE = 'http://127.0.0.1:5199';
const API = 'http://localhost:3002';
const OUT_DIR = resolve('selfcheck-shots');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PORT = 9370;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

let seq = 0;
async function cdp(ws, id, method, params = {}) {
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((resolvePromise, reject) => {
    const onMessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.id !== id) return;
      ws.removeEventListener('message', onMessage);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolvePromise(msg.result);
    };
    ws.addEventListener('message', onMessage);
  });
}

async function waitFor(fn, timeout = 20000, interval = 300) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {}
    await sleep(interval);
  }
  throw new Error('timeout');
}

async function evalJs(ws, expression) {
  const res = await cdp(ws, ++seq, 'Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails));
  return res.result?.value;
}

async function screenshot(ws, name) {
  const res = await cdp(ws, ++seq, 'Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(OUT_DIR, `${name}.png`), Buffer.from(res.data, 'base64'));
  console.log('shot:', name);
}

async function newTab() {
  const target = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }).then(r => r.json());
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolvePromise, reject) => {
    ws.addEventListener('open', resolvePromise, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  await cdp(ws, 1, 'Page.enable');
  await cdp(ws, 2, 'Runtime.enable');
  return ws;
}

async function setViewport(ws, w, h) {
  await cdp(ws, ++seq, 'Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
  await sleep(600);
}

const failures = [];
const ok = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${!pass && detail ? ` - ${detail}` : ''}`);
  if (!pass) failures.push(name);
};

const roomRes = await fetch(`${API}/api/rooms`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    hostName: '自测', roomName: '自测房间', initialChips: 1000,
    smallBlind: 10, bigBlind: 20, maxPlayers: 6, botIntelligence: 'rule', targetHands: 0,
  }),
});
const roomId = (await roomRes.json()).roomId;
console.log('room:', roomId);

if (!existsSync(OUT_DIR)) mkdirSync(OUT_DIR, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'codex-selfcheck-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

try {
  await waitFor(async () => (await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok);
  const ws = await newTab();

  // 首页截图
  await setViewport(ws, 390, 844);
  await cdp(ws, ++seq, 'Page.navigate', { url: `${BASE}/` });
  await sleep(2500);
  await screenshot(ws, 'home-portrait');

  await setViewport(ws, 844, 390);
  await screenshot(ws, 'home-landscape');

  // 建房开局
  await setViewport(ws, 390, 844);
  await evalJs(ws, `(() => {
    localStorage.setItem('texpoker_name', '自测');
    localStorage.setItem('texpoker_room_id', ${JSON.stringify(roomId)});
    localStorage.setItem('texpoker_player_id', 'selfcheck-' + Date.now());
    return true;
  })()`);
  await cdp(ws, ++seq, 'Page.navigate', { url: `${BASE}/room/${roomId}` });
  await sleep(2500);
  for (let i = 0; i < 4; i++) {
    await evalJs(ws, `(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.title === '添加机器人');
      if (b) b.click();
      return true;
    })()`);
    await sleep(250);
    await evalJs(ws, `(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('随机添加'));
      if (b) b.click();
      return true;
    })()`);
    await sleep(400);
  }
  await evalJs(ws, `(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('开始游戏'));
    if (b) b.click();
    return true;
  })()`);
  await sleep(4500);
  await screenshot(ws, 'game-portrait');

  // 几何检查
  const layout = await evalJs(ws, `(() => {
    const rects = [...document.querySelectorAll('div.player-seat')].map(s => {
      const r = s.parentElement.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    });
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 4 && oy > 4) overlaps++;
      }
    }
    const clipped = rects.filter(r => r.x < -2 || r.x + r.w > window.innerWidth + 2).length;
    const hasActions = [...document.querySelectorAll('button')].some(b => /弃牌|跟注|过牌/.test(b.textContent));
    return { seatCount: rects.length, overlaps, clipped, hasActions };
  })()`);
  ok('seated players >= 4', layout.seatCount >= 4, `got ${layout.seatCount}`);
  ok('no seat overlap', layout.overlaps === 0, `overlaps=${layout.overlaps}`);
  ok('no horizontal clipping', layout.clipped === 0, `clipped=${layout.clipped}`);
  ok('action bar present', layout.hasActions);

  ws.close();
} catch (e) {
  console.error('selfcheck error:', e.message);
  failures.push('runtime');
} finally {
  chrome.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

console.log(failures.length === 0 ? '\nALL PASS ✅' : `\nFAILED: ${failures.join(', ')} ❌`);
process.exit(failures.length === 0 ? 0 : 1);
