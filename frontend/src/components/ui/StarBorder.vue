<script setup lang="ts">
import { computed } from 'vue'

export interface StarBorderProps {
  /** Primary bottom starlight color */
  color?: string
  /** Secondary top starlight color */
  altColor?: string
  /** Sweep animation duration (e.g. '4s') */
  speed?: string
  /** Border thickness in px */
  thickness?: number
  /** Outer border radius in px */
  radius?: number
  /** Play a crisp luminous entrance pulse on mount */
  entryBurst?: boolean
  /** Background of inner content surface */
  innerBg?: string
}

const props = withDefaults(defineProps<StarBorderProps>(), {
  color: '#7c3aed',
  altColor: '#f59e0b',
  speed: '4s',
  thickness: 2.5,
  radius: 20,
  entryBurst: true,
  innerBg: 'var(--card-solid)',
})

const rootStyle = computed(() => ({
  '--sb-color': props.color,
  '--sb-color-alt': props.altColor,
  '--sb-speed': props.speed,
  '--sb-thickness': `${props.thickness}px`,
  '--sb-radius': `${props.radius}px`,
  '--sb-inner-bg': props.innerBg,
}))
</script>

<template>
  <div
    class="star-border-shell"
    :class="{ 'star-border-burst': entryBurst }"
    :style="rootStyle"
  >
    <div class="star-border-outer-glow" aria-hidden="true" />
    <div class="star-border-track" aria-hidden="true">
      <div class="star-beam star-beam-bottom" />
      <div class="star-beam star-beam-top" />
      <div class="star-beam-spark star-spark-bottom" />
      <div class="star-beam-spark star-spark-top" />
    </div>
    <div class="star-border-inner">
      <slot />
    </div>
  </div>
</template>

<style scoped>
@keyframes starMovementBottom {
  0% {
    transform: translate(0%, 0%);
    opacity: 1;
  }
  50% {
    opacity: 0.92;
  }
  100% {
    transform: translate(-100%, 0%);
    opacity: 0.35;
  }
}

@keyframes starMovementTop {
  0% {
    transform: translate(0%, 0%);
    opacity: 1;
  }
  50% {
    opacity: 0.92;
  }
  100% {
    transform: translate(100%, 0%);
    opacity: 0.35;
  }
}

@keyframes starEntryPop {
  0% {
    opacity: 0;
    transform: translateY(10px) scale(0.985);
    filter: drop-shadow(0 0 26px color-mix(in srgb, var(--sb-color) 55%, transparent));
  }
  45% {
    opacity: 1;
    transform: translateY(0) scale(1.003);
    filter: drop-shadow(0 0 22px color-mix(in srgb, var(--sb-color-alt) 48%, transparent));
  }
  100% {
    opacity: 1;
    transform: translateY(0) scale(1);
    filter: drop-shadow(0 0 0 transparent);
  }
}

.star-border-shell {
  position: relative;
  display: block;
  border-radius: var(--sb-radius);
  padding: var(--sb-thickness);
  isolation: isolate;
}

.star-border-burst {
  animation: starEntryPop 0.55s cubic-bezier(0.22, 1, 0.36, 1) backwards;
}

/* Soft ambient outer aura echoing the racing star streaks */
.star-border-outer-glow {
  position: absolute;
  inset: -2px;
  border-radius: calc(var(--sb-radius) + 2px);
  background: linear-gradient(
    125deg,
    color-mix(in srgb, var(--sb-color) 32%, transparent) 0%,
    transparent 45%,
    color-mix(in srgb, var(--sb-color-alt) 30%, transparent) 100%
  );
  filter: blur(12px);
  opacity: 0.55;
  pointer-events: none;
  z-index: 0;
}

:root[data-theme='dark'] .star-border-outer-glow {
  opacity: 0.78;
}

/* Clipped track housing the sweeping Star Border beams */
.star-border-track {
  position: absolute;
  inset: 0;
  border-radius: var(--sb-radius);
  overflow: hidden;
  background: color-mix(in srgb, var(--sb-color) 14%, var(--border-soft));
  pointer-events: none;
  z-index: 1;
}

:root[data-theme='dark'] .star-border-track {
  background: color-mix(in srgb, var(--sb-color) 22%, rgba(255, 255, 255, 0.08));
}

.star-beam {
  position: absolute;
  width: 280%;
  height: 62%;
  border-radius: 50%;
  pointer-events: none;
}

.star-beam-bottom {
  bottom: -24%;
  right: -210%;
  background: radial-gradient(
    circle,
    #ffffff 0%,
    var(--sb-color) 14%,
    color-mix(in srgb, var(--sb-color) 45%, transparent) 30%,
    transparent 52%
  );
  animation: starMovementBottom var(--sb-speed) linear infinite alternate;
}

.star-beam-top {
  top: -24%;
  left: -210%;
  background: radial-gradient(
    circle,
    #ffffff 0%,
    var(--sb-color-alt) 14%,
    color-mix(in srgb, var(--sb-color-alt) 45%, transparent) 30%,
    transparent 52%
  );
  animation: starMovementTop var(--sb-speed) linear infinite alternate;
}

/* Secondary fast star spark for crisp React/Vue Bits bright comet head */
.star-beam-spark {
  position: absolute;
  width: 240%;
  height: 46%;
  border-radius: 50%;
  pointer-events: none;
  filter: blur(2px);
}

.star-spark-bottom {
  bottom: -16%;
  right: -190%;
  background: radial-gradient(
    circle,
    #ffffff 0%,
    var(--sb-color-alt) 8%,
    transparent 24%
  );
  animation: starMovementBottom calc(var(--sb-speed) * 0.72) ease-in-out infinite alternate-reverse;
}

.star-spark-top {
  top: -16%;
  left: -190%;
  background: radial-gradient(
    circle,
    #ffffff 0%,
    var(--sb-color) 8%,
    transparent 24%
  );
  animation: starMovementTop calc(var(--sb-speed) * 0.72) ease-in-out infinite alternate-reverse;
}

.star-border-inner {
  position: relative;
  z-index: 2;
  border-radius: calc(var(--sb-radius) - var(--sb-thickness));
  background: var(--sb-inner-bg);
  overflow: hidden;
}

@media (prefers-reduced-motion: reduce) {
  .star-border-burst,
  .star-beam-bottom,
  .star-beam-top,
  .star-spark-bottom,
  .star-spark-top {
    animation: none;
  }
}
</style>
