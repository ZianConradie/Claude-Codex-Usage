import { delta, formatDuration, label, parseResponse, remaining, resetLabel } from './register'
import { test } from 'claude-code/testing'

test('registers /codex at session start', async ($, on) => {
  let registered = false
  on('command.register', () => {
    registered = true
    return { value: { command: 'codex' } }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  if (!registered) throw new Error('/codex was not registered')
})

test('parses Codex usage and calculates deltas', () => {
  const sample = JSON.stringify({ id: 1, result: { rateLimits: {
    primary: { usedPercent: 70, windowDurationMins: 300, resetsAt: 18_000 },
    secondary: { usedPercent: 15, windowDurationMins: 10_080, resetsAt: 604_800 },
  } } })
  const parsed = parseResponse(`noise\n${sample}\n`)
  if (remaining(parsed.primary) !== 30 || delta(parsed.primary, 14_400_000) !== 10) throw new Error('5-hour usage delta failed')
  if (remaining(parsed.secondary) !== 85 || delta(parsed.secondary, 302_400_000) !== 35) throw new Error('weekly usage delta failed')
  for (const invalid of ['', '{"id":1,"result":{}}']) {
    try { parseResponse(invalid) } catch { continue }
    throw new Error('Invalid rate-limit response was accepted')
  }
})

test('shows delta catch-up and reset countdowns', () => {
  const fiveHour = { usedPercent: 70, windowDurationMins: 300, resetsAt: 18_000 }
  const weekly = { usedPercent: 15, windowDurationMins: 10_080, resetsAt: 604_800 }
  const catchUpTime = new Date(10_080_000 + 42 * 60_000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (label(fiveHour, 10_080_000) !== `30% left    Δ -14% [0% in 42m (${catchUpTime})]`) throw new Error('Negative delta catch-up time failed')
  if (label(weekly, 302_400_000) !== '85% left    Δ +35%') throw new Error('Positive delta label failed')
  const fiveHourTime = new Date(fiveHour.resetsAt * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const weeklyTime = new Date(weekly.resetsAt * 1000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (resetLabel(fiveHour, 10_080_000) !== `resets in 2h 12m (${fiveHourTime})`) throw new Error('5-hour reset time failed')
  if (resetLabel(weekly, 604_500_000) !== `resets in 5m (${weeklyTime})`) throw new Error('Weekly reset time failed')
  if (formatDuration(86_400_000) !== '1d' || formatDuration(0) !== 'now') throw new Error('Duration formatting failed')
})
