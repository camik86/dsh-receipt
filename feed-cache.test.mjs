import test from 'node:test'
import assert from 'node:assert/strict'
import { createFeedCache, needsFeedRefresh, settleCancelledFeed } from './feed-cache.mjs'

test('reuses a recently visited session snapshot and refreshes LRU order', () => {
  const cache = createFeedCache(2)
  const first = { isIdle: () => true, data: { at: 1, rows: [{ tokens: 12 }] } }
  cache.set('a', first)
  cache.set('b', { isIdle: () => true })
  assert.equal(cache.get('a'), first)
  cache.set('c', { isIdle: () => true })
  assert.equal(cache.get('b'), undefined)
  assert.equal(cache.get('a'), first)
  assert.equal(cache.size, 2)
})

test('does not evict active or newly added feeds to satisfy the soft memory bound', () => {
  const cache = createFeedCache(1)
  const active = { isIdle: () => false }
  cache.set('active', active)
  const newest = { isIdle: () => true }
  cache.set('idle', newest)
  assert.equal(cache.get('active'), active)
  assert.equal(cache.get('idle'), newest)
  assert.equal(cache.size, 2)
})

test('keeps the newly created feed when all older feeds are active', () => {
  const cache = createFeedCache(1)
  const active = { isIdle: () => false }
  const newest = { isIdle: () => true }
  cache.set('active', active)
  cache.set('newest', newest)
  assert.equal(cache.get('newest'), newest)
  assert.equal(cache.size, 2)
})

test('bounds inactive snapshots and evicts oldest available entry', () => {
  const cache = createFeedCache(2)
  for (const key of ['a', 'b', 'c', 'd']) cache.set(key, { isIdle: () => true })
  assert.equal(cache.size, 2)
  assert.equal(cache.get('a'), undefined)
  assert.equal(cache.get('d') !== undefined, true)
})

test('refreshes missing, invalid and expired data, but reuses fresh data', () => {
  assert.equal(needsFeedRefresh({}, 100), true)
  assert.equal(needsFeedRefresh({ data: {} }, 100), true)
  assert.equal(needsFeedRefresh({ data: { at: 1 } }, 20_002), true)
  assert.equal(needsFeedRefresh({ data: { at: 1 }, error: true }, 2), true)
  assert.equal(needsFeedRefresh({ data: { at: 1 } }, 20_001), false)
})

test('a cancelled refresh is no longer busy and can reuse its fresh snapshot', () => {
  const inFlight = { data: { at: 1, rows: [12] }, busy: true, progress: '2/5', error: false }
  const settled = settleCancelledFeed(inFlight)
  assert.deepEqual(settled, { data: inFlight.data, busy: false, progress: null, error: false })
  assert.equal(inFlight.busy, true)
  assert.equal(needsFeedRefresh(settled, 10_000), false)
  assert.equal(needsFeedRefresh(settled, 20_002), true)
  const idle = { busy: false, progress: null, data: inFlight.data }
  assert.equal(settleCancelledFeed(idle), idle)
})
