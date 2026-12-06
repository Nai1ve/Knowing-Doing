<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

export interface HoloCardProps {
  /** 'article' = cool ice-silver secondary card; 'hero' = radiant violet-gold spotlight card */
  variant?: 'article' | 'hero'
  /** Maximum 3D tilt angle in degrees */
  tiltMax?: number
  /** Scale multiplier while hovered */
  hoverScale?: number
  /** Holographic foil visibility (0 - 1) */
  intensity?: number
  /** Specular glare visibility (0 - 1) */
  glare?: number
  /** Border sparkle / shimmer strength (0 - 1) */
  edgeSparkle?: number
  /** Border radius in px */
  radius?: number
  /** Subtle ambient shimmer/drift when idle */
  idle?: boolean
  /** Dynamic shadow tracking tilt */
  shadow?: boolean
}

const props = withDefaults(defineProps<HoloCardProps>(), {
  variant: 'article',
  tiltMax: undefined,
  hoverScale: undefined,
  intensity: undefined,
  glare: undefined,
  edgeSparkle: undefined,
  radius: undefined,
  idle: undefined,
  shadow: true,
})

const effectiveTiltMax = computed(() => props.tiltMax ?? (props.variant === 'hero' ? 4.5 : 9.5))
const effectiveHoverScale = computed(() => props.hoverScale ?? (props.variant === 'hero' ? 1.012 : 1.028))
const effectiveIntensity = computed(() => props.intensity ?? (props.variant === 'hero' ? 0.85 : 0.48))
const effectiveGlare = computed(() => props.glare ?? (props.variant === 'hero' ? 0.62 : 0.42))
const effectiveEdgeSparkle = computed(() => props.edgeSparkle ?? (props.variant === 'hero' ? 0.96 : 0.56))
const effectiveRadius = computed(() => props.radius ?? (props.variant === 'hero' ? 22 : 16))
const effectiveIdle = computed(() => props.idle ?? props.variant === 'hero')

const cardRef = ref<HTMLElement | null>(null)
const isHovered = ref(false)
const overInteractive = ref(false)
const reducedMotion = ref(false)

// Smoothly interpolated pointer coordinates (0..100%)
let targetPx = 50
let targetPy = 50
let currentPx = 50
let currentPy = 50
let currentHover = 0
let currentTiltWeight = 1
let rafId: number | null = null
let startTime = 0

function applyCssVars() {
  const el = cardRef.value
  if (!el) return

  const nx = (currentPx - 50) / 50 // -1 .. 1
  const ny = (currentPy - 50) / 50 // -1 .. 1
  const maxTilt = reducedMotion.value ? 0 : effectiveTiltMax.value * currentTiltWeight

  const rotY = nx * maxTilt * currentHover
  const rotX = -ny * maxTilt * currentHover
  const scale = reducedMotion.value ? 1 : 1 + (effectiveHoverScale.value - 1) * currentHover * currentTiltWeight
  const angle = Math.atan2(ny, nx) * (180 / Math.PI) + 135
  const distFromCenter = Math.min(1, Math.hypot(nx, ny))

  el.style.setProperty('--holo-px', `${currentPx.toFixed(2)}%`)
  el.style.setProperty('--holo-py', `${currentPy.toFixed(2)}%`)
  el.style.setProperty('--holo-rx', `${rotX.toFixed(2)}deg`)
  el.style.setProperty('--holo-ry', `${rotY.toFixed(2)}deg`)
  el.style.setProperty('--holo-scale', scale.toFixed(4))
  el.style.setProperty('--holo-hover', currentHover.toFixed(3))
  el.style.setProperty('--holo-angle', `${angle.toFixed(1)}deg`)
  el.style.setProperty('--holo-bg-x', `${(50 + nx * 28).toFixed(2)}%`)
  el.style.setProperty('--holo-bg-y', `${(50 + ny * 28).toFixed(2)}%`)
  el.style.setProperty('--holo-edge-boost', (0.35 + distFromCenter * 0.65).toFixed(3))
  el.style.setProperty('--holo-shadow-x', `${(-nx * 14 * currentHover * currentTiltWeight).toFixed(1)}px`)
  el.style.setProperty('--holo-shadow-y', `${(12 - ny * 10 * currentHover * currentTiltWeight).toFixed(1)}px`)
}

function tick(ts: number) {
  if (!startTime) startTime = ts

  if (!isHovered.value && effectiveIdle.value && !reducedMotion.value) {
    const t = (ts - startTime) * 0.00055
    targetPx = 50 + Math.cos(t) * 26
    targetPy = 50 + Math.sin(t * 1.3) * 18
  } else if (!isHovered.value) {
    targetPx = 50
    targetPy = 50
  }

  const targetHover = isHovered.value ? 1 : 0
  const targetTiltWeight = overInteractive.value ? 0 : 1
  currentPx += (targetPx - currentPx) * 0.14
  currentPy += (targetPy - currentPy) * 0.14
  currentHover += (targetHover - currentHover) * 0.14
  currentTiltWeight += (targetTiltWeight - currentTiltWeight) * 0.22

  applyCssVars()

  const settled =
    !isHovered.value &&
    !effectiveIdle.value &&
    Math.abs(currentPx - 50) < 0.08 &&
    Math.abs(currentPy - 50) < 0.08 &&
    currentHover < 0.005

  if (settled) {
    currentPx = 50
    currentPy = 50
    currentHover = 0
    currentTiltWeight = 1
    applyCssVars()
    rafId = null
    return
  }

  rafId = requestAnimationFrame(tick)
}

function ensureLoop() {
  if (rafId === null) {
    rafId = requestAnimationFrame(tick)
  }
}

function checkInteractiveTarget(event: PointerEvent) {
  const target = event.target as HTMLElement | null
  overInteractive.value = Boolean(target?.closest('button, input, select, textarea, [role="button"]'))
}

function onPointerEnter(event: PointerEvent) {
  isHovered.value = true
  checkInteractiveTarget(event)
  updatePointer(event)
  ensureLoop()
}

function onPointerMove(event: PointerEvent) {
  if (!isHovered.value) isHovered.value = true
  checkInteractiveTarget(event)
  updatePointer(event)
  ensureLoop()
}

function onPointerLeave() {
  isHovered.value = false
  overInteractive.value = false
  ensureLoop()
}

function updatePointer(event: PointerEvent) {
  const el = cardRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const x = ((event.clientX - rect.left) / rect.width) * 100
  const y = ((event.clientY - rect.top) / rect.height) * 100
  targetPx = Math.max(0, Math.min(100, x))
  targetPy = Math.max(0, Math.min(100, y))
}

onMounted(() => {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    reducedMotion.value = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  applyCssVars()
  if (effectiveIdle.value && !reducedMotion.value) {
    ensureLoop()
  }
})

onBeforeUnmount(() => {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
})

const rootStyle = computed(() => ({
  '--holo-radius': `${effectiveRadius.value}px`,
  '--holo-intensity': String(effectiveIntensity.value),
  '--holo-glare': String(effectiveGlare.value),
  '--holo-sparkle': String(effectiveEdgeSparkle.value),
}))
</script>

<template>
  <div
    ref="cardRef"
    class="holo-card-shell"
    :class="[
      `holo-variant-${variant}`,
      {
        'holo-hovered': isHovered,
        'holo-idle': effectiveIdle,
        'holo-has-shadow': shadow,
      },
    ]"
    :style="rootStyle"
    @pointerenter="onPointerEnter"
    @pointermove="onPointerMove"
    @pointerleave="onPointerLeave"
  >
    <div class="holo-card-3d">
      <!-- Animated prismatic foil border frame -->
      <div class="holo-border-glow" aria-hidden="true" />
      <div class="holo-border-ring" aria-hidden="true" />
      <div class="holo-edge-sparkle" aria-hidden="true" />

      <!-- Inner surface hosting user content + holographic visual overlays -->
      <div class="holo-card-surface">
        <div class="holo-foil-layer" aria-hidden="true" />
        <div class="holo-glitter-layer" aria-hidden="true" />
        <div class="holo-glare-layer" aria-hidden="true" />

        <div class="holo-card-content">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
@keyframes holoBorderSpin {
  0% {
    --holo-spin: 0deg;
  }
  100% {
    --holo-spin: 360deg;
  }
}

@keyframes holoShimmerPulse {
  0%,
  100% {
    opacity: 0.72;
  }
  50% {
    opacity: 1;
  }
}

.holo-card-shell {
  --holo-px: 50%;
  --holo-py: 50%;
  --holo-rx: 0deg;
  --holo-ry: 0deg;
  --holo-scale: 1;
  --holo-hover: 0;
  --holo-angle: 135deg;
  --holo-bg-x: 50%;
  --holo-bg-y: 50%;
  --holo-edge-boost: 0.45;
  --holo-shadow-x: 0px;
  --holo-shadow-y: 12px;

  position: relative;
  border-radius: var(--holo-radius);
  display: flex;
  flex-direction: column;
}

.holo-card-3d {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  border-radius: var(--holo-radius);
  transform: perspective(1100px) rotateX(var(--holo-rx)) rotateY(var(--holo-ry)) scale(var(--holo-scale));
  will-change: transform;
}

/* =========================================================
   VARIANT 1: ARTICLE (Cool Ice-Silver / Glacial Cyan Foil)
   Secondary intelligence cards — refined, crisp, restrained
   ========================================================= */
.holo-variant-article {
  --hc-frame-width: 1.5px;
  --hc-surface-bg: linear-gradient(155deg, #ffffff 0%, #f6fbff 56%, #ecf5ff 100%);
  --hc-rest-border: rgba(14, 165, 233, 0.24);
  --hc-foil-grad: linear-gradient(
    var(--holo-angle),
    rgba(56, 189, 248, 0) 8%,
    rgba(56, 189, 248, 0.26) 28%,
    rgba(125, 211, 252, 0.34) 44%,
    rgba(165, 180, 252, 0.26) 60%,
    rgba(224, 242, 254, 0.32) 76%,
    rgba(56, 189, 248, 0) 94%
  );
  --hc-border-grad: conic-gradient(
    from var(--holo-spin),
    rgba(148, 163, 184, 0.26) 0deg,
    rgba(56, 189, 248, 0.72) 75deg,
    rgba(224, 242, 254, 0.92) 125deg,
    rgba(99, 102, 241, 0.45) 185deg,
    rgba(148, 163, 184, 0.24) 260deg,
    rgba(56, 189, 248, 0.65) 325deg,
    rgba(148, 163, 184, 0.26) 360deg
  );
  --hc-edge-color: rgba(56, 189, 248, 0.85);
  --hc-edge-secondary: rgba(14, 165, 233, 0.45);
  --hc-glow-color: rgba(14, 165, 233, 0.16);
}

:root[data-theme='dark'] .holo-variant-article {
  --hc-surface-bg: linear-gradient(155deg, rgba(16, 26, 46, 0.96) 0%, rgba(15, 31, 56, 0.96) 58%, rgba(17, 37, 66, 0.95) 100%);
  --hc-rest-border: rgba(56, 189, 248, 0.26);
  --hc-foil-grad: linear-gradient(
    var(--holo-angle),
    rgba(56, 189, 248, 0) 6%,
    rgba(56, 189, 248, 0.26) 30%,
    rgba(186, 230, 253, 0.34) 48%,
    rgba(129, 140, 248, 0.24) 68%,
    rgba(56, 189, 248, 0) 92%
  );
  --hc-glow-color: rgba(56, 189, 248, 0.22);
}

.holo-variant-article.holo-has-shadow .holo-card-3d {
  box-shadow:
    var(--holo-shadow-x) var(--holo-shadow-y) 24px rgba(15, 23, 42, 0.065),
    0 1px 3px rgba(14, 116, 144, 0.06);
}

:root[data-theme='dark'] .holo-variant-article.holo-has-shadow .holo-card-3d {
  box-shadow:
    var(--holo-shadow-x) var(--holo-shadow-y) 30px rgba(0, 0, 0, 0.42),
    0 0 18px rgba(56, 189, 248, 0.08);
}

/* =========================================================
   VARIANT 2: HERO (Radiant Violet × Prismatic Gold Foil)
   Center spotlight card — unmistakable color contrast &
   vivid sparkling holographic border hierarchy
   ========================================================= */
.holo-variant-hero {
  --hc-frame-width: 2.5px;
  --hc-surface-bg:
    radial-gradient(ellipse 520px 260px at 88% 12%, rgba(245, 158, 11, 0.14), transparent 64%),
    radial-gradient(ellipse 460px 280px at 10% 88%, rgba(124, 58, 237, 0.13), transparent 64%),
    linear-gradient(135deg, #fffdf9 0%, #f8f5ff 46%, #f0ebff 100%);
  --hc-rest-border: rgba(124, 58, 237, 0.38);
  --hc-foil-grad: linear-gradient(
    var(--holo-angle),
    rgba(139, 92, 246, 0) 4%,
    rgba(139, 92, 246, 0.24) 20%,
    rgba(245, 158, 11, 0.28) 38%,
    rgba(236, 72, 153, 0.22) 52%,
    rgba(6, 182, 212, 0.24) 68%,
    rgba(251, 191, 36, 0.26) 84%,
    rgba(139, 92, 246, 0) 96%
  );
  --hc-border-grad: conic-gradient(
    from var(--holo-spin),
    #7c3aed 0deg,
    #f59e0b 55deg,
    #fef08a 82deg,
    #ec4899 130deg,
    #6366f1 195deg,
    #22d3ee 250deg,
    #fbbf24 305deg,
    #7c3aed 360deg
  );
  --hc-edge-color: rgba(251, 191, 36, 0.98);
  --hc-edge-secondary: rgba(139, 92, 246, 0.82);
  --hc-glow-color: rgba(124, 58, 237, 0.26);
}

:root[data-theme='dark'] .holo-variant-hero {
  --hc-surface-bg:
    radial-gradient(ellipse 560px 260px at 88% 15%, rgba(251, 191, 36, 0.16), transparent 64%),
    radial-gradient(ellipse 500px 280px at 10% 88%, rgba(139, 92, 246, 0.24), transparent 64%),
    linear-gradient(135deg, #130f2b 0%, #1d1542 52%, #181e40 100%);
  --hc-rest-border: rgba(167, 139, 250, 0.44);
  --hc-foil-grad: linear-gradient(
    var(--holo-angle),
    rgba(139, 92, 246, 0) 4%,
    rgba(167, 139, 250, 0.28) 22%,
    rgba(251, 191, 36, 0.3) 40%,
    rgba(244, 114, 182, 0.26) 56%,
    rgba(34, 211, 238, 0.26) 74%,
    rgba(167, 139, 250, 0) 96%
  );
  --hc-glow-color: rgba(167, 139, 250, 0.38);
}

.holo-variant-hero.holo-has-shadow .holo-card-3d {
  box-shadow:
    var(--holo-shadow-x) var(--holo-shadow-y) 42px rgba(76, 29, 149, 0.14),
    0 0 28px rgba(245, 158, 11, 0.14),
    0 2px 6px rgba(15, 23, 42, 0.05);
}

:root[data-theme='dark'] .holo-variant-hero.holo-has-shadow .holo-card-3d {
  box-shadow:
    var(--holo-shadow-x) var(--holo-shadow-y) 48px rgba(0, 0, 0, 0.56),
    0 0 36px rgba(139, 92, 246, 0.28),
    0 0 18px rgba(251, 191, 36, 0.16);
}

/* =========================================================
   LAYER 1: OUTER LUMINOUS HALO (Pronounced on Hero)
   ========================================================= */
.holo-border-glow {
  position: absolute;
  inset: -2px;
  border-radius: calc(var(--holo-radius) + 2px);
  background: var(--hc-border-grad);
  pointer-events: none;
  z-index: 0;
  animation: holoBorderSpin 7s linear infinite;
}

.holo-variant-article .holo-border-glow {
  filter: blur(8px);
  opacity: calc(0.04 + var(--holo-hover) * 0.26);
  transition: opacity 0.22s ease;
}

.holo-variant-hero .holo-border-glow {
  inset: -3px;
  border-radius: calc(var(--holo-radius) + 3px);
  filter: blur(14px);
  opacity: calc(0.32 + var(--holo-hover) * 0.34);
  animation:
    holoBorderSpin 5.5s linear infinite,
    holoShimmerPulse 3.6s ease-in-out infinite;
}

/* =========================================================
   LAYER 2: SHARP PRISMATIC FOIL BORDER RING
   ========================================================= */
.holo-border-ring {
  position: absolute;
  inset: 0;
  border-radius: var(--holo-radius);
  padding: var(--hc-frame-width);
  background: var(--hc-border-grad);
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
  z-index: 3;
  animation: holoBorderSpin 7s linear infinite;
}

.holo-variant-article .holo-border-ring {
  opacity: calc(0.34 + var(--holo-hover) * 0.62);
}

.holo-variant-hero .holo-border-ring {
  opacity: calc(0.86 + var(--holo-hover) * 0.14);
  animation: holoBorderSpin 4.8s linear infinite;
}

/* =========================================================
   LAYER 3: POINTER-REACTIVE EDGE SPARKLE (border hot-spot)
   ========================================================= */
.holo-edge-sparkle {
  position: absolute;
  inset: 0;
  border-radius: var(--holo-radius);
  padding: calc(var(--hc-frame-width) + 0.5px);
  background:
    radial-gradient(
      260px circle at var(--holo-px) var(--holo-py),
      rgba(255, 255, 255, 0.98) 0%,
      var(--hc-edge-color) 28%,
      var(--hc-edge-secondary) 54%,
      transparent 76%
    );
  -webkit-mask:
    linear-gradient(#fff 0 0) content-box,
    linear-gradient(#fff 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
  z-index: 4;
}

.holo-variant-article .holo-edge-sparkle {
  opacity: calc(var(--holo-hover) * var(--holo-sparkle) * var(--holo-edge-boost));
}

.holo-variant-hero .holo-edge-sparkle {
  opacity: calc((0.46 + var(--holo-hover) * 0.54) * var(--holo-sparkle));
  filter: drop-shadow(0 0 6px rgba(251, 191, 36, 0.6));
}

/* =========================================================
   INNER CARD SURFACE & HOLOGRAPHIC SHADER OVERLAYS
   ========================================================= */
.holo-card-surface {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  margin: var(--hc-frame-width);
  border-radius: calc(var(--holo-radius) - var(--hc-frame-width));
  background: var(--hc-surface-bg);
  border: 1px solid var(--hc-rest-border);
  overflow: hidden;
  z-index: 1;
}

.holo-variant-hero .holo-card-surface {
  border-color: rgba(255, 255, 255, 0.65);
}

:root[data-theme='dark'] .holo-variant-hero .holo-card-surface {
  border-color: rgba(255, 255, 255, 0.12);
}

/* Holographic iridescent rainbow foil sweep */
.holo-foil-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 2;
  background-image: var(--hc-foil-grad);
  background-size: 220% 220%;
  background-position: var(--holo-bg-x) var(--holo-bg-y);
  mix-blend-mode: normal;
  opacity: calc((0.2 + var(--holo-hover) * 0.68) * var(--holo-intensity));
  transition: opacity 0.2s ease;
}

.holo-variant-hero .holo-foil-layer {
  mix-blend-mode: normal;
  opacity: calc((0.26 + var(--holo-hover) * 0.52) * var(--holo-intensity));
}

:root[data-theme='dark'] .holo-foil-layer {
  mix-blend-mode: screen;
  opacity: calc((0.18 + var(--holo-hover) * 0.58) * var(--holo-intensity));
}

/* Fine metallic starburst / glitter micro-speckle texture */
.holo-glitter-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 2;
  background-image:
    radial-gradient(circle at 18% 24%, rgba(255, 255, 255, 0.9) 0.7px, transparent 1.6px),
    radial-gradient(circle at 76% 18%, rgba(254, 240, 138, 0.92) 0.8px, transparent 1.8px),
    radial-gradient(circle at 42% 68%, rgba(165, 243, 252, 0.88) 0.7px, transparent 1.7px),
    radial-gradient(circle at 86% 74%, rgba(244, 114, 182, 0.85) 0.8px, transparent 1.8px),
    repeating-linear-gradient(
      115deg,
      rgba(255, 255, 255, 0) 0px,
      rgba(255, 255, 255, 0.18) 2px,
      rgba(255, 255, 255, 0) 5px,
      rgba(255, 255, 255, 0) 13px
    );
  background-size: 96px 96px, 120px 120px, 110px 110px, 130px 130px, 240% 240%;
  background-position: var(--holo-bg-x) var(--holo-bg-y);
  mask-image: radial-gradient(320px circle at var(--holo-px) var(--holo-py), #000 0%, rgba(0, 0, 0, 0.35) 55%, transparent 86%);
  -webkit-mask-image: radial-gradient(320px circle at var(--holo-px) var(--holo-py), #000 0%, rgba(0, 0, 0, 0.35) 55%, transparent 86%);
  opacity: calc(var(--holo-hover) * var(--holo-intensity) * 0.75);
}

.holo-variant-hero .holo-glitter-layer {
  opacity: calc((0.26 + var(--holo-hover) * 0.74) * var(--holo-intensity));
}

/* Specular spotlight glare following pointer */
.holo-glare-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 3;
  background: radial-gradient(
    360px circle at var(--holo-px) var(--holo-py),
    rgba(255, 255, 255, 0.56) 0%,
    rgba(255, 255, 255, 0.16) 34%,
    transparent 70%
  );
  opacity: calc(var(--holo-hover) * var(--holo-glare));
  mix-blend-mode: overlay;
}

:root[data-theme='dark'] .holo-glare-layer {
  background: radial-gradient(
    380px circle at var(--holo-px) var(--holo-py),
    rgba(255, 255, 255, 0.24) 0%,
    rgba(196, 181, 253, 0.1) 36%,
    transparent 72%
  );
  mix-blend-mode: screen;
}

.holo-card-content {
  position: relative;
  z-index: 5;
  flex: 1;
  display: flex;
  flex-direction: column;
}

@media (prefers-reduced-motion: reduce) {
  .holo-border-glow,
  .holo-border-ring {
    animation: none;
  }
  .holo-card-3d {
    transform: none;
  }
}
</style>
