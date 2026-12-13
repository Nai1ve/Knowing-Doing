<script setup lang="ts">
import { referenceGuide, taxBasis, laborBasis, type CareerTrackKey } from '@/data/pathwayConfig'
import WorkbenchDialog from './WorkbenchDialog.vue'
defineProps<{ track: CareerTrackKey }>()
defineEmits<{ close: [] }>()
</script>
<template>
  <WorkbenchDialog title="参考方案" @close="$emit('close')">
    <p class="tutor-card mystic">仅作核对，不会自动回填，复盘将如实标记为『参考解法引导完成』</p>
    <ol>
      <li v-for="step in referenceGuide[track].split('。').filter(Boolean)" :key="step">{{ step }}。</li>
    </ol>
    <p v-if="track !== 'software'">{{ track === 'accounting' ? taxBasis : laborBasis }}</p>
    <button class="btn-primary" @click="$emit('close')">我回去自行动手改</button>
  </WorkbenchDialog>
</template>
<style scoped>
li,
p {
  line-height: 1.65;
  margin-block: 0.5em;
}
</style>
