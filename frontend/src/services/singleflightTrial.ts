import type { TrialResult } from './domainVerifier'
export type Strategy = 'naive' | 'lock' | 'singleflight'
export const strategies: Record<Strategy, string> = {
  naive: '普通 get / set',
  lock: '全局互斥锁',
  singleflight: 'Singleflight',
}

// Exercise actual overlapping promises with a deterministic in-memory origin.
export async function runStrategy(strategy: Strategy): Promise<TrialResult> {
  const cache = new Map<string, string>()
  const inflight = new Map<string, Promise<string>>()
  let queue = Promise.resolve('')
  let reads = 0
  let active = 0
  let peak = 0
  let injectFailure = false
  async function load(key: string) {
    if (cache.has(key)) return key
    reads++
    peak = Math.max(peak, ++active)
    await Promise.resolve()
    active--
    if (injectFailure) throw new Error('origin unavailable')
    cache.set(key, key)
    return key
  }
  function get(key: string) {
    if (strategy === 'naive') return load(key)
    if (strategy === 'lock') {
      queue = queue.catch(() => '').then(() => load(key))
      return queue
    }
    const pending = inflight.get(key)
    if (pending) return pending
    const task = load(key).finally(() => inflight.delete(key))
    inflight.set(key, task)
    return task
  }
  await Promise.all(Array.from({ length: 100 }, () => get('hot')))
  const coldReads = reads
  await get('hot')
  const hotReads = reads - coldReads
  peak = 0
  await Promise.all([get('a'), get('b')])
  injectFailure = true
  await get('retry').catch(() => {})
  injectFailure = false
  const recovered = await get('retry').then(
    () => true,
    () => false,
  )
  return {
    checks: [
      { label: '100 并发回源 ' + coldReads + ' 次', ok: coldReads === 1 },
      { label: '不同 key 并行加载', ok: peak > 1 },
      { label: '异常后恢复', ok: recovered },
      { label: '热读 0 回源', ok: hotReads === 0 },
    ],
    consequence:
      coldReads > 1
        ? '同一热点触发 ' + coldReads + ' 次重复回源，增加数据库负载。'
        : peak === 1
          ? '全局锁让无关 key 也排队等待。'
          : '',
    hint: '哪些读取需要共享一个进行中的任务？',
    postIndex: 0,
  }
}
