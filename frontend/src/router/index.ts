import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useS3JourneyStore } from '@/stores/s3Journey'
import { safeRedirectPath } from '@/utils/auth-flow'
import { hasLearningProgress, hasSeenCover } from '@/utils/onboarding'

export function createAppRouter(history = createWebHistory(import.meta.env.BASE_URL)) {
  const router = createRouter({
    history,
    routes: [
    {
      path: '/',
      name: 'cover',
      component: () => import('@/views/CoverView.vue'),
      meta: { public: true },
      // Returning learners skip the cover; `?stay=1` (brand link) always shows it.
      beforeEnter: (to) => {
        const auth = useAuthStore()
        const s3 = useS3JourneyStore()
        if (auth.session?.learnerId && typeof s3.switchLearner === 'function') {
          s3.switchLearner(auth.session.learnerId)
        }
        return !to.query.stay && hasLearningProgress(s3) ? { name: 'overview', replace: true } : true
      },
    },
    { path: '/auth', name: 'auth', component: () => import('@/views/AuthView.vue'), meta: { public: true } },
    { path: '/start', name: 'start', component: () => import('@/views/StartView.vue') },
    { path: '/planning/:sessionId', name: 'planning', component: () => import('@/views/PlanningView.vue') },
    { path: '/roadmap-preview/:roadmapId', name: 'roadmap-preview', component: () => import('@/views/RoadmapPreviewView.vue') },
    { path: '/overview', name: 'overview', component: () => import('@/views/OverviewView.vue') },
    { path: '/route', name: 'route', redirect: '/roadmap' },
    { path: '/roadmap', name: 'roadmap', component: () => import('@/views/RouteView.vue') },
    { path: '/roadmap/:roadmapId/node/:nodeId', name: 'roadmap-node', component: () => import('@/views/RoadmapNodeView.vue') },
    { path: '/roadmap/:roadmapId/node/:nodeId/case', name: 'case-setup', component: () => import('@/views/CaseSetupView.vue') },
    { path: '/workspace/:workspaceRunId', name: 'code-workspace', component: () => import('@/views/CodeWorkspaceView.vue') },
    { path: '/lesson', name: 'lesson', component: () => import('@/views/LessonView.vue') },
    { path: '/gym-build', name: 'gym-build', component: () => import('@/views/GymBuildView.vue') },
    { path: '/notes', name: 'notes', component: () => import('@/views/NotesView.vue') },
    { path: '/writing', name: 'writing', component: () => import('@/views/WritingView.vue') },
    { path: '/writing/materials', redirect: (to) => ({ name: 'writing', query: to.query }) },
    { path: '/writing/outline', redirect: (to) => ({ name: 'writing', query: to.query }) },
    { path: '/writing/article', redirect: (to) => ({ name: 'writing', query: to.query }) },
    { path: '/writing/review', redirect: (to) => ({ name: 'writing', query: to.query }) },
    { path: '/writing/preview', redirect: (to) => ({ name: 'writing', query: to.query }) },
    { path: '/review', name: 'review', component: () => import('@/views/ReviewView.vue') },
    { path: '/profile', name: 'profile', component: () => import('@/views/ProfileView.vue') },
    { path: '/settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { public: true } },
    ],
    scrollBehavior: () => ({ top: 0 }),
  })
  router.beforeEach(async (to) => {
    const auth = useAuthStore()
    if (to.name === 'cover') {
      // Do not block the public cover on auth latency; warm the session in background.
      void auth.bootstrapSession()
      return true
    }
    if (to.name === 'overview' && to.query.connection !== 'zhihu' && !to.query.skipCover && !hasSeenCover()) {
      const s3 = useS3JourneyStore()
      if (auth.session?.learnerId && typeof s3.switchLearner === 'function') {
        s3.switchLearner(auth.session.learnerId)
      }
      if (!hasLearningProgress(s3)) {
        // First-time visitors arriving via the shared /overview link see the public cover once.
        void auth.bootstrapSession()
        return { name: 'cover', replace: true }
      }
    }
    const session = await auth.bootstrapSession()
    if (session?.learnerId) {
      const s3 = useS3JourneyStore()
      if (typeof s3.switchLearner === 'function') s3.switchLearner(session.learnerId)
    }
    if (to.meta.public) {
      // An authenticated session (or a gray rollout where login is optional and
      // there is no active auth redirect) should not sit on the auth entry. A
      // reason query means the user was routed here by an auth-required error
      // (e.g. reauthorization_required) and must see that state even when the
      // global login flag is off.
      if (to.name === 'auth' && session && (session.auth.authenticated || (!session.auth.required && !to.query.reason))) return { name: 'overview' }
      return true
    }
    // These three screens can complete their local exercises during an outage.
    if (!session && ['overview', 'roadmap', 'writing'].includes(String(to.name))) return true
    if (!session || (session.auth.required && !session.auth.authenticated)) return { name: 'auth', query: { redirect: safeRedirectPath(to.fullPath) }, replace: true }
    return true
  })
  return router
}

export const router = createAppRouter()
