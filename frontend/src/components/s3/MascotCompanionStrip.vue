<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type MascotMood = 'ok' | 'editing' | 'warn' | 'pass'

const STORAGE_KEY = 'zhixing-mascot-collapsed'

const props = withDefaults(
  defineProps<{
    mood?: MascotMood
    speaking?: boolean
    stageBadge?: string
    sensorText?: string
    typingPulse?: number
    active?: boolean
  }>(),
  {
    mood: 'ok',
    speaking: false,
    stageBadge: '就绪',
    sensorText: '等待运行验证或提问',
    typingPulse: 0,
    active: true,
  },
)

const stageRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const collapsed = ref(false)
const pokeTip = ref<string | null>(null)

const POKE_LINES = [
  '正在实时盯着压测指标，随时可以提问',
  '写完按 ⌘/Ctrl+Enter 可直接运行验证',
  '注意异步并发窗口与 finally 异常清理',
  '卡壳时可点下方按钮插入留空骨架',
]

let pokeIndex = 0
let pokeTipTimer: ReturnType<typeof setTimeout> | null = null
let rafId: number | null = null
let reducedMotion = false
let targetYaw = 0
let targetPitch = 0
let yaw = 0
let pitch = 0
let pokeEnergy = 0
let shakeEnergy = 0
let typingFocusTimer = 0
let winkTimer = 0
let nextBlinkAt = 2.6
let blinkProgress = 0
let lastTs = 0

const badgeTone = computed(() => {
  if (props.mood === 'warn') return 'amber'
  if (props.mood === 'pass') return 'green'
  return 'blue'
})

const dotTone = computed(() => {
  if (props.mood === 'warn') return 'amber'
  if (props.mood === 'editing') return 'blue'
  return 'green'
})

function showTransientTip(text: string, durationMs = 2400) {
  pokeTip.value = text
  if (pokeTipTimer) clearTimeout(pokeTipTimer)
  pokeTipTimer = setTimeout(() => {
    pokeTip.value = null
  }, durationMs)
}

function toggleCollapsed() {
  collapsed.value = !collapsed.value
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, collapsed.value ? '1' : '0')
    }
  } catch {
    // ignore storage errors in restricted environments
  }
}

function handlePoke() {
  pokeEnergy = 1
  winkTimer = 0.72
  showTransientTip(POKE_LINES[pokeIndex % POKE_LINES.length] ?? POKE_LINES[0] ?? '')
  pokeIndex += 1
}

function handlePointerMove(e: PointerEvent) {
  if (collapsed.value) return
  const el = stageRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const cx = rect.left + rect.width * 0.5
  const cy = rect.top + rect.height * 0.5
  const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / 360))
  const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / 280))
  targetYaw = nx * 0.42
  targetPitch = ny * 0.28
}

function getMoodPalette(mood: MascotMood) {
  if (mood === 'pass') {
    return { eye: '#34d399', glow: 'rgba(52, 211, 153, 0.85)', ring: '#34d399' }
  }
  if (mood === 'warn') {
    return { eye: '#fbbf24', glow: 'rgba(251, 191, 36, 0.85)', ring: '#fbbf24' }
  }
  if (mood === 'editing') {
    return { eye: '#a78bfa', glow: 'rgba(167, 139, 250, 0.88)', ring: '#a78bfa' }
  }
  return { eye: '#7dd3fc', glow: 'rgba(56, 189, 248, 0.88)', ring: '#7dd3fc' }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

function renderFrame(ts: number) {
  const canvas = canvasRef.value
  if (!canvas || collapsed.value || !props.active) {
    rafId = null
    return
  }
  const ctx = canvas.getContext?.('2d')
  if (!ctx) {
    rafId = null
    return
  }

  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
  const size = 74
  if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
    canvas.width = Math.round(size * dpr)
    canvas.height = Math.round(size * dpr)
  }

  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016
  lastTs = ts
  const t = ts * 0.001

  const idleYaw = reducedMotion ? 0 : Math.sin(t * 0.8) * 0.08
  const idlePitch = reducedMotion ? 0 : Math.cos(t * 1.0) * 0.04
  const pokeWiggle = pokeEnergy > 0.001 ? Math.sin(t * 26) * 0.22 * pokeEnergy : 0
  const warnShake = shakeEnergy > 0.001 ? Math.sin(t * 30) * 0.26 * shakeEnergy : 0
  const typingBiasYaw = typingFocusTimer > 0 ? -0.24 : 0
  const typingBiasPitch = typingFocusTimer > 0 ? 0.08 : 0

  const desiredYaw =
    typingFocusTimer > 0 ? typingBiasYaw + warnShake : targetYaw + idleYaw + pokeWiggle + warnShake
  const desiredPitch = typingFocusTimer > 0 ? typingBiasPitch : targetPitch + idlePitch

  yaw += (desiredYaw - yaw) * 0.11
  pitch += (desiredPitch - pitch) * 0.11

  if (pokeEnergy > 0) pokeEnergy = Math.max(0, pokeEnergy - dt * 1.7)
  if (shakeEnergy > 0) shakeEnergy = Math.max(0, shakeEnergy - dt * 2.1)
  if (typingFocusTimer > 0) typingFocusTimer = Math.max(0, typingFocusTimer - dt)
  if (winkTimer > 0) winkTimer = Math.max(0, winkTimer - dt)

  if (t >= nextBlinkAt && winkTimer <= 0) {
    blinkProgress += dt * 9.5
    if (blinkProgress >= Math.PI) {
      blinkProgress = 0
      nextBlinkAt = t + 2.8 + Math.random() * 2.6
    }
  }
  const blinkClose = blinkProgress > 0 ? Math.sin(blinkProgress) : 0

  const pal = getMoodPalette(props.mood)
  const cx = size * 0.5
  const floatY = reducedMotion ? 0 : Math.sin(t * 2.2) * 2.1
  const hopY = -Math.sin(pokeEnergy * Math.PI) * 5.5
  const cy = 36 + floatY + hopY

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, size, size)

  // Ambient glow
  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 34)
  glow.addColorStop(0, pal.glow.replace('0.88', '0.24').replace('0.85', '0.24'))
  glow.addColorStop(1, 'rgba(56, 189, 248, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, size, size)

  // Back orbital halo ring
  ctx.save()
  ctx.translate(cx, cy + 5)
  ctx.rotate(-0.22 + Math.sin(t * 0.9) * 0.04)
  ctx.beginPath()
  ctx.ellipse(0, 0, 29, 8.5, 0, Math.PI, Math.PI * 2)
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.36)'
  ctx.lineWidth = 1.3
  ctx.stroke()
  ctx.restore()

  // Porcelain body capsule
  const bodyGrad = ctx.createRadialGradient(cx - 3, cy + 16, 2, cx, cy + 22, 16)
  bodyGrad.addColorStop(0, '#ffffff')
  bodyGrad.addColorStop(0.65, '#dbeafe')
  bodyGrad.addColorStop(1, '#94a3b8')
  ctx.fillStyle = bodyGrad
  ctx.beginPath()
  ctx.ellipse(cx, cy + 23, 12.5, 9.5, 0, 0, Math.PI * 2)
  ctx.fill()

  // Side floating pods
  const waveL = props.mood === 'pass' ? -4 + Math.sin(t * 7) * 2 : Math.sin(t * 2.4) * 1.6
  const waveR = props.mood === 'pass' ? -4 + Math.cos(t * 7) * 2 : Math.cos(t * 2.4) * 1.6
  ctx.fillStyle = '#e2e8f0'
  ctx.beginPath()
  ctx.ellipse(cx - 15, cy + 19 + waveL, 3.6, 5.2, 0.4, 0, Math.PI * 2)
  ctx.fill()
  ctx.beginPath()
  ctx.ellipse(cx + 15, cy + 19 + waveR, 3.6, 5.2, -0.4, 0, Math.PI * 2)
  ctx.fill()

  // Glossy porcelain head sphere
  const headY = cy - 4
  const headGrad = ctx.createRadialGradient(cx - 7, headY - 10, 2.5, cx, headY, 23)
  headGrad.addColorStop(0, '#ffffff')
  headGrad.addColorStop(0.55, '#f1f5f9')
  headGrad.addColorStop(0.88, '#cbd5e1')
  headGrad.addColorStop(1, '#64748b')
  ctx.fillStyle = headGrad
  ctx.beginPath()
  ctx.ellipse(cx, headY, 20.5, 18.2, 0, 0, Math.PI * 2)
  ctx.fill()

  // Ear pods
  ctx.fillStyle = pal.eye
  drawRoundedRect(ctx, cx - 22.8, headY - 4.5, 3, 9, 1.5)
  ctx.fill()
  drawRoundedRect(ctx, cx + 19.8, headY - 4.5, 3, 9, 1.5)
  ctx.fill()

  // Curved dark glass visor
  const vx = cx - 16.5 + yaw * 4.5
  const vy = headY - 8.5 + pitch * 3.5
  const vw = 33
  const vh = 17.5
  ctx.save()
  drawRoundedRect(ctx, vx, vy, vw, vh, 8.8)
  const visorGrad = ctx.createLinearGradient(vx, vy, vx + vw, vy + vh)
  visorGrad.addColorStop(0, '#0f172a')
  visorGrad.addColorStop(1, '#1e293b')
  ctx.fillStyle = visorGrad
  ctx.fill()
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)'
  ctx.lineWidth = 0.75
  ctx.stroke()
  ctx.clip()

  // Visor reflection
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)'
  ctx.beginPath()
  ctx.ellipse(vx + vw * 0.32, vy + 3, 8.5, 1.8, -0.08, 0, Math.PI * 2)
  ctx.fill()

  // Glowing eyes
  const exOff = yaw * 6
  const eyOff = pitch * 4.5
  const lx = vx + vw * 0.32 + exOff
  const rx = vx + vw * 0.68 + exOff
  const ey = vy + vh * 0.45 + eyOff

  ctx.shadowColor = pal.glow
  ctx.shadowBlur = 7

  const drawEye = (ex: number, isRight: boolean) => {
    if (props.mood === 'pass' || (isRight && winkTimer > 0)) {
      ctx.strokeStyle = pal.eye
      ctx.lineWidth = 2.1
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.arc(ex, ey + 1.5, 3.4, Math.PI * 1.12, Math.PI * 1.88)
      ctx.stroke()
      return
    }
    const eyeH = Math.max(1.4, 6.4 * (1 - blinkClose * 0.9))
    const eyeW = props.mood === 'warn' ? 5.6 : 5.1
    ctx.fillStyle = pal.eye
    drawRoundedRect(ctx, ex - eyeW / 2, ey - eyeH / 2, eyeW, eyeH, eyeW / 2)
    ctx.fill()
  }

  drawEye(lx, false)
  drawEye(rx, true)

  // Mouth / equalizer
  const my = vy + vh * 0.77 + eyOff * 0.45
  const mx = vx + vw * 0.5 + exOff
  if (props.speaking) {
    ctx.fillStyle = pal.eye
    for (let b = -2; b <= 2; b++) {
      const amp = 1.6 + Math.abs(Math.sin(t * 14 + b * 1.1)) * 3.4
      drawRoundedRect(ctx, mx + b * 2.8 - 0.8, my - amp / 2, 1.6, amp, 0.8)
      ctx.fill()
    }
  } else {
    ctx.strokeStyle = pal.eye
    ctx.lineWidth = 1.3
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.arc(mx, my - 1.2, 2.8, 0.18 * Math.PI, 0.82 * Math.PI)
    ctx.stroke()
  }
  ctx.restore()

  // Front orbital halo ring + orbiting bead
  ctx.save()
  ctx.translate(cx, cy + 5)
  ctx.rotate(-0.22 + Math.sin(t * 0.9) * 0.04)
  ctx.beginPath()
  ctx.ellipse(0, 0, 29, 8.5, 0, 0, Math.PI)
  ctx.strokeStyle = pal.ring
  ctx.globalAlpha = 0.72
  ctx.lineWidth = 1.5
  ctx.stroke()

  const orb = (t * 1.35) % (Math.PI * 2)
  if (orb >= 0 && orb <= Math.PI) {
    ctx.globalAlpha = 1
    ctx.fillStyle = '#e0f2fe'
    ctx.shadowColor = pal.glow
    ctx.shadowBlur = 5
    ctx.beginPath()
    ctx.arc(Math.cos(orb) * 29, Math.sin(orb) * 8.5, 2.1, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()

  ctx.restore()

  if (!reducedMotion && typeof requestAnimationFrame !== 'undefined') {
    rafId = requestAnimationFrame(renderFrame)
  } else {
    rafId = null
  }
}

function startLoop() {
  stopLoop()
  if (collapsed.value || !props.active) return
  if (typeof requestAnimationFrame !== 'undefined') {
    rafId = requestAnimationFrame(renderFrame)
  }
}

function stopLoop() {
  if (rafId !== null && typeof cancelAnimationFrame !== 'undefined') {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

watch(
  () => props.typingPulse,
  (nextVal, prevVal) => {
    if (nextVal && nextVal !== prevVal) typingFocusTimer = 1.5
  },
)

watch(
  () => props.mood,
  (nextMood, prevMood) => {
    if (nextMood === prevMood) return
    if (nextMood === 'pass') {
      pokeEnergy = 1.1
      showTransientTip('全部断言已通过，技能树节点已点亮', 2800)
    } else if (nextMood === 'warn') {
      shakeEnergy = 1
    }
  },
)

watch([collapsed, () => props.active], ([isCollapsed, isActive]) => {
  if (isCollapsed || !isActive) {
    stopLoop()
  } else {
    void nextTick(() => startLoop())
  }
})

onMounted(() => {
  try {
    if (typeof localStorage !== 'undefined') {
      collapsed.value = localStorage.getItem(STORAGE_KEY) === '1'
    }
  } catch {
    collapsed.value = false
  }
  if (typeof window !== 'undefined') {
    reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
    window.addEventListener('pointermove', handlePointerMove, { passive: true })
  }
  if (!collapsed.value) {
    void nextTick(() => startLoop())
  }
})

onBeforeUnmount(() => {
  stopLoop()
  if (pokeTipTimer) clearTimeout(pokeTipTimer)
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', handlePointerMove)
  }
})
</script>

<template>
  <div v-if="collapsed" class="mascot-collapsed-bar">
    <span class="mascot-collapsed-status">
      <span class="apple-dot" :class="dotTone" />
      <span class="mascot-collapsed-text">{{ sensorText }}</span>
    </span>
    <div class="mascot-collapsed-actions">
      <span class="apple-pill" :class="badgeTone">{{ stageBadge }}</span>
      <button type="button" class="mascot-toggle-btn" @click="toggleCollapsed">展开小知</button>
    </div>
  </div>

  <div v-else ref="stageRef" class="mascot-strip">
    <button
      type="button"
      class="mascot-canvas-wrap"
      title="点一下和小知互动"
      aria-label="3D 助教小知，点击互动"
      @click="handlePoke"
    >
      <canvas ref="canvasRef" class="mascot-canvas" width="148" height="148" />
    </button>

    <div class="mascot-info">
      <div class="mascot-title-row">
        <div class="mascot-name-group">
          <strong class="mascot-name">小知</strong>
          <span class="apple-pill" :class="badgeTone">{{ stageBadge }}</span>
        </div>
        <button type="button" class="mascot-toggle-btn" @click="toggleCollapsed">收起</button>
      </div>
      <p class="mascot-status">{{ pokeTip || sensorText }}</p>
    </div>
  </div>
</template>

<style scoped>
.mascot-strip {
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 8px 11px;
  border-radius: 13px;
  background: linear-gradient(135deg, #f3f7ff 0%, #eef2f8 100%);
  border: 1px solid rgba(0, 113, 227, 0.12);
  flex-shrink: 0;
}

:root[data-theme="dark"] .mascot-strip {
  background: linear-gradient(135deg, rgba(24, 32, 54, 0.92) 0%, rgba(18, 23, 38, 0.96) 100%);
  border-color: rgba(100, 210, 255, 0.18);
}

.mascot-canvas-wrap {
  width: 74px;
  height: 74px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: radial-gradient(circle at 50% 42%, #1d2c4f 0%, #0d1426 100%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 4px 12px rgba(15, 23, 42, 0.16);
  overflow: hidden;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.mascot-canvas {
  width: 74px;
  height: 74px;
  display: block;
}

.mascot-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.mascot-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.mascot-name-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mascot-name {
  font-size: 13px;
  font-weight: 650;
  color: var(--ink);
  white-space: nowrap;
}

.mascot-status {
  margin: 0;
  font-size: 11.5px;
  color: var(--ink-soft);
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.mascot-toggle-btn {
  font-size: 11px;
  color: var(--muted);
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid var(--border-soft);
  border-radius: 980px;
  padding: 2px 8px;
  line-height: 1.4;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 0.15s ease, background 0.15s ease;
}

.mascot-toggle-btn:hover {
  color: var(--ink);
  background: var(--card-solid);
}

:root[data-theme="dark"] .mascot-toggle-btn {
  background: rgba(255, 255, 255, 0.08);
  color: var(--ink-soft);
}

.mascot-collapsed-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--muted);
  flex-shrink: 0;
}

.mascot-collapsed-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.mascot-collapsed-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mascot-collapsed-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
</style>
