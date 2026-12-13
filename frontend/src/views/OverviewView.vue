<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import { useRoute } from 'vue-router'
import TrialWorkbench from '@/components/workbench/TrialWorkbench.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
const legacy = defineAsyncComponent(() => import('./LegacySandboxView.vue'))
const s3 = useS3JourneyStore()
const route = useRoute()
</script>
<template>
  <component :is="legacy" v-if="route.query.dynamicTopic || route.query.sandbox === 'legacy'" />
  <TrialWorkbench v-else :key="s3.currentLearnerId + s3.activeTrack" />
</template>
