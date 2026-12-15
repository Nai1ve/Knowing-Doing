<script setup lang="ts">
defineProps<{
  passed: boolean
  busy: boolean
  status: string
  accounting: boolean
  retry: boolean
  unread: boolean
  open: boolean
}>()
defineEmits<{ run: []; mentor: [] }>()
</script>
<template>
  <div class="dock-wrap">
    <div class="dock">
      <div class="dock-status" aria-live="polite">
        <span class="dock-light" :class="{ ok: passed, warn: unread }"></span>{{ status }}
      </div>
      <div class="dock-actions">
        <button
          class="dock-ghost"
          :aria-expanded="open"
          aria-controls="mentor-drawer"
          @click="$emit('mentor')"
        >
          {{ open ? '收起导师' : '问导师' }} <span v-if="unread && !open" aria-label="新提示" class="unread">●</span>
        </button>
        <button class="dock-cta" :disabled="busy" :class="{ ok: passed }" @click="$emit('run')">
          {{
            busy
              ? '核验中…'
              : passed
                ? '沉淀复盘'
                : accounting
                  ? retry
                    ? '重新核验'
                    : '核验凭证'
                  : '运行核验'
          }}
        </button>
      </div>
    </div>
  </div>
</template>
<style scoped>
.unread {
  color: #fbbf24;
}
</style>
