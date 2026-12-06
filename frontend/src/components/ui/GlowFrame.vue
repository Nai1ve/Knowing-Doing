<script setup lang="ts">
import { computed, ref } from 'vue'

export interface GlowFrameProps {
  /** Color theme for the luminous border */
  tone?: 'violet' | 'indigo' | 'cyan' | 'emerald'
  /** Border radius in px */
  radius?: number
  /** Frame border thickness in px */
  thickness?: number
  /** Stronger ambient glow for primary spotlight business blocks */
  prominent?: boolean
}

const props = withDefaults(defineProps<GlowFrameProps>(), {
  tone: 'violet',
  radius: 20,
  thickness: 2,
  prominent: true,
})

const shellRef = ref<HTMLElement | null>(null)
const isHovered = ref(false)

function updatePointer(event: PointerEvent) {
  const el = shellRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const px = Math.max(0, Math.min(100, ((event.clientX - rect.left) / rect.width) * 100))
  const py = Math.max(0, Math.min(100, ((event.clientY - rect.top) / rect.height) * 100))
  el.style.setProperty('--gf-px', `${px.toFixed(2)}%`)
  el.style.setProperty('--gf-py', `${py.toFixed(2)}%`)
}

function onPointerEnter(event: PointerEvent) {
  isHovered.value = true
  updatePointer(event)
}

function onPointerMove(event: PointerEvent) {
  if (!isHovered.value) isHovered.value = true
  updatePointer(event)
}

function onPointerLeave() {
  isHovered.value = false
}

const rootStyle = computed(() => ({
  '--gf-radius': `${props.radius}px`,
  '--gf-thickness': `${props.thickness}px`,
}))
</script>

<template>
  <div
    ref="shellRef"
    class="glow-frame-shell"
    :class="[
      `gf-tone-${tone}`,
      {
        'gf-hovered': isHovered,
        'gf-prominent': prominent,
      },
    ]"
    :style="rootStyle"
    @pointerenter="onPointerEnter"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
  >
    <!-- Ambient luminous outer halo (zero floating / zero tilt) -->
    <div class="gf-outer-halo" aria-hidden="true" />
    <!-- Rotating luminous border ring -->
    <div class="gf-border-ring" aria-hidden="true" />
    <!-- Pointer-reactive edge sparkle tracking cursor -->
    <div class="gf-edge-sparkle" aria-hidden="true" />

    <!-- Flat stable inner surface with subtle cursor-following specular sheen -->
    <div class="gf-inner">
      <div class="gf-surface-glow" aria-hidden="true" />
      <div class="gf-content">
        <slot />
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes gfBorderSpin {
  0% {
    --holo-spin: 0deg;
  }
  100% {
    --holo-spin: 360deg;
  }
}

.glow-frame-shell {
  --gf-px: 50%;
  --gf-py: 50%;
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: var(--gf-radius);
  padding: var(--gf-thickness);
  isolation: isolate;
}

/* Tone 1: Royal Violet × Prismatic Gold/Cyan (Core Hero / Primary Canvas) */
.gf-tone-violet {
  --gf-grad: conic-gradient(
    from var(--holo-spin),
    #7c3aed 0deg,
    #f59e0b 62deg,
    #ec4899 135deg,
    #4f46e5 205deg,
    #22d3ee 272deg,
    #fbbf24 322deg,
    #7c3aed 360deg
  );
  --gf-spot: rgba(251, 191, 36, 0.96);
  --gf-spot-mid: rgba(139, 92, 246, 0.78);
  --gf-surface-spot: rgba(139, 92, 246, 0.12);
  --gf-shadow-light: 0 16px 36px -10px rgba(76, 29, 149, 0.16), 0 4px 12px -2px rgba(15, 23, 42, 0.06);
  --gf-shadow-dark: 0 20px 44px -8px rgba(0, 0, 0, 0.6), 0 0 28px rgba(124, 58, 237, 0.22);
}

/* Tone 2: Electric Indigo × Cyan (Core Interactive Forms / Workbench) */
.gf-tone-indigo {
  --gf-grad: conic-gradient(
    from var(--holo-spin),
    #4f46e5 0deg,
    #38bdf8 78deg,
    #a5b4fc 145deg,
    #7c3aed 220deg,
    #06b6d4 295deg,
    #4f46e5 360deg
  );
  --gf-spot: rgba(125, 211, 252, 0.98);
  --gf-spot-mid: rgba(99, 102, 241, 0.78);
  --gf-surface-spot: rgba(56, 189, 248, 0.11);
  --gf-shadow-light: 0 14px 32px -10px rgba(37, 99, 235, 0.15), 0 4px 10px -2px rgba(15, 23, 42, 0.05);
  --gf-shadow-dark: 0 18px 40px -8px rgba(0, 0, 0, 0.58), 0 0 24px rgba(56, 189, 248, 0.18);
}

/* Tone 3: Glacial Cyan / Sapphire (Secondary Core Cards) */
.gf-tone-cyan {
  --gf-grad: conic-gradient(
    from var(--holo-spin),
    #0284c7 0deg,
    #38bdf8 80deg,
    #e0f2fe 140deg,
    #6366f1 220deg,
    #0ea5e9 300deg,
    #0284c7 360deg
  );
  --gf-spot: rgba(186, 230, 253, 0.96);
  --gf-spot-mid: rgba(14, 165, 233, 0.72);
  --gf-surface-spot: rgba(14, 165, 233, 0.09);
  --gf-shadow-light: 0 12px 26px -8px rgba(14, 116, 144, 0.13), 0 3px 8px -2px rgba(15, 23, 42, 0.05);
  --gf-shadow-dark: 0 16px 34px -8px rgba(0, 0, 0, 0.52), 0 0 20px rgba(56, 189, 248, 0.15);
}

/* Tone 4: Emerald × Cyan × Gold (Skill Tree Awakening Stage) */
.gf-tone-emerald {
  --gf-grad: conic-gradient(
    from var(--holo-spin),
    #10b981 0deg,
    #38bdf8 82deg,
    #fbbf24 165deg,
    #6366f1 240deg,
    #34d399 312deg,
    #10b981 360deg
  );
  --gf-spot: rgba(110, 231, 183, 0.98);
  --gf-spot-mid: rgba(56, 189, 248, 0.78);
  --gf-surface-spot: rgba(16, 185, 129, 0.11);
  --gf-shadow-light: 0 16px 36px -10px rgba(5, 150, 105, 0.14), 0 4px 10px -2px rgba(15, 23, 42, 0.05);
  --gf-shadow-dark: 0 20px 44px -8px rgba(0, 0, 0, 0.62), 0 0 26px rgba(16, 185, 129, 0.2);
}

.gf-outer-halo {
  position: absolute;
  inset: -2px;
  border-radius: calc(var(--gf-radius) + 2px);
  background: var(--gf-grad);
  filter: blur(13px);
  opacity: 0.16;
  pointer-events: none;
  z-index: 0;
  animation: gfBorderSpin 7s linear infinite;
  transition: opacity 0.24s ease;
}

.gf-prominent .gf-outer-halo {
  opacity: 0.24;
}

.gf-hovered .gf-outer-halo {
  opacity: 0.42;
}

:root[data-theme='dark'] .gf-outer-halo {
  opacity: 0.26;
}

:root[data-theme='dark'] .gf-prominent .gf-outer-halo {
  opacity: 0.36;
}

:root[data-theme='dark'] .gf-hovered .gf-outer-halo {
  opacity: 0.56;
}

.gf-border-ring {
  position: absolute;
  inset: 0;
  border-radius: var(--gf-radius);
  padding: var(--gf-thickness);
  background: var(--gf-grad);
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  opacity: 0.58;
  pointer-events: none;
  z-index: 3;
  animation: gfBorderSpin 7s linear infinite;
  transition: opacity 0.22s ease;
}

.gf-prominent .gf-border-ring {
  opacity: 0.78;
}

.gf-hovered .gf-border-ring {
  opacity: 0.96;
}

.gf-edge-sparkle {
  position: absolute;
  inset: 0;
  border-radius: var(--gf-radius);
  padding: calc(var(--gf-thickness) + 0.6px);
  background: radial-gradient(
    260px circle at var(--gf-px) var(--gf-py),
    rgba(255, 255, 255, 0.98) 0%,
    var(--gf-spot) 28%,
    var(--gf-spot-mid) 56%,
    transparent 78%
  );
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  opacity: 0;
  pointer-events: none;
  z-index: 4;
  transition: opacity 0.2s ease;
}

.gf-hovered .gf-edge-sparkle {
  opacity: 0.95;
}

.gf-inner {
  position: relative;
  z-index: 1;
  flex: 1;
  display: flex;
  flex-direction: column;
  border-radius: calc(var(--gf-radius) - var(--gf-thickness));
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.98) 0%, rgba(247, 250, 255, 0.96) 100%);
  box-shadow: var(--gf-shadow-light);
  overflow: hidden;
}

:root[data-theme='dark'] .gf-inner {
  background: linear-gradient(180deg, rgba(22, 31, 56, 0.96) 0%, rgba(13, 19, 38, 0.98) 100%);
  box-shadow: var(--gf-shadow-dark);
}

.gf-surface-glow {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 1;
  background: radial-gradient(
    360px circle at var(--gf-px) var(--gf-py),
    var(--gf-surface-spot) 0%,
    transparent 68%
  );
  opacity: 0;
  transition: opacity 0.24s ease;
}

.gf-hovered .gf-surface-glow {
  opacity: 1;
}

.gf-content {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
}

@media (prefers-reduced-motion: reduce) {
  .gf-outer-halo,
  .gf-border-ring {
    animation: none;
  }
}
</style>
