#!/usr/bin/env node
/**
 * One command for the whole live path: `npm run live`.
 *
 * Starts, in this order, with their output prefixed in one terminal:
 *   [intel]   the REAL Intelligence API (../Intelligence, uvicorn rag.api:app) on :8000, when it is
 *             installed (Intelligence/.venv) and SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set
 *             (Codespaces secrets, the environment, or Intelligence/.env)
 *   [stub]    otherwise the Intelligence stub on :8000 (POST /v1/ask, API v0.1)
 *   [server]  student server on :8001 (accounts, history, relay POST /api/ai-ta/ask -> Intelligence)
 *   [app]     the website on :5173 in server mode, live backend (VITE_USE_MOCK=false)
 *
 * Ctrl+C stops all three. If any one of them exits, the others are stopped too.
 *
 * Use an Intelligence API running somewhere else (nothing is started on :8000):
 *   INTELLIGENCE_URL=http://<host>:8000 INTELLIGENCE_TOKEN=<token> npm run live
 * Force the stub even when the real API could run:
 *   LIVE_INTELLIGENCE=stub npm run live
 */
import { spawn } from 'node:child_process'
import net from 'node:net'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const intelDir = path.resolve(root, '..', 'Intelligence')
const intelPython = path.join(intelDir, '.venv', 'bin', 'python')
const external = Boolean(process.env.INTELLIGENCE_URL)
const intelligenceUrl = (process.env.INTELLIGENCE_URL ?? 'http://localhost:8000').replace(/\/$/, '')

/** Values from Intelligence/.env (the API reads the same file; real environment variables win). */
function intelDotenv() {
  try {
    const out = {}
    for (const raw of fs.readFileSync(path.join(intelDir, '.env'), 'utf8').split('\n')) {
      const line = raw.trim()
      if (!line || line.startsWith('#') || !line.includes('=')) continue
      const i = line.indexOf('=')
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^['"]|['"]$/g, '')
    }
    return out
  } catch {
    return {}
  }
}

/** Which Intelligence to start on :8000: 'real', or 'stub' plus the reason. */
function pickIntelligence() {
  if (process.env.LIVE_INTELLIGENCE === 'stub') return { mode: 'stub', why: 'LIVE_INTELLIGENCE=stub was set.' }
  if (!fs.existsSync(path.join(intelDir, 'rag', 'api.py')))
    return { mode: 'stub', why: 'no ../Intelligence/rag/api.py next to this folder.' }
  if (!fs.existsSync(intelPython))
    return { mode: 'stub', why: 'the Intelligence API is not installed (run: bash .devcontainer/setup-intelligence.sh from the repo root).' }
  const file = intelDotenv()
  const url = process.env.SUPABASE_URL || file.SUPABASE_URL || ''
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || file.SUPABASE_SERVICE_ROLE_KEY || ''
  if (!url || url.includes('YOUR-PROJECT-REF') || !key)
    return { mode: 'stub', why: 'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are not set (add them as Codespaces secrets, or in Intelligence/.env).' }
  return { mode: 'real' }
}
const intel = external ? { mode: 'external' } : pickIntelligence()
const children = []
let stopping = false

function start(name, args, env = {}, { command = process.execPath, cwd = root } = {}) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env } })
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

const ports = [...(external ? [] : [8000]), 8001, 5173]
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

if (intel.mode === 'external') {
  console.log(`[live]   Using the Intelligence API at ${intelligenceUrl} (nothing started on :8000).`)
} else if (intel.mode === 'real') {
  console.log('[live]   Starting the REAL Intelligence API (../Intelligence) on :8000.')
  start('intel', ['-m', 'uvicorn', 'rag.api:app', '--host', '127.0.0.1', '--port', '8000'], {}, {
    command: intelPython,
    cwd: intelDir,
  })
  await waitFor(`${intelligenceUrl}/v1/health`, 'Intelligence API', 60000)
} else {
  console.log(`[live]   Using the Intelligence STUB on :8000, because ${intel.why}`)
  start('stub', ['server/intelligence-stub.mjs'])
  await waitFor(`${intelligenceUrl}/v1/health`, 'Intelligence stub')
}

start('server', ['server/student-server.mjs'], { INTELLIGENCE_URL: intelligenceUrl })
await waitFor('http://localhost:8001/health', 'Student server')

start('app', ['node_modules/vite/bin/vite.js', '--mode', 'server'], { VITE_USE_MOCK: 'false' })

console.log(`[live]   Live path starting. Open the app on port 5173 (Codespaces: Ports tab > globe icon).`)
console.log(`[live]   Expect the badge "live · intelligence". Sign up with an @purdue.edu email + the class password.`)
console.log(`[live]   Ctrl+C stops everything.`)
