import test from 'node:test'
import assert from 'node:assert/strict'
import { definition, extract } from './fold.js'

const { init, apply } = definition
const event = (seq, type, data = {}) => ({ seq, type, time: 1000 + seq, data })
const start = (seq, turn = 1) => event(seq, 'turn/start', { turn })
const end = (seq, turn = 1) => event(seq, 'turn/end', { turn, reason: { kind: 'completed' } })
const sample = inputTokens => ({ inputTokens, outputTokens: 2 })
const stream = (...inputs) => inputs.map(n => ({ type: 'chunk', time: 1, chunk: { type: 'usage', usage: sample(n) } }))
const msg = (seq, step, usage, extra) => event(seq, 'assistant/message', { turn: 1, step, usage, stream: [], ...extra })
const call = (seq, callId, name) => event(seq, 'tool/call', { name, callId, arguments: 'PRIVATE' })
const result = (seq, callId, isError = true, error) => ({
  ...event(seq, 'tool/result', { message: { source: { callId }, isError, content: ['PRIVATE'] }, error, meta: 'PRIVATE' }),
  surfaceOp: 'append',
})
const replay = (...events) => events.reduce(apply, init({}, 0))
const checkpoint = state => JSON.parse(JSON.stringify(state))

test('fork cut excludes parent rows and pending calls; ordinary resume keeps previous local turns', () => {
  const initial = init({ isSeeded: true }, 3)
  const inherited = [start(0), msg(1, 1, sample(500)), call(2, 'a', 'parent')].reduce(apply, initial)
  assert.equal(inherited, initial)
  const state = [event(3, 'session/end-seed', { inherited: true }), result(4, 'a'), end(5),
    start(6, 2), msg(7, 1, sample(20), { turn: 2 }), end(8, 2), event(9, 'session/end-seed'),
    start(10, 3), msg(11, 1, sample(5), { turn: 3 })].reduce(apply, inherited)
  const { rows, turns, failures } = extract(state)
  assert.deepEqual(turns, [
    { start: 6, at: 1006, end: 8, until: 1008 },
    { start: 10, at: 1010, end: null, until: null },
  ])
  assert.deepEqual(rows.map(r => [r.turn, r.input]), [[6, 20], [10, 5]])
  assert.deepEqual(failures, [])
  assert.equal(apply(state, event(12, 'user/message', { content: ['PRIVATE'] })), state)
})

test('one sample per attempt; stream fallback, final usage, retry and route precedence', () => {
  const first = replay(start(0), event(1, 'request/header', { header: { config: { provider: 'p', model: 'm' } } }),
    event(2, 'assistant/attempt', { turn: 1, step: 1, stream: stream(1, 11) }))
  const state = [event(3, 'llm/retry-started', { turn: 1, step: 1 }),
    event(4, 'request/context', { provider: 'new', model: 'route' }),
    event(5, 'assistant/attempt', { turn: 1, step: 1, stream: stream(7) }),
    msg(6, 1, { inputTokens: 4, cacheReadTokens: 10, cacheWriteTokens: 1, outputTokens: 6, reasoningTokens: 5, totalTokens: 21 }, {
      message: { source: { provider: 'final', model: 'name', replayState: 'PRIVATE' }, content: ['PRIVATE'] }, stream: stream(100),
    }), msg(7, 2, undefined, { stream: stream(15, 18), interrupted: true })].reduce(apply, checkpoint(first))
  assert.deepEqual(extract(state).rows, [
    { at: 1002, seq: 2, turn: 0, provider: 'p', model: 'm', input: 11, read: 0, write: 0, output: 2, unknown: 0, missing: false },
    { at: 1006, seq: 6, turn: 0, provider: 'final', model: 'name', input: 4, read: 10, write: 1, output: 6, unknown: 0, missing: false },
    { at: 1007, seq: 7, turn: 0, provider: 'new', model: 'route', input: 18, read: 0, write: 0, output: 2, unknown: 0, missing: false },
  ])
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE/)
})

test('missing, zero, residual, incomplete and conflicting usage are distinct and nonnegative', () => {
  const state = replay(start(0), msg(1, 1), msg(2, 2, { inputTokens: 0, outputTokens: 0 }),
    msg(3, 3, { ...sample(13), totalTokens: 20 }), msg(4, 4, { totalTokens: 9 }),
    msg(5, 5, { ...sample(8), totalTokens: 4 }), msg(6, 6, sample(-1)), msg(7, 7, sample(Infinity)))
  assert.deepEqual(extract(state).rows.map(r => [r.input, r.output, r.unknown, r.missing]), [
    [0, 0, 0, true], [0, 0, 0, false], [13, 2, 5, false], [0, 0, 9, false],
    [0, 0, 4, false], [0, 0, 0, true], [0, 0, 0, true],
  ])
})

test('per-tool failure streaks use call IDs, ignore rewrites/repairs and reset on success or new turn', () => {
  const first = replay(start(0), call(1, '__proto__', 'read'), call(2, 'b', 'constructor'),
    result(3, 'b'), result(4, '__proto__'), call(5, 'c', 'read'))
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE/)
  const state = [{ ...result(6, 'c'), surfaceOp: { op: 'replace' } }, result(7, 'c'), result(8, 'c'),
    call(9, 'd', 'read'), result(10, 'd', false), call(11, 'e', 'read'), result(12, 'e'),
    call(13, 'f', 'read'), result(14, 'f', true, { code: 'TOOL_OUTCOME_UNKNOWN' }),
    end(15), start(16, 2), call(17, 'g', 'constructor'), result(18, 'g')].reduce(apply, checkpoint(first))
  assert.deepEqual(extract(state).failures, [
    { at: 1003, tool: 'constructor', count: 1, turn: 0 }, { at: 1004, tool: 'read', count: 1, turn: 0 },
    { at: 1007, tool: 'read', count: 2, turn: 0 }, { at: 1012, tool: 'read', count: 1, turn: 0 },
    { at: 1018, tool: 'constructor', count: 1, turn: 16 },
  ])
  assert.doesNotMatch(JSON.stringify(state), /PRIVATE/)
})

test('long histories share completed blocks, survive JSON, and do not expose mutable live state', () => {
  let state = replay(start(0))
  for (let i = 1; i <= 35000; i++) state = apply(state, msg(i, i, sample(i)))
  const replaced = apply(state, msg(35001, 35000, sample(123)))
  assert.equal(replaced.rows[1], state.rows[1])
  const { rows, turns } = extract(checkpoint(replaced))
  assert.equal(rows.length, 35000)
  assert.equal(rows.at(-1).input, 123)
  assert.equal(rows.slice(0, -1).every((r, i) => r.input === i + 1), true)
  const snapshot = extract(state)
  assert.equal(snapshot.rows.at(-1).input, 35000)
  snapshot.rows[0].input = 99
  snapshot.turns[0].start = 99
  assert.deepEqual(extract(state).turns, turns)
  assert.equal(extract(state).rows[0].input, 1)
})
