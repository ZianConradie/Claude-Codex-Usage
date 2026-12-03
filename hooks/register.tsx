import type { EngineInterface, Register } from 'claude-code'

const codexPath = '/usr/lib/chatgpt/resources/codex'
const initialize = JSON.stringify({ id: 0, method: 'initialize', params: { clientInfo: { name: 'codex-usage', version: '0.1.0' }, capabilities: {} } })
const initialized = JSON.stringify({ method: 'initialized' })
const rateLimitRequest = JSON.stringify({ id: 1, method: 'account/rateLimits/read', params: {} })
const relay = `
const { spawn } = require('node:child_process')
const child = spawn(process.argv[1], ['app-server'])
child.stdout.pipe(process.stdout)
child.stderr.pipe(process.stderr)
process.on('SIGTERM', () => child.kill('SIGTERM'))
process.on('SIGINT', () => child.kill('SIGINT'))
child.stdin.write([process.argv[2], process.argv[3], process.argv[4]].join('\\n') + '\\n')
setTimeout(() => child.stdin.end(), 3000)
`

type Window = { usedPercent: number; windowDurationMins: number; resetsAt: number }
type Usage = { primary: Window; secondary: Window }

let visible = false
let timer: { cancel: () => void } | undefined
let inFlight = false
let stream: ReturnType<EngineInterface['process']['spawn']> | undefined
let cancelStream: (() => Promise<unknown>) | undefined
let usage: Usage | undefined
let error: string | undefined
let redraw: (() => void) | undefined
let sessionEnded = false

export function parseResponse(output: string): Usage {
  const line = output.split('\n').find(row => {
    try { return JSON.parse(row).id === 1 } catch { return false }
  })
  if (!line) throw new Error('No rate-limit response')
  const response = JSON.parse(line)
  if (response.error) throw new Error('Codex rate-limit request failed')
  const result = response.result?.rateLimits
  const primary = result?.primary
  const secondary = result?.secondary
  for (const window of [primary, secondary]) {
    if (!window || !Number.isFinite(window.usedPercent) || !Number.isFinite(window.windowDurationMins) || window.windowDurationMins <= 0 || !Number.isFinite(window.resetsAt)) {
      throw new Error('Incomplete rate-limit response')
    }
  }
  return { primary, secondary }
}

export function remaining(window: Window): number {
  return Math.max(0, Math.min(100, 100 - window.usedPercent))
}

export function delta(window: Window, now: number): number {
  const expected = 100 * (window.resetsAt * 1000 - now) / (window.windowDurationMins * 60_000)
  return remaining(window) - Math.max(0, Math.min(100, expected))
}

export function formatDuration(ms: number): string {
  let seconds = Math.ceil(Math.max(0, ms) / 1000)
  const days = Math.floor(seconds / 86_400)
  seconds %= 86_400
  const hours = Math.floor(seconds / 3_600)
  seconds %= 3_600
  const minutes = Math.floor(seconds / 60)
  seconds %= 60
  if (days) return `${days}d${hours ? ` ${hours}h` : minutes ? ` ${minutes}m` : ''}`
  if (hours) return `${hours}h${minutes ? ` ${minutes}m` : ''}`
  if (minutes) return `${minutes}m${seconds ? ` ${seconds}s` : ''}`
  return seconds ? `${seconds}s` : 'now'
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
}

function signed(value: number): string {
  const rounded = Math.round(value)
  return `${rounded >= 0 ? '+' : ''}${rounded}%`
}

export function label(window: Window, now: number): string {
  const change = delta(window, now)
  const catchUpMs = -change * window.windowDurationMins * 600
  const catchUp = change < 0 ? ` [0% in ${formatDuration(catchUpMs)} (${formatTime(now + catchUpMs)})]` : ''
  return `${remaining(window)}% left    Δ ${signed(change)}${catchUp}`
}

export function resetLabel(window: Window, now: number): string {
  const resetAt = window.resetsAt * 1000
  return `resets in ${formatDuration(resetAt - now)} (${formatTime(resetAt)})`
}

async function stop(ending: boolean) {
  visible = false
  sessionEnded ||= ending
  timer?.cancel()
  timer = undefined
  redraw?.()
  await cancelStream?.()
  cancelStream = undefined
}

async function refresh($: EngineInterface) {
  if (inFlight || !visible || sessionEnded) return
  inFlight = true
  const child = $.process.spawn({ argv: ['node', '-e', relay, codexPath, initialize, initialized, rateLimitRequest] })
  stream = child
  cancelStream = async () => { await child.return({ code: null, signal: null }) }
  try {
    let output = ''
    for await (const chunk of child) {
      if (chunk.stream !== 'stdout') continue
      output += chunk.text
      if (output.length > 1_000_000) throw new Error('Codex response too large')
    }
    if (visible && !sessionEnded) {
      usage = parseResponse(output)
      error = undefined
    }
  } catch (cause) {
    if (visible && !sessionEnded) error = cause instanceof Error ? cause.message : 'Codex usage unavailable'
  } finally {
    if (stream === child) {
      stream = undefined
      cancelStream = undefined
    }
    inFlight = false
    if (visible && !sessionEnded) redraw?.()
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    sessionEnded = false
    await $.command.register({ name: 'codex', description: 'Show Codex usage limits' })
    return next(e)
  })

  on('command.run', { command: 'codex' }, async ($) => {
    if (!visible) {
      visible = true
      void refresh($)
      timer = $.clock.every(1000, () => void refresh($))
    }
    redraw?.()
    return { text: 'Codex usage shown above the prompt.' }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (!visible) return next(e)
    const { Box, Text, Button } = $.ui.resolve(e)
    const now = await $.clock.now()
    redraw = () => $.ui.invalidate('ui.render')
    return (
      <Box flexDirection="column" paddingX={1}>
        <Box justifyContent="flex-end">
          <Button key="close" label="×" role="dismiss" onPress={() => void stop(false)} />
        </Box>
        {usage ? <>
          <Box justifyContent="space-between"><Text>5-hour limit — {resetLabel(usage.primary, now)}</Text><Text>{label(usage.primary, now)}</Text></Box>
          <Box justifyContent="space-between"><Text>Weekly limit — {resetLabel(usage.secondary, now)}</Text><Text>{label(usage.secondary, now)}</Text></Box>
        </> : <Text>{error ?? 'Loading Codex usage…'}</Text>}
      </Box>
    )
  })

  on('session.end', async ($, e, next) => {
    await stop(true)
    return next(e)
  })
}
