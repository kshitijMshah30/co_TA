#!/usr/bin/env node
/**
 * One command for the whole live path: `npm run live`.
 *
 * Starts, in this order, with their output prefixed in one terminal:
 *   [stub]    Intelligence stub on :8000 (POST /v1/ask, API v0.1), skipped when INTELLIGENCE_URL is set
 *   [server]  student server on :8001 (accounts, history, relay POST /api/ai-ta/ask -> Intelligence)
 *   [app]     the website on :5173 in server mode, live backend (VITE_USE_MOCK=false)
 *
 * Ctrl+C stops all three. If any one of them exits, the others are stopped too.
 *
 * Use the real Intelligence API instead of the stub:
 *   INTELLIGENCE_URL=http://<host>:8000 INTELLIGENCE_TOKEN=<token> npm run live
 */
import { spawn } from 'node:child_process'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const useStub = !process.env.INTELLIGENCE_URL
const intelligenceUrl = (process.env.INTELLIGENCE_URL ?? 'http://localhost:8000').replace(/\/$/, '')
const children = []
let stopping = false

function start(name, args, env = {}) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env } })
  const prefix = `[${name}]`.padEnd(9)
  for (const stream of [child.stdout, child.stderr]) {
    let buffered = ''
    stream.on('data', (chunk) => {
      buffered += chunk
      const lines = buffered.split('\n')
      buffered = lines.pop()
      for (const line of lines) {
        // The student server's own tip says to start the website separately; here it already is.
        if (line.startsWith('Website: run `npm run dev:server`')) continue
        console.log(prefix + line)
      }
    })
  }
  child.on('exit', (code, signal) => {
    if (stopping) return
    console.log(`${prefix}stopped (${signal ?? `exit ${code}`}); stopping the others.`)
    stop(code || 1)
  })
  children.push(child)
  return child
}

function stop(code = 0) {
  if (stopping) return
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill('SIGTERM')
  setTimeout(() => process.exit(code), 500)
}

async function waitFor(url, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return true
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  console.log(`[live]   ${label} did not answer at ${url} within ${timeoutMs / 1000}s; continuing anyway.`)
  return false
}

function portFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', () => resolve(false))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port)
  })
}

const ports = [...(useStub ? [8000] : []), 8001, 5173]
const busy = []
for (const port of ports) if (!(await portFree(port))) busy.push(port)
if (busy.length) {
  console.log(`[live]   Port ${busy.join(', ')} is already in use, so the live path is probably already running`)
  console.log(`[live]   (another terminal, or an earlier start). Open the app from port 5173, or stop the other`)
  console.log(`[live]   run with Ctrl+C in its terminal and start this again.`)
  process.exit(1)
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

if (useStub) {
  start('stub', ['server/intelligence-stub.mjs'])
  await waitFor(`${intelligenceUrl}/v1/health`, 'Intelligence stub')
} else {
  console.log(`[live]   Using the real Intelligence API at ${intelligenceUrl} (no stub).`)
}

start('server', ['server/student-server.mjs'], { INTELLIGENCE_URL: intelligenceUrl })
await waitFor('http://localhost:8001/health', 'Student server')

start('app', ['node_modules/vite/bin/vite.js', '--mode', 'server'], { VITE_USE_MOCK: 'false' })

console.log(`[live]   Live path starting. Open the app on port 5173 (Codespaces: Ports tab > globe icon).`)
console.log(`[live]   Expect the badge "live · intelligence". Sign up with an @purdue.edu email + the class password.`)
console.log(`[live]   Ctrl+C stops everything.`)
