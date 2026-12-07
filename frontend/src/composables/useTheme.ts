import { computed, ref } from 'vue'

export type ThemeName = 'light' | 'dark'

const STORAGE_KEY = 'zhixing-theme'
const theme = ref<ThemeName>('light')

function readSavedTheme(): ThemeName {
  try {
    if (typeof localStorage === 'undefined') return 'light'
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function applyTheme(next: ThemeName, persist = true) {
  theme.value = next
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = next
  if (persist) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Ignore storage failures in private / restricted browsing contexts.
    }
  }
}

/** Apply the persisted theme once at boot so pages without the top nav (cover, auth) still honor it. */
export function initTheme() {
  applyTheme(readSavedTheme(), false)
}

export function useTheme() {
  const baseUrl = import.meta.env.BASE_URL || '/'
  return {
    theme,
    logoSrc: computed(() => (theme.value === 'dark' ? `${baseUrl}logo-codelab-dark.png` : `${baseUrl}logo-codelab-light.png`)),
    toggleTheme: () => applyTheme(theme.value === 'dark' ? 'light' : 'dark'),
  }
}
