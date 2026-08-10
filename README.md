# TexPoker 手机版

面向手机浏览器的德州扑克（Texas Hold'em），朋友之间直接开网页就能玩。

> 本项目是独立的新项目，复用了原桌面版 TexPoker 的完整后端与游戏逻辑，前端按手机优先重新设计。支持竖屏/横屏、PWA「添加到主屏幕」、局域网联机。

## 功能

- 2~8 人实时对局（Socket.IO 同步），含盲注、跟注、加注、全下、摊牌
- 手机竖屏：对手顶部一排、自己固定在底部；横屏：环形牌桌
- 底部大按钮操作栏，加注用底部弹层滑块
- 聊天、排行榜抽屉，观众/上帝视角
- 规则 AI 机器人；可选 DeepSeek AI（需配置 API Key）
- PWA：可添加到手机主屏幕，全屏启动

## 快速开始

环境要求：Node.js ≥ 18，npm ≥ 9

```bash
npm install
npm run dev
```

启动后：

- 前端：http://localhost:5199
- 后端：http://localhost:3002

局域网联机：查看电脑局域网 IP（如 `192.168.1.100`），同网段手机浏览器打开 `http://192.168.1.100:5199` 即可。

> 前端端口默认 5199、后端端口默认 3002，与桌面版（5173/3001）错开，两套项目可同时运行。端口可在 `vite.config.ts` 与 `api/server.ts` 中修改。

## 配置 DeepSeek AI（可选）

复制 `.env.example` 为 `.env` 并填写：

```env
DEEPSEEK_API_KEY=你的Key
DEEPSEEK_MODEL=deepseek-v4-flash
DEEPSEEK_BASE_URL=https://api.deepseek.com
```

不配置也能正常玩（机器人走内置规则 AI）。

## 部署到线上

项目内置 `vercel.json`，可部署到 Vercel 免费版：

```bash
npm run build
```

在 Vercel 中导入仓库，构建命令 `npm run build`，输出目录 `dist`，并把 `DEEPSEEK_API_KEY` 等环境变量填到项目设置里。朋友打开线上链接即可加入。

> 注意：Vercel 免费版对 WebSocket 支持有限，人多的实时对局建议仍使用局域网模式。

## 目录结构

```
TexPokerMobile/
├── api/                  # 后端（Express + Socket.IO，复用桌面版）
│   └── game/             # 牌局引擎、AI、牌型判定、对局记录
├── shared/               # 前后端共享类型与机器人角色配置
├── src/                  # 移动端前端（React + Tailwind）
│   ├── pages/            # Home / Room
│   ├── components/       # 座位、操作栏、聊天、扑克牌等
│   └── store/            # Zustand 全局状态
├── public/               # PWA 清单与图标
└── docs/                 # 截图与文档
```

## 玩法

1. 首页输入昵称，创建房间（或输入房号加入）
2. 房主可添加机器人，点击「开始游戏」
3. 轮到自己时底部出现 弃牌 / 跟注 / 加注 / 全下
4. 摊牌后自动结算，进入下一手

## 已知事项

- `data/hands/` 会记录每局对局（JSONL + Markdown），已被 gitignore
- 横竖屏切换时会自适应座位布局
