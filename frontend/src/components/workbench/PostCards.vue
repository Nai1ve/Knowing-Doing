<script setup lang="ts">
import { ref } from 'vue'
import { isOfflineDemoMode } from '@/services/offlineDemo'
import WorkbenchDialog from './WorkbenchDialog.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
defineProps<{ excerpt?: boolean; highlighted?: number }>()
const s3 = useS3JourneyStore()
const reading = ref<number | null>(null)
</script>
<template>
  <component
    :is="isOfflineDemoMode() ? 'button' : 'a'"
    v-for="(post, i) in s3.pathway.posts"
    :key="post.url"
    class="post-card"
    :class="{ highlighted: highlighted === i }"
    :href="isOfflineDemoMode() ? undefined : post.url"
    @click="isOfflineDemoMode() && (reading = i)"
    target="_blank"
    rel="noopener noreferrer"
  >
    <div class="post-meta">
      <span>{{ post.author }}</span
      ><span class="post-votes">{{ post.votes }}</span>
    </div>
    <h4 class="post-title">{{ post.title }}</h4>
    <p v-if="excerpt" class="post-excerpt">{{ post.excerpt }}</p>
  </component>
  <WorkbenchDialog v-if="reading !== null" :title="s3.pathway.posts[reading].title" @close="reading = null">
    <p>{{ s3.pathway.posts[reading].author }} · 阅读摘记</p>
    <p>{{ s3.pathway.posts[reading].excerpt }}</p>
  </WorkbenchDialog>
</template>
