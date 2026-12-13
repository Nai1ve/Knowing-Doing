<script setup lang="ts">
import { onMounted, ref } from 'vue'
defineProps<{ title: string }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
onMounted(() => {
  if (dialog.value?.showModal) dialog.value.showModal()
  else dialog.value?.setAttribute('open', '')
})
</script>
<template>
  <dialog ref="dialog" class="work-dialog" :aria-label="title" @cancel.prevent="emit('close')">
    <header>
      <slot name="heading"
        ><h3>{{ title }}</h3></slot
      >
      <button class="btn-secondary" aria-label="关闭" @click="emit('close')">关闭</button>
    </header>
    <slot />
  </dialog>
</template>
<style scoped>
.work-dialog {
  box-sizing: border-box;
  width: min(560px, 94vw);
  max-height: 85dvh;
  margin: auto;
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 20px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: var(--shadow-lg);
  overflow: auto;
}
.work-dialog::backdrop {
  background: rgb(18 26 35 / 0.48);
}
header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
h3 {
  margin: 0;
}
</style>
