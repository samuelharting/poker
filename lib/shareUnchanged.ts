/**
 * Returns `next` with every part that equals `previous` swapped for the
 * previous object, all the way down. Each table snapshot is freshly parsed
 * JSON, so without this every player, card and list is "new" and every
 * memoized part of the table renders again for one changed bet.
 */
export function shareUnchanged<T>(previous: unknown, next: T): T {
  if (Object.is(previous, next)) return next
  if (typeof previous !== 'object' || previous === null || typeof next !== 'object' || next === null) return next

  if (Array.isArray(next)) {
    if (!Array.isArray(previous)) return next
    let same = previous.length === next.length
    const shared = next.map((item, index) => {
      const value = shareUnchanged(previous[index], item)
      if (!Object.is(value, previous[index])) same = false
      return value
    })
    return (same ? previous : shared) as T
  }
  if (Array.isArray(previous)) return next

  const before = previous as Record<string, unknown>
  const after = next as Record<string, unknown>
  const keys = Object.keys(after)
  let same = keys.length === Object.keys(before).length
  const shared: Record<string, unknown> = {}
  for (const key of keys) {
    const value = shareUnchanged(before[key], after[key])
    if (!(key in before) || !Object.is(value, before[key])) same = false
    shared[key] = value
  }
  return (same ? previous : shared) as T
}
