/** Small LRU for derived receipt snapshots; never stores session text. */
export function createFeedCache(limit = 64) {
  const entries = new Map()
  return {
    get(key) {
      const value = entries.get(key)
      if (value !== undefined) {
        entries.delete(key)
        entries.set(key, value)
      }
      return value
    },
    set(key, value) {
      entries.delete(key)
      entries.set(key, value)
      while (entries.size > limit) {
        const oldest = [...entries].find(([entryKey, candidate]) => entryKey !== key && candidate.isIdle())
        if (!oldest) break
        entries.delete(oldest[0])
      }
    },
    get size() { return entries.size },
  }
}

/** Clear an in-flight flag after its subscription was cancelled; keep the last snapshot. */
export function settleCancelledFeed(snapshot) {
  return snapshot?.busy || snapshot?.progress != null
    ? { ...snapshot, busy: false, progress: null }
    : snapshot
}

export function needsFeedRefresh(snapshot, now, maxAge = 20_000) {
  return !snapshot?.data || snapshot.error === true || !Number.isFinite(snapshot.data.at)
    || now - snapshot.data.at > maxAge
}
