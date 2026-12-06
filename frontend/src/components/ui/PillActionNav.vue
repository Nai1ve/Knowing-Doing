<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

export interface PillActionItem {
  id: string
  label: string
  /** Primary pill gets bold luminous violet-indigo styling; ghost pills get sleek glass pill styling */
  tone?: 'primary' | 'secondary'
  /** Star Border color flashed on click */
  starColor?: string
  starAltColor?: string
}

const props = defineProps<{
  items: PillActionItem[]
}>()

const emit = defineEmits<{
  (e: 'select', id: string): void
}>()

const containerRef = ref<HTMLElement | null>(null)
const buttonRefs = new Map<string, HTMLButtonElement>()
const activeId = ref<string>(props.items[0]?.id ?? '')
const hoveredId = ref<string | null>(null)
const burstingId = ref<string | null>(null)

const dotStyle = ref<{ left: string; top: string; opacity: string }>({
  left: '0px',
  top: '0px',
  opacity: '0',
})

let clickTimer: ReturnType<typeof setTimeout> | null = null

function setButtonRef(id: string, el: unknown) {
  if (el instanceof HTMLButtonElement) {
    buttonRefs.set(id, el)
  } else {
    buttonRefs.delete(id)
  }
}

function updateDotPosition(targetId: string | null) {
  const container = containerRef.value
  if (!container || !targetId) {
    dotStyle.value = { ...dotStyle.value, opacity: '0' }
    return
  }
  const btn = buttonRefs.get(targetId)
  if (!btn) return

  const cRect = container.getBoundingClientRect()
  const bRect = btn.getBoundingClientRect()
  const centerX = bRect.left - cRect.left + bRect.width / 2
  const bottomY = bRect.top - cRect.top + bRect.height - 5

  dotStyle.value = {
    left: `${centerX.toFixed(1)}px`,
    top: `${bottomY.toFixed(1)}px`,
    opacity: '1',
  }
}

function handleEnter(id: string) {
  hoveredId.value = id
  updateDotPosition(id)
}

function handleLeave() {
  hoveredId.value = null
  updateDotPosition(activeId.value)
}

function handleFocus(id: string) {
  hoveredId.value = id
  updateDotPosition(id)
}

function handleBlur() {
  hoveredId.value = null
  updateDotPosition(activeId.value)
}

function handleClick(id: string) {
  activeId.value = id
  burstingId.value = id
  updateDotPosition(id)

  if (clickTimer) clearTimeout(clickTimer)
  clickTimer = setTimeout(() => {
    burstingId.value = null
    emit('select', id)
  }, 190)
}

function handleResize() {
  updateDotPosition(hoveredId.value ?? activeId.value)
}

onMounted(() => {
  void nextTick(() => {
    updateDotPosition(activeId.value)
  })
  window.addEventListener('resize', handleResize)
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  if (clickTimer) clearTimeout(clickTimer)
})
</script>

<template>
  <div
    ref="containerRef"
    class="pill-action-nav"
    role="group"
    aria-label="挑战快捷操作"
    @mouseleave="handleLeave"
  >
    <button
      v-for="item in items"
      :key="item.id"
      :ref="(el) => setButtonRef(item.id, el)"
      type="button"
      :aria-label="item.label"
      class="pill-nav-btn"
      :class="[
        item.tone === 'primary' ? 'pill-tone-primary' : 'pill-tone-secondary',
        {
          'is-hovered': hoveredId === item.id,
          'is-active': activeId === item.id,
          'is-bursting': burstingId === item.id,
        },
      ]"
      :style="{
        '--pill-star-a': item.starColor ?? '#7c3aed',
        '--pill-star-b': item.starAltColor ?? '#f59e0b',
      }"
      @pointerenter="handleEnter(item.id)"
      @mouseenter="handleEnter(item.id)"
      @focus="handleFocus(item.id)"
      @blur="handleBlur"
      @click="handleClick(item.id)"
    >
      <!-- Click-triggered Star Border ignition rim -->
      <span class="pill-star-rim" aria-hidden="true">
        <span class="pill-star-beam pill-star-bottom" />
        <span class="pill-star-beam pill-star-top" />
      </span>

      <!-- Inner pill surface with Vue Bits rising circle fill -->
      <span class="pill-surface">
        <span class="pill-hover-circle" aria-hidden="true" />
        <span class="pill-label-stack">
          <span class="pill-label">{{ item.label }}</span>
          <span class="pill-label-hover" aria-hidden="true">{{ item.label }}</span>
        </span>
      </span>
    </button>

    <!-- Vue Bits signature sliding active/hover dot -->
    <span
      class="pill-sliding-dot"
      :class="{
        'dot-on-primary':
          (hoveredId ?? activeId) === items.find((i) => i.tone === 'primary')?.id &&
          hoveredId !== items.find((i) => i.tone === 'primary')?.id,
        'dot-hovered': Boolean(hoveredId),
      }"
      :style="dotStyle"
      aria-hidden="true"
    />
  </div>
</template>

<style scoped>
@keyframes pillStarBottom {
  0% {
    transform: translateX(0%);
    opacity: 1;
  }
  100% {
    transform: translateX(-100%);
    opacity: 0.4;
  }
}

@keyframes pillStarTop {
  0% {
    transform: translateX(0%);
    opacity: 1;
  }
  100% {
    transform: translateX(100%);
    opacity: 0.4;
  }
}

.pill-action-nav {
  position: relative;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border-radius: 26px;
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.88) 0%, rgba(242, 238, 255, 0.82) 100%);
  border: 1px solid rgba(124, 58, 237, 0.22);
  border-top-color: rgba(255, 255, 255, 0.96);
  border-bottom-color: rgba(124, 58, 237, 0.28);
  box-shadow:
    0 14px 30px -8px rgba(76, 29, 149, 0.16),
    0 4px 10px -2px rgba(15, 23, 42, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.96),
    inset 0 -2px 0 rgba(124, 58, 237, 0.07);
}

:root[data-theme='dark'] .pill-action-nav {
  background: linear-gradient(180deg, rgba(31, 36, 76, 0.86) 0%, rgba(16, 20, 46, 0.94) 100%);
  border-color: rgba(167, 139, 250, 0.28);
  border-top-color: rgba(216, 180, 254, 0.42);
  border-bottom-color: rgba(0, 0, 0, 0.72);
  box-shadow:
    0 18px 36px -6px rgba(0, 0, 0, 0.62),
    0 5px 14px rgba(0, 0, 0, 0.42),
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    inset 0 -2px 0 rgba(0, 0, 0, 0.45);
}

.pill-nav-btn {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: none;
  background: transparent;
  border-radius: 999px;
  cursor: pointer;
  outline: none;
  isolation: isolate;
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.pill-nav-btn:hover,
.pill-nav-btn:focus-visible {
  transform: translateY(-1px);
}

.pill-nav-btn:active {
  transform: translateY(0) scale(0.975);
}

.pill-nav-btn:focus-visible {
  box-shadow: 0 0 0 3px rgba(124, 58, 237, 0.32);
}

/* Star Border ignition rim (lights up subtly on hover and bursts brightly on click) */
.pill-star-rim {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.pill-nav-btn.is-hovered .pill-star-rim {
  opacity: 0.55;
}

.pill-nav-btn.is-bursting .pill-star-rim {
  opacity: 1;
  box-shadow:
    0 0 18px color-mix(in srgb, var(--pill-star-a) 72%, transparent),
    0 0 28px color-mix(in srgb, var(--pill-star-b) 55%, transparent);
}

.pill-star-beam {
  position: absolute;
  width: 260%;
  height: 75%;
  border-radius: 50%;
}

.pill-star-bottom {
  bottom: -35%;
  right: -195%;
  background: radial-gradient(circle, #ffffff 0%, var(--pill-star-a) 18%, transparent 52%);
  animation: pillStarBottom 2.2s linear infinite alternate;
}

.pill-star-top {
  top: -35%;
  left: -195%;
  background: radial-gradient(circle, #ffffff 0%, var(--pill-star-b) 18%, transparent 52%);
  animation: pillStarTop 2.2s linear infinite alternate;
}

.pill-nav-btn.is-bursting .pill-star-bottom,
.pill-nav-btn.is-bursting .pill-star-top {
  animation-duration: 0.42s;
}

/* Inner pill surface */
.pill-surface {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 999px;
  white-space: nowrap;
  transition: border-color 0.25s ease, box-shadow 0.25s ease;
}

/* Primary Pill: Bold Royal Violet-Indigo resting -> Pearl-Gold Luminous Rising Fill on Hover */
.pill-tone-primary .pill-surface {
  padding: 11px 22px;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.01em;
  background: linear-gradient(135deg, #6d28d9 0%, #4f46e5 54%, #2563eb 100%);
  color: #ffffff;
  border: 1px solid rgba(255, 255, 255, 0.24);
  box-shadow:
    0 8px 20px rgba(109, 40, 217, 0.34),
    0 2px 6px rgba(37, 99, 235, 0.22);
}

.pill-tone-primary .pill-hover-circle {
  background: linear-gradient(135deg, #fffdf5 0%, #fef3c7 52%, #ede9fe 100%);
}

.pill-tone-primary .pill-label-hover {
  color: #4c1d95;
}

.pill-tone-primary.is-hovered .pill-surface {
  border-color: rgba(245, 158, 11, 0.65);
  box-shadow:
    0 10px 24px rgba(109, 40, 217, 0.26),
    0 0 18px rgba(245, 158, 11, 0.3);
}

/* Secondary Pills: Clean Glass Pill resting -> Vibrant Royal-Violet Rising Fill on Hover */
.pill-tone-secondary .pill-surface {
  padding: 10px 17px;
  font-size: 13px;
  font-weight: 600;
  background: rgba(255, 255, 255, 0.9);
  color: var(--ink);
  border: 1px solid rgba(124, 58, 237, 0.22);
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
}

:root[data-theme='dark'] .pill-tone-secondary .pill-surface {
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink);
  border-color: rgba(167, 139, 250, 0.28);
}

.pill-tone-secondary .pill-hover-circle {
  background: linear-gradient(135deg, #6d28d9 0%, #4f46e5 60%, #0284c7 100%);
}

.pill-tone-secondary .pill-label-hover {
  color: #ffffff;
}

.pill-tone-secondary.is-hovered .pill-surface {
  border-color: rgba(124, 58, 237, 0.55);
  box-shadow: 0 8px 20px rgba(79, 70, 229, 0.26);
}

/* Vue Bits Pill Nav signature rising circle fill */
.pill-hover-circle {
  position: absolute;
  left: 50%;
  bottom: 0;
  width: 155%;
  aspect-ratio: 1 / 1;
  border-radius: 50%;
  pointer-events: none;
  z-index: 1;
  transform: translate(-50%, 66%) scale(0.04);
  transform-origin: 50% 82%;
  opacity: 0;
  transition:
    transform 0.44s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.2s ease;
}

.pill-nav-btn:hover .pill-hover-circle,
.pill-nav-btn:focus-visible .pill-hover-circle,
.pill-nav-btn.is-hovered .pill-hover-circle {
  transform: translate(-50%, 22%) scale(1.18);
  opacity: 1;
}

/* Vue Bits Pill Nav signature vertical rolling label */
.pill-label-stack {
  position: relative;
  z-index: 2;
  display: inline-grid;
  align-items: center;
  justify-items: center;
  overflow: hidden;
  line-height: 1.35;
}

.pill-label,
.pill-label-hover {
  grid-area: 1 / 1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  will-change: transform, opacity;
  transition:
    transform 0.38s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.28s ease;
}

.pill-label {
  transform: translateY(0%);
  opacity: 1;
}

.pill-label-hover {
  transform: translateY(135%);
  opacity: 0;
}

.pill-nav-btn:hover .pill-label,
.pill-nav-btn:focus-visible .pill-label,
.pill-nav-btn.is-hovered .pill-label {
  transform: translateY(-135%);
  opacity: 0;
}

.pill-nav-btn:hover .pill-label-hover,
.pill-nav-btn:focus-visible .pill-label-hover,
.pill-nav-btn.is-hovered .pill-label-hover {
  transform: translateY(0%);
  opacity: 1;
}

/* Sliding Active / Hover Indicator Dot */
.pill-sliding-dot {
  position: absolute;
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: #6d28d9;
  box-shadow: 0 0 8px rgba(109, 40, 217, 0.75);
  pointer-events: none;
  z-index: 4;
  transform: translate(-50%, -50%);
  transition:
    left 0.36s cubic-bezier(0.34, 1.45, 0.64, 1),
    top 0.36s cubic-bezier(0.34, 1.45, 0.64, 1),
    background-color 0.24s ease,
    box-shadow 0.24s ease,
    opacity 0.2s ease;
}

.pill-sliding-dot.dot-on-primary {
  background: #fef08a;
  box-shadow: 0 0 10px rgba(254, 240, 138, 0.95);
}

.pill-sliding-dot.dot-hovered {
  background: #f59e0b;
  box-shadow: 0 0 10px rgba(245, 158, 11, 0.95);
}

@media (prefers-reduced-motion: reduce) {
  .pill-hover-circle,
  .pill-label,
  .pill-label-hover,
  .pill-sliding-dot,
  .pill-star-bottom,
  .pill-star-top {
    transition: none;
    animation: none;
  }
}
</style>
