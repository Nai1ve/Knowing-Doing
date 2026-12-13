<script setup lang="ts">
defineProps<{ passed: boolean; busy: boolean; status: string }>()
defineEmits<{ run: []; posts: [] }>()
</script>
<template>
  <div class="dock-wrap">
    <div class="dock">
      <div class="dock-status" aria-live="polite">
        <span class="dock-light" :class="{ ok: passed }"></span>{{ status }}
      </div>
      <div class="dock-actions">
        <button class="dock-ghost" @click="$emit('posts')">知乎原帖</button>
        <button class="dock-cta" :disabled="busy" :class="{ ok: passed }" @click="$emit('run')">
          {{ busy ? '核验中…' : passed ? '沉淀复盘 · 回馈知乎 →' : '运行核验' }}
        </button>
      </div>
    </div>
  </div>
</template>
