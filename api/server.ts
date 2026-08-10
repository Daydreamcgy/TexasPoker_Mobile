/**
 * local server entry file, for local development
 */
import { createAppWithSocket } from './app.js'

const { httpServer, app } = createAppWithSocket()

/**
 * start server with port - 绑定 0.0.0.0 以支持局域网访问
 */
const PORT = Number(process.env.PORT) || 3002
const HOST = '0.0.0.0'

const server = httpServer.listen(PORT, HOST, () => {
  console.log(`Server ready on http://${HOST}:${PORT}`)
})

/**
 * close server
 */
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received')
  server.close(() => {
    console.log('Server closed')
    process.exit(0)
  })
})

process.on('SIGINT', () => {
  console.log('SIGINT signal received')
  server.close(() => {
    console.log('Server closed')
    process.exit(0)
  })
})

export default app
