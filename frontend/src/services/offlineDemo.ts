const key = 'zhixing.demo.offline'
export function isOfflineDemoMode(search = typeof location === 'undefined' ? '' : location.search) {
  const mode = new URLSearchParams(search).get('demo')
  try {
    if (mode === 'offline') sessionStorage.setItem(key, '1')
    if (mode === 'online') sessionStorage.removeItem(key)
    return sessionStorage.getItem(key) === '1'
  } catch {
    return mode === 'offline'
  }
}
