import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import { useAuthStore } from './stores/auth'
import { onApiAuthRedirect } from '@/api/client'
import { createAuthRedirectHandler } from '@/utils/auth-events'
import { initTheme } from '@/composables/useTheme'
import './styles/tokens.css'
import './styles/base.css'
import './styles/gallery.css'
import '@vue-flow/core/dist/style.css'

initTheme()
const pinia = createPinia()
const app = createApp(App).use(pinia).use(router)
// Signed identity must exist before route components issue their first API call.
// Bootstrap failure is non-fatal while the legacy rollout flag remains enabled.
const authStore = useAuthStore(pinia)
onApiAuthRedirect(createAuthRedirectHandler(router, authStore))
// Warm the session in background; protected routes still await bootstrapSession() in router.beforeEach,
// while the public cover can render immediately without being blocked by auth latency.
void authStore.bootstrapSession()
app.mount('#app')
