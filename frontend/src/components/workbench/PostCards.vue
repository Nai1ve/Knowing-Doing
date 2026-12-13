<script setup lang="ts">
import { computed, ref } from 'vue'
import WorkbenchDialog from './WorkbenchDialog.vue'
import { useS3JourneyStore } from '@/stores/s3Journey'
const props = defineProps<{ excerpt?: boolean; highlighted?: number; strip?: boolean }>()
const s3 = useS3JourneyStore()
const reading = ref<number | null>(null)
const expanded = ref(false)
const post = computed(() => s3.pathway.posts[props.highlighted ?? 0])
const selected = computed(() => (reading.value === null ? null : s3.pathway.posts[reading.value]))
</script>
<template>
  <div v-if="strip" class="post-strip">
    <strong>知乎原帖</strong>
    <button class="recommended" :title="post.title" @click="reading = highlighted ?? 0">
      <span>{{ post.author }}</span
      ><b>{{ post.title }}</b
      ><span>{{ post.votes }}</span>
    </button>
    <button :aria-expanded="expanded" @click="expanded = !expanded">
      {{ expanded ? '收起' : '全部 3 篇 ›' }}
    </button>
  </div>
  <div v-if="!strip || expanded" :class="strip ? 'source-grid' : 'source-list'">
    <button
      v-for="(item, i) in s3.pathway.posts"
      :key="item.url"
      class="post-card"
      :class="{ highlighted: highlighted === i }"
      @click="reading = i"
    >
      <span class="post-meta"
        >{{ item.author }}<span class="post-votes">{{ item.votes }}</span></span
      >
      <span class="post-title">{{ item.title }}</span>
      <span v-if="excerpt" class="post-excerpt">{{ item.excerpt }}</span>
    </button>
  </div>
  <WorkbenchDialog v-if="selected" title="知行摘记" @close="reading = null">
    <strong>{{ selected.title }}</strong>
    <p>{{ selected.author }} · {{ selected.votes }}</p>
    <p class="reading-note">{{ selected.excerpt }}</p>
    <a class="btn-secondary" :href="selected.url" target="_blank" rel="noopener noreferrer">在知乎阅读 ↗</a>
  </WorkbenchDialog>
</template>
<style scoped>
.post-strip,
.recommended {
  display: flex;
  align-items: center;
  gap: 12px;
  white-space: nowrap;
  font-size: 14px;
}
.post-strip {
  margin-bottom: 18px;
  padding: 5px 12px;
  border-radius: 12px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
}
.post-strip strong {
  color: var(--accent);
}
.post-strip button {
  padding: 8px 0;
  background: none;
  border: 0;
  color: var(--accent);
  font: inherit;
}
.post-strip .recommended {
  flex: 1;
  min-width: 0;
  color: var(--ink-2);
}
.recommended b,
.recommended span:first-child {
  overflow: hidden;
  text-overflow: ellipsis;
}
.recommended span:first-child {
  max-width: 30%;
  flex-shrink: 0;
}
.recommended b {
  font-weight: 550;
  color: var(--ink);
}
.recommended:hover b {
  color: var(--accent);
}
.source-grid,
.source-list {
  display: grid;
  gap: 10px;
  margin-bottom: 14px;
}
.source-grid {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.post-card {
  text-align: left;
  width: 100%;
}
.post-title,
.post-excerpt {
  display: block;
}
.reading-note {
  line-height: 1.8;
  margin-bottom: 24px;
}
@media (max-width: 700px) {
  .source-grid {
    grid-template-columns: 1fr;
  }
  .post-strip,
  .recommended {
    gap: 6px;
    font-size: 12px;
  }
  .post-strip {
    padding: 3px 6px;
  }
}
</style>
