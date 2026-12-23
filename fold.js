// Host only. The three journals are persistent base-32 counters: level 0
// contains the newest items; a full level carries as one block into the next.
// Copy only a short tail on append, and keep JSON/Zod recursion logarithmic.
const WIDTH = 32

function append(levels, entry) {
  const next = levels.slice()
  let i = 0
  while (next[i]?.length === WIDTH) {
    const full = next[i]
    next[i++] = [entry]
    entry = full
  }
  next[i] = [...(next[i] ?? []), entry]
  return next
}

// Level order is newest first; blocks and entries within levels are oldest first.
function unpack(levels) {
  return levels.slice().reverse().flat(Infinity).map(item => ({ ...item }))
}

export function extract(state) {
  const rows = unpack(state.rows)
  const turns = unpack(state.turns)
  if (state.open) turns.push({ ...state.open })
  return { rows, turns, failures: unpack(state.failures) }
}

const count = value => Number.isSafeInteger(value) && value >= 0
const label = value => typeof value === 'string' && value.length ? value : 'unknown'

// Same attempt boundary and sample priority as DSH tokenUsage. Deltas are
// never added together, and reasoningTokens is already part of outputTokens.
function sampleOf(event) {
  const { usage, stream } = event.data
  if (event.type === 'assistant/message' && usage != null) return usage
  if (Array.isArray(stream)) {
    for (let i = stream.length - 1; i >= 0; i--) {
      const record = stream[i]
      if (record?.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
    }
  }
}

function buckets(sample) {
  // DSH adapters already separate uncached input from cache reads and writes.
  const { inputTokens: input, outputTokens: output, cacheReadTokens: read = 0,
    cacheWriteTokens: write = 0, totalTokens: total } = sample ?? {}
  if ([input, read, write, output].every(count)) {
    const known = input + read + write + output
    if (count(known) && (total == null || (count(total) && total >= known))) {
      return { input, read, write, output, unknown: (total ?? known) - known, missing: false }
    }
  }
  // An exact total without a usable breakdown cannot safely be priced.
  return { input: 0, read: 0, write: 0, output: 0, unknown: count(total) ? total : 0, missing: !count(total) }
}

function settle(state, event) {
  const { turn, step, message } = event.data
  const source = message?.source
  const row = {
    at: event.time, seq: event.seq, turn: state.open.start,
    provider: label(source?.provider ?? state.provider), model: label(source?.model ?? state.model),
    ...buckets(sampleOf(event)),
  }
  const last = state.last
  const same = last && last.turn === turn && last.step === step
  const slot = count(turn) && count(step) ? { turn, step } : null
  if (!same) return { ...state, rows: append(state.rows, row), last: slot }
  // An attempt and a final message may both report the same request. The
  // newest record is always at level 0 (carry only on the NEXT append).
  const tail = state.rows[0].slice()
  if (row.missing && !tail.at(-1).missing) return state
  tail[tail.length - 1] = row
  const rows = state.rows.slice()
  rows[0] = tail
  return { ...state, rows }
}

function toolResult(state, event) {
  const { message, error } = event.data
  const id = message?.source?.callId ?? message?.toolCallId
  // Look up only dispatched calls. Rewritten results and synthetic repair
  // records are not new executions. Prefix opaque IDs/names, even __proto__.
  const key = `:${id}`
  if ((event.surfaceOp && event.surfaceOp !== 'append') || !Object.hasOwn(state.pending, key)) return state
  const tool = state.pending[key]
  const pending = { ...state.pending }
  delete pending[key]
  const k = `:${tool}`
  const previous = state.streak[k] ?? 0
  if (!message?.isError || error?.code === 'TOOL_NOT_STARTED' || error?.code === 'TOOL_OUTCOME_UNKNOWN') {
    if (!previous) return { ...state, pending }
    const streak = { ...state.streak }
    delete streak[k]
    return { ...state, pending, streak }
  }
  const failure = { at: event.time, tool, count: previous + 1, turn: state.open.start }
  return { ...state, pending, streak: { ...state.streak, [k]: failure.count }, failures: append(state.failures, failure) }
}

function init(_header, inheritedEventCount = 0) {
  return {
    inheritedEventCount, provider: 'unknown', model: 'unknown',
    rows: [], turns: [], failures: [], open: null, last: null, pending: {}, streak: {},
  }
}

function apply(state, event) {
  // SessionSeq is zero-based. A resume marker is NOT an inherited cut.
  if (event.seq < state.inheritedEventCount) return state
  const { type, seq, time, data } = event
  if (type === 'request/context' || type === 'request/header') {
    const route = type === 'request/context' ? data : data.header?.config
    const provider = label(route?.provider), model = label(route?.model)
    return provider === state.provider && model === state.model ? state : { ...state, provider, model }
  }
  if (type === 'turn/start') {
    const open = { start: seq, end: null, at: time, until: null }
    return { ...state, open, last: null, pending: {}, streak: {} }
  }
  // Synthetic fork closers appear after the inherited cut, without a local start.
  if (!state.open) return state
  switch (type) {
    case 'turn/end': {
      const closed = { ...state.open, end: seq, until: time }
      return { ...state, turns: append(state.turns, closed), open: null, last: null, pending: {}, streak: {} }
    }
    case 'assistant/attempt':
    case 'assistant/message':
      return settle(state, event)
    case 'llm/retry-started':
      return state.last && state.last.turn === data.turn && state.last.step === data.step
        ? { ...state, last: null } : state
    case 'tool/call':
      return { ...state, pending: { ...state.pending, [`:${data.callId}`]: label(data.name) } }
    case 'tool/result':
      return toolResult(state, event)
    case 'step/end':
      return Object.keys(state.pending).length ? { ...state, pending: {} } : state
    default:
      return state
  }
}

// Pure fold exposed separately so replay tests need no DSH installation.
export const definition = { key: 'receiptUsage', stateVersion: 1, init, apply }

export function makeDefinition(z) {
  const n = z.number().int().nonnegative()
  const s = z.string()
  const time = z.number().nonnegative()
  const journal = item => {
    // The top-level arrays may be partial; each carried block must be full.
    // 11 levels suffice for the entire safe-integer range of SessionSeq.
    const levels = []
    for (let i = 0; i < 11; i++) {
      levels.push(z.array(item).min(1).max(WIDTH))
      item = z.array(item).length(WIDTH)
    }
    return z.array(z.unknown()).max(levels.length)
      .refine(value => value.every((level, i) => levels[i]?.safeParse(level).success))
  }
  const stateSchema = z.strictObject({
    inheritedEventCount: n, provider: s, model: s,
    rows: journal(z.strictObject({
      at: time, seq: n, turn: n, provider: s, model: s,
      input: n, read: n, write: n, output: n, unknown: n, missing: z.boolean(),
    })),
    turns: journal(z.strictObject({ start: n, end: n, at: time, until: time })),
    open: z.strictObject({ start: n, end: z.null(), at: time, until: z.null() }).nullable(),
    failures: journal(z.strictObject({ at: time, tool: s, count: n, turn: n })),
    last: z.strictObject({ turn: n, step: n }).nullable(),
    pending: z.record(s, s), streak: z.record(s, n),
  }).refine(state => !state.last || (state.open !== null && state.rows.length > 0))
  return { ...definition, stateSchema }
}
