/**
 * This is a API server
 */

import express, {
  type Request,
  type Response,
  type NextFunction,
} from 'express'
import fs from 'node:fs'
import os from 'node:os'
import cors from 'cors'
import path from 'path'
import dotenv from 'dotenv'
import { fileURLToPath } from 'url'
import { createServer } from 'http'
import { Server } from 'socket.io'
import type { ClientToServerEvents, ServerToClientEvents } from '../shared/types'
import roomRoutes from './routes/rooms.js'
import aiRoutes from './routes/ai.js'
import { bindSocketEvents } from './game/socket.js'

// for esm mode
// Works both in ESM source (tsx / Vercel) and in the CJS bundle (mobile APK):
// esbuild provides `__dirname` for the cjs output, otherwise fall back to import.meta.url.
const CURRENT_DIR: string =
  process.env.APP_BASE_DIR ||
  (typeof __dirname !== 'undefined'
    ? __dirname
    : path.dirname(fileURLToPath(import.meta.url)))

// load env
dotenv.config()

const app: express.Application = express()

/**
 * Lightweight server-side log ring buffer (also persisted to APP_DATA_DIR
 * on mobile). Exposed at /api/logs for on-device debugging.
 */
const LOG_LIMIT = 300
const logLines: string[] = []
const logFile = path.join(process.env.APP_DATA_DIR || os.tmpdir(), 'server.log')

function pushLog(line: string): void {
  const entry = `[${new Date().toISOString()}] ${line}`
  logLines.push(entry)
  if (logLines.length > LOG_LIMIT) logLines.shift()
  try {
    fs.appendFileSync(logFile, entry + '\n', 'utf8')
  } catch {
    // ignore log write failures
  }
}

for (const level of ['log', 'warn', 'error'] as const) {
  const original = console[level]
  console[level] = (...args: unknown[]) => {
    pushLog(`[console:${level}] ${args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}`)
    original(...args)
  }
}

app.use((req: Request, res: Response, next: NextFunction) => {
  res.on('finish', () => {
    pushLog(`${req.method} ${req.originalUrl} -> ${res.statusCode}`)
  })
  next()
})

app.use(cors())
app.use(express.json({ limit: '10mb' }))
app.use(express.urlencoded({ extended: true, limit: '10mb' }))

/**
 * API Routes
 */
app.use('/api/rooms', roomRoutes)
app.use('/api/ai', aiRoutes)

/**
 * debug logs (mobile server info page)
 */
app.use(
  '/api/logs',
  (_req: Request, res: Response, _next: NextFunction): void => {
    res.status(200).json({ success: true, lines: logLines.slice(-120) })
  },
)

/**
 * health
 */
app.use(
  '/api/health',
  (_req: Request, res: Response, _next: NextFunction): void => {
    res.status(200).json({
      success: true,
      message: 'ok',
      ips: getLanIps(),
    })
  },
)

function getLanIps(): string[] {
  const ips: string[] = []
  const nets = os.networkInterfaces()
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      const isV4 = net.family === 'IPv4'
      if (isV4 && !net.internal) {
        ips.push(net.address)
      }
    }
  }
  return ips
}

/**
 * Mobile static hosting: when built into the mobile APK, the backend also
 * serves the bundled frontend so the host phone and LAN friends only need
 * one port. Skipped during local dev / Vercel.
 */
const mobilePublicDir = path.join(CURRENT_DIR, 'public')
if (process.env.MOBILE_STATIC === '1' && fs.existsSync(mobilePublicDir)) {
  app.use(express.static(mobilePublicDir))
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      return next()
    }
    res.sendFile(path.join(mobilePublicDir, 'index.html'))
  })
}

/**
 * error handler middleware
 */
app.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[error]', error)
  res.status(500).json({
    success: false,
    error: 'Server internal error',
  })
})

/**
 * 404 handler
 */
app.use((_req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: 'API not found',
  })
})

// 创建 HTTP 服务器并集成 Socket.IO（仅在 server.ts 入口使用）
export function createAppWithSocket() {
  const httpServer = createServer(app)
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
  })
  bindSocketEvents(io)
  return { httpServer, io, app }
}

export default app
