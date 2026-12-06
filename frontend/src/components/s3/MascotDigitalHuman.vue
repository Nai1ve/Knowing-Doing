<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

export type MascotMood = 'ok' | 'editing' | 'warn' | 'pass'

const props = withDefaults(
  defineProps<{
    mood?: MascotMood
    speaking?: boolean
    stageBadge?: string
    sensorText?: string
    /** Increments whenever the learner edits code so the mascot glances at the editor */
    typingPulse?: number
  }>(),
  {
    mood: 'ok',
    speaking: false,
    stageBadge: '感知观察',
    sensorText: '实时感知中',
    typingPulse: 0,
  },
)

const emit = defineEmits<{
  (e: 'poke'): void
}>()

const stageRef = ref<HTMLElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const pokeTip = ref<string | null>(null)

const POKE_LINES = [
  '我在实时盯着压测指标哦 ✨',
  '卡壳了随时点下方按钮问我！',
  '注意异步并发窗口与 finally 清理 💡',
  '写完记得按 Ctrl+Enter 秒跑实测 🚀',
]
let pokeIndex = 0
let pokeTipTimer: ReturnType<typeof setTimeout> | null = null

// 3D animation state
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
let nextBlinkAt = 2.4
let blinkProgress = 0
let lastTs = 0

function showTransientTip(text: string, durationMs = 2400) {
  pokeTip.value = text
  if (pokeTipTimer) clearTimeout(pokeTipTimer)
  pokeTipTimer = setTimeout(() => {
    pokeTip.value = null
  }, durationMs)
}

watch(
  () => props.typingPulse,
  (nextVal, prevVal) => {
    if (nextVal && nextVal !== prevVal) {
      typingFocusTimer = 1.65
    }
  },
)

watch(
  () => props.mood,
  (nextMood, prevMood) => {
    if (nextMood === prevMood) return
    const canvas = canvasRef.value
    if (nextMood === 'pass') {
      pokeEnergy = 1.15
      winkTimer = 0
      if (canvas) {
        spawnBurst(canvas.clientWidth * 0.35, canvas.clientHeight * 0.42, 16)
        spawnBurst(canvas.clientWidth * 0.65, canvas.clientHeight * 0.42, 16)
      }
      showTransientTip('🎉 太棒了！全部断言通关！', 3200)
    } else if (nextMood === 'warn') {
      shakeEnergy = 1
      showTransientTip('⚡ 捕获到异常，我来帮你定位！', 2600)
    }
  },
)

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  color: string
}

const sparks: Spark[] = []

function spawnBurst(cx: number, cy: number, count = 12) {
  const palette = ['#38bdf8', '#a78bfa', '#fbbf24', '#f472b6', '#34d399']
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45
    const speed = 38 + Math.random() * 58
    sparks.push({
      x: cx + (Math.random() - 0.5) * 14,
      y: cy + (Math.random() - 0.5) * 14,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 18,
      life: 0,
      maxLife: 0.75 + Math.random() * 0.45,
      size: 2.2 + Math.random() * 2.6,
      color: palette[i % palette.length] ?? '#38bdf8',
    })
  }
}

function handlePoke() {
  pokeEnergy = 1
  winkTimer = 0.72
  const canvas = canvasRef.value
  if (canvas) {
    spawnBurst(canvas.clientWidth * 0.5, canvas.clientHeight * 0.44, 14)
  }
  pokeTip.value = POKE_LINES[pokeIndex % POKE_LINES.length] ?? POKE_LINES[0] ?? ''
  pokeIndex += 1
  if (pokeTipTimer) clearTimeout(pokeTipTimer)
  pokeTipTimer = setTimeout(() => {
    pokeTip.value = null
  }, 2400)
  emit('poke')
}

function handleGlobalPointerMove(e: PointerEvent) {
  const el = stageRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const cx = rect.left + rect.width * 0.5
  const cy = rect.top + rect.height * 0.48
  const nx = Math.max(-1, Math.min(1, (e.clientX - cx) / 420))
  const ny = Math.max(-1, Math.min(1, (e.clientY - cy) / 320))
  targetYaw = nx * 0.42
  targetPitch = ny * 0.28
}

function getMoodPalette(mood: MascotMood) {
  if (mood === 'pass') {
    return {
      eye: '#34d399',
      eyeGlow: 'rgba(52, 211, 153, 0.85)',
      core: '#10b981',
      rim: '#6ee7b7',
      ringA: '#34d399',
      ringB: '#fbbf24',
    }
  }
  if (mood === 'warn') {
    return {
      eye: '#fbbf24',
      eyeGlow: 'rgba(251, 191, 36, 0.85)',
      core: '#f59e0b',
      rim: '#fcd34d',
      ringA: '#f59e0b',
      ringB: '#ec4899',
    }
  }
  if (mood === 'editing') {
    return {
      eye: '#a78bfa',
      eyeGlow: 'rgba(167, 139, 250, 0.88)',
      core: '#7c3aed',
      rim: '#c4b5fd',
      ringA: '#8b5cf6',
      ringB: '#38bdf8',
    }
  }
  return {
    eye: '#38bdf8',
    eyeGlow: 'rgba(56, 189, 248, 0.88)',
    core: '#38bdf8',
    rim: '#7dd3fc',
    ringA: '#38bdf8',
    ringB: '#a855f7',
  }
}

/** Rotate a 3D point around Y (yaw) then X (pitch, adapted for Canvas Y-down space) */
function rotate3D(x: number, y: number, z: number, ry: number, rx: number) {
  const cy = Math.cos(ry)
  const sy = Math.sin(ry)
  const x1 = x * cy + z * sy
  const z1 = -x * sy + z * cy

  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  // Canvas Y points downward: negative rx (mouse up) lifts +Z face upward (-Y),
  // positive rx (mouse down) nods +Z face downward (+Y).
  const y2 = y * cx + z1 * sx
  const z2 = -y * sx + z1 * cx

  return { x: x1, y: y2, z: z2 }
}

function project(x: number, y: number, z: number, cx: number, cy: number, fov = 340) {
  const scale = fov / (fov - z)
  return {
    x: cx + x * scale,
    y: cy + y * scale,
    scale,
    z,
  }
}

/** Volumetric 3-point shaded 3D sphere (glossy porcelain / anodized metal / crystal) */
function drawShadedSphere(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  opts: {
    highlight: string
    mid: string
    shadow: string
    rim: string
    specularAlpha?: number
  },
) {
  ctx.save()
  // Base 3D spherical lighting gradient (key light from top-left)
  const grad = ctx.createRadialGradient(
    x - r * 0.34,
    y - r * 0.36,
    r * 0.08,
    x + r * 0.06,
    y + r * 0.08,
    r * 1.08,
  )
  grad.addColorStop(0, opts.highlight)
  grad.addColorStop(0.52, opts.mid)
  grad.addColorStop(0.88, opts.shadow)
  grad.addColorStop(1, opts.rim)

  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fillStyle = grad
  ctx.fill()

  // Fresnel back-right colored rim light
  ctx.save()
  ctx.clip()
  const rimGrad = ctx.createRadialGradient(
    x - r * 0.25,
    y - r * 0.25,
    r * 0.65,
    x + r * 0.15,
    y + r * 0.12,
    r * 1.12,
  )
  rimGrad.addColorStop(0, 'rgba(255,255,255,0)')
  rimGrad.addColorStop(0.74, 'rgba(255,255,255,0)')
  rimGrad.addColorStop(1, opts.rim)
  ctx.fillStyle = rimGrad
  ctx.fillRect(x - r - 2, y - r - 2, r * 2 + 4, r * 2 + 4)

  // Glossy specular catchlight oval
  const specAlpha = opts.specularAlpha ?? 0.72
  ctx.translate(x - r * 0.34, y - r * 0.38)
  ctx.rotate(-0.55)
  const specGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.36)
  specGrad.addColorStop(0, `rgba(255,255,255,${specAlpha})`)
  specGrad.addColorStop(0.6, `rgba(255,255,255,${specAlpha * 0.25})`)
  specGrad.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = specGrad
  ctx.beginPath()
  ctx.ellipse(0, 0, r * 0.34, r * 0.19, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
  ctx.restore()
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

function drawOrbitalRing(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  t: number,
  half: 'back' | 'front',
  ringA: string,
  ringB: string,
) {
  ctx.save()
  ctx.translate(cx, cy + 12)
  ctx.rotate(-0.22 + Math.sin(t * 0.9) * 0.04)

  const rx = 74
  const ry = 19
  const startAngle = half === 'back' ? Math.PI : 0
  const endAngle = half === 'back' ? Math.PI * 2 : Math.PI

  const grad = ctx.createLinearGradient(-rx, 0, rx, 0)
  grad.addColorStop(0, ringA)
  grad.addColorStop(0.5, '#ffffff')
  grad.addColorStop(1, ringB)

  ctx.beginPath()
  ctx.ellipse(0, 0, rx, ry, 0, startAngle, endAngle)
  ctx.strokeStyle = grad
  ctx.lineWidth = half === 'front' ? 2.6 : 1.7
  ctx.globalAlpha = half === 'front' ? 0.85 : 0.38
  ctx.shadowColor = ringA
  ctx.shadowBlur = half === 'front' ? 12 : 6
  ctx.stroke()

  // Orbiting mini crystal satellite
  const orbAngle = (t * 1.45) % (Math.PI * 2)
  const isFront = orbAngle >= 0 && orbAngle <= Math.PI
  if ((half === 'front' && isFront) || (half === 'back' && !isFront)) {
    const ox = Math.cos(orbAngle) * rx
    const oy = Math.sin(orbAngle) * ry
    ctx.globalAlpha = 1
    ctx.shadowBlur = 10
    ctx.shadowColor = '#ffffff'
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(ox, oy, isFront ? 3.5 : 2.2, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.restore()
}

function renderFrame(ts: number) {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  const cssW = canvas.clientWidth || 320
  const cssH = canvas.clientHeight || 176
  if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
    canvas.width = Math.round(cssW * dpr)
    canvas.height = Math.round(cssH * dpr)
  }

  const dt = lastTs ? Math.min(0.05, (ts - lastTs) / 1000) : 0.016
  lastTs = ts
  const t = ts * 0.001

  // Smooth spring tracking for 3D yaw & pitch
  const idleYaw = reducedMotion ? 0 : Math.sin(t * 0.75) * 0.08
  const idlePitch = reducedMotion ? 0 : Math.cos(t * 0.95) * 0.04
  const pokeWiggle = pokeEnergy > 0.001 ? Math.sin(t * 28) * 0.24 * pokeEnergy : 0
  const warnShake = shakeEnergy > 0.001 ? Math.sin(t * 32) * 0.28 * shakeEnergy : 0
  const typingBiasYaw = typingFocusTimer > 0 ? -0.26 : 0
  const typingBiasPitch = typingFocusTimer > 0 ? 0.08 : 0

  const desiredYaw =
    typingFocusTimer > 0 ? typingBiasYaw + warnShake : targetYaw + idleYaw + pokeWiggle + warnShake
  const desiredPitch = typingFocusTimer > 0 ? typingBiasPitch : targetPitch + idlePitch

  yaw += (desiredYaw - yaw) * 0.1
  pitch += (desiredPitch - pitch) * 0.1

  if (pokeEnergy > 0) pokeEnergy = Math.max(0, pokeEnergy - dt * 1.65)
  if (shakeEnergy > 0) shakeEnergy = Math.max(0, shakeEnergy - dt * 2.1)
  if (typingFocusTimer > 0) typingFocusTimer = Math.max(0, typingFocusTimer - dt)
  if (winkTimer > 0) winkTimer = Math.max(0, winkTimer - dt)

  // Natural blinking scheduler
  if (t >= nextBlinkAt && winkTimer <= 0) {
    blinkProgress += dt * 9.5
    if (blinkProgress >= Math.PI) {
      blinkProgress = 0
      nextBlinkAt = t + 2.8 + Math.random() * 2.8
    }
  }
  const blinkClose = blinkProgress > 0 ? Math.sin(blinkProgress) : 0

  const mood = props.mood
  const speaking = props.speaking
  const pal = getMoodPalette(mood)
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark'

  ctx.save()
  ctx.scale(dpr, dpr)
  ctx.clearRect(0, 0, cssW, cssH)

  const cx = cssW * 0.5
  const baseCy = cssH * 0.57
  const floatOffset = reducedMotion ? 0 : Math.sin(t * 2.3) * 4.5
  const hopOffset = -Math.sin(pokeEnergy * Math.PI) * 12
  const bodyCy = baseCy + floatOffset + hopOffset

  // 1. Ambient holographic studio pedestal & dynamic contact shadow
  const pedY = cssH - 18
  const shadowScale = 1 - (floatOffset + hopOffset) * 0.012

  // Glowing pedestal rings
  ctx.save()
  const pedGrad = ctx.createRadialGradient(cx, pedY, 4, cx, pedY, 72)
  pedGrad.addColorStop(0, pal.eyeGlow)
  pedGrad.addColorStop(0.45, isDark ? 'rgba(99, 102, 241, 0.22)' : 'rgba(124, 58, 237, 0.16)')
  pedGrad.addColorStop(1, 'rgba(99, 102, 241, 0)')
  ctx.fillStyle = pedGrad
  ctx.beginPath()
  ctx.ellipse(cx, pedY, 74, 15, 0, 0, Math.PI * 2)
  ctx.fill()

  ctx.strokeStyle = isDark ? 'rgba(165, 180, 252, 0.28)' : 'rgba(124, 58, 237, 0.24)'
  ctx.lineWidth = 1.2
  ctx.beginPath()
  ctx.ellipse(cx, pedY, 54, 10.5, 0, 0, Math.PI * 2)
  ctx.stroke()

  // Ground contact shadow shrinking as mascot floats up
  const shGrad = ctx.createRadialGradient(cx, pedY, 2, cx, pedY, 34 * shadowScale)
  shGrad.addColorStop(0, isDark ? 'rgba(0, 0, 0, 0.58)' : 'rgba(49, 46, 129, 0.26)')
  shGrad.addColorStop(1, 'rgba(0, 0, 0, 0)')
  ctx.fillStyle = shGrad
  ctx.beginPath()
  ctx.ellipse(cx, pedY, 34 * shadowScale, 7.5 * shadowScale, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  // 2. Back half of 3D tilted holographic orbital halo ring
  drawOrbitalRing(ctx, cx, bodyCy, t, 'back', pal.ringA, pal.ringB)

  // 3. Collect Z-sorted 3D limbs & torso
  const headY = bodyCy - 18
  const torsoY = bodyCy + 28

  // Floating 3D hands (wave on poke/pass, rhythmic mini typing tap when user edits code, gesture on speaking)
  const waveL =
    mood === 'pass'
      ? -18 + Math.sin(t * 7) * 5
      : pokeEnergy > 0
        ? -20 * pokeEnergy + Math.sin(t * 22) * 5 * pokeEnergy
        : typingFocusTimer > 0
          ? -3 + Math.sin(t * 18) * 4.5
          : speaking
            ? Math.sin(t * 8) * 4.5
            : Math.sin(t * 2.3 + 0.8) * 3.5
  const waveR =
    mood === 'pass'
      ? -18 + Math.cos(t * 7) * 5
      : typingFocusTimer > 0
        ? -3 + Math.cos(t * 18) * 4.5
        : speaking
          ? Math.cos(t * 8) * 4.5
          : Math.cos(t * 2.3 + 0.8) * 3.5

  const leftHand3D = rotate3D(-36, 22 + waveL, 12, yaw * 0.65, pitch * 0.4)
  const rightHand3D = rotate3D(36, 22 + waveR, 12, yaw * 0.65, pitch * 0.4)
  const torso3D = rotate3D(0, 26, -2, yaw * 0.35, pitch * 0.25)

  const parts: Array<{ z: number; draw: () => void }> = [
    {
      z: torso3D.z,
      draw: () => {
        const p = project(torso3D.x, torso3D.y, torso3D.z, cx, bodyCy)
        // Metallic violet-indigo collar ring
        ctx.save()
        const collarGrad = ctx.createLinearGradient(p.x - 20, p.y - 22, p.x + 20, p.y - 12)
        collarGrad.addColorStop(0, '#4f46e5')
        collarGrad.addColorStop(0.5, '#818cf8')
        collarGrad.addColorStop(1, '#312e81')
        ctx.fillStyle = collarGrad
        ctx.beginPath()
        ctx.ellipse(p.x, p.y - 16, 17 * p.scale, 6 * p.scale, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()

        // Plump 3D porcelain-pearl torso capsule
        ctx.save()
        ctx.translate(p.x, p.y + 3)
        ctx.scale(1.06, 0.94)
        drawShadedSphere(ctx, 0, 0, 24 * p.scale, {
          highlight: '#ffffff',
          mid: '#e6eeff',
          shadow: '#94a3c8',
          rim: pal.rim,
          specularAlpha: 0.65,
        })
        ctx.restore()

        // Glowing 3D chest energy core gem
        const corePos = rotate3D(0, 28, 22, yaw * 0.5, pitch * 0.35)
        const cp = project(corePos.x, corePos.y, corePos.z, cx, bodyCy)
        ctx.save()
        ctx.shadowColor = pal.core
        ctx.shadowBlur = 12 + Math.sin(t * 4) * 3
        drawShadedSphere(ctx, cp.x, cp.y + 1, 6.2 * cp.scale, {
          highlight: '#ffffff',
          mid: pal.core,
          shadow: '#312e81',
          rim: pal.rim,
          specularAlpha: 0.9,
        })
        ctx.restore()
      },
    },
    {
      z: leftHand3D.z,
      draw: () => {
        const p = project(leftHand3D.x, leftHand3D.y, leftHand3D.z, cx, bodyCy)
        drawShadedSphere(ctx, p.x, p.y, 9.2 * p.scale, {
          highlight: '#ffffff',
          mid: '#dbe8ff',
          shadow: '#8899c4',
          rim: pal.rim,
          specularAlpha: 0.72,
        })
      },
    },
    {
      z: rightHand3D.z,
      draw: () => {
        const p = project(rightHand3D.x, rightHand3D.y, rightHand3D.z, cx, bodyCy)
        drawShadedSphere(ctx, p.x, p.y, 9.2 * p.scale, {
          highlight: '#ffffff',
          mid: '#dbe8ff',
          shadow: '#8899c4',
          rim: pal.rim,
          specularAlpha: 0.72,
        })
      },
    },
  ]

  // 4. 3D Head assembly (ears, headphones, porcelain helmet, curved obsidian visor)
  const leftPod3D = rotate3D(-39, -2, 0, yaw, pitch)
  const rightPod3D = rotate3D(39, -2, 0, yaw, pitch)
  const leftFin3D = rotate3D(-22, -37, -2, yaw, pitch)
  const rightFin3D = rotate3D(22, -37, -2, yaw, pitch)

  const headParts: Array<{ z: number; draw: () => void }> = [
    // Left cyber ear-pod
    {
      z: leftPod3D.z,
      draw: () => {
        const p = project(leftPod3D.x, leftPod3D.y, leftPod3D.z, cx, headY)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.scale(0.68, 1.05)
        drawShadedSphere(ctx, 0, 0, 12 * p.scale, {
          highlight: '#a5b4fc',
          mid: '#4f46e5',
          shadow: '#1e1b4b',
          rim: pal.eye,
          specularAlpha: 0.65,
        })
        ctx.restore()
      },
    },
    // Right cyber ear-pod
    {
      z: rightPod3D.z,
      draw: () => {
        const p = project(rightPod3D.x, rightPod3D.y, rightPod3D.z, cx, headY)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.scale(0.68, 1.05)
        drawShadedSphere(ctx, 0, 0, 12 * p.scale, {
          highlight: '#a5b4fc',
          mid: '#4f46e5',
          shadow: '#1e1b4b',
          rim: pal.eye,
          specularAlpha: 0.65,
        })
        ctx.restore()
      },
    },
    // Left owl-spark energy ear fin
    {
      z: leftFin3D.z - 2,
      draw: () => {
        const p = project(leftFin3D.x, leftFin3D.y, leftFin3D.z, cx, headY)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(-0.42 + yaw * 0.25)
        ctx.shadowColor = pal.eyeGlow
        ctx.shadowBlur = 10
        const finGrad = ctx.createLinearGradient(0, -13, 0, 10)
        finGrad.addColorStop(0, '#ffffff')
        finGrad.addColorStop(0.35, pal.eye)
        finGrad.addColorStop(1, '#4338ca')
        ctx.fillStyle = finGrad
        ctx.beginPath()
        ctx.ellipse(0, 0, 6.2 * p.scale, 13 * p.scale, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      },
    },
    // Right owl-spark energy ear fin
    {
      z: rightFin3D.z - 2,
      draw: () => {
        const p = project(rightFin3D.x, rightFin3D.y, rightFin3D.z, cx, headY)
        ctx.save()
        ctx.translate(p.x, p.y)
        ctx.rotate(0.42 + yaw * 0.25)
        ctx.shadowColor = pal.eyeGlow
        ctx.shadowBlur = 10
        const finGrad = ctx.createLinearGradient(0, -13, 0, 10)
        finGrad.addColorStop(0, '#ffffff')
        finGrad.addColorStop(0.35, pal.ringB)
        finGrad.addColorStop(1, '#4338ca')
        ctx.fillStyle = finGrad
        ctx.beginPath()
        ctx.ellipse(0, 0, 6.2 * p.scale, 13 * p.scale, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.restore()
      },
    },
    // Main glossy 3D ceramic head sphere + curved glass visor
    {
      z: 0,
      draw: () => {
        ctx.save()
        ctx.translate(cx, headY)
        ctx.scale(1.13, 0.96)
        drawShadedSphere(ctx, 0, 0, 35, {
          highlight: '#ffffff',
          mid: '#eef4ff',
          shadow: '#9fb0d8',
          rim: pal.rim,
          specularAlpha: 0.82,
        })
        ctx.restore()

        // Curved obsidian-sapphire glass visor projected on front of head
        const visor3D = rotate3D(0, 2, 27, yaw, pitch)
        const vp = project(visor3D.x, visor3D.y, visor3D.z, cx, headY)
        const vw = 52 * vp.scale
        const vh = 32 * vp.scale
        const vx = vp.x - vw / 2
        const vy = vp.y - vh / 2

        ctx.save()
        // Outer metallic bezel
        drawRoundedRect(ctx, vx - 2, vy - 2, vw + 4, vh + 4, 17 * vp.scale)
        const bezelGrad = ctx.createLinearGradient(vx, vy, vx, vy + vh)
        bezelGrad.addColorStop(0, '#6366f1')
        bezelGrad.addColorStop(0.5, '#1e1b4b')
        bezelGrad.addColorStop(1, pal.eye)
        ctx.fillStyle = bezelGrad
        ctx.fill()

        // Deep glossy obsidian glass screen
        drawRoundedRect(ctx, vx, vy, vw, vh, 15 * vp.scale)
        const screenGrad = ctx.createRadialGradient(
          vp.x - vw * 0.2,
          vp.y - vh * 0.25,
          2,
          vp.x,
          vp.y,
          vw * 0.72,
        )
        screenGrad.addColorStop(0, '#1e2b58')
        screenGrad.addColorStop(0.55, '#0b1026')
        screenGrad.addColorStop(1, '#050816')
        ctx.fillStyle = screenGrad
        ctx.fill()

        // Clip inside glass visor for eyes, blush, mouth, and glass reflection
        ctx.clip()

        // Subtle rosy holographic cheeks
        const blushGradL = ctx.createRadialGradient(vp.x - 16, vp.y + 7, 0.5, vp.x - 16, vp.y + 7, 7)
        blushGradL.addColorStop(0, 'rgba(244, 114, 182, 0.45)')
        blushGradL.addColorStop(1, 'rgba(244, 114, 182, 0)')
        ctx.fillStyle = blushGradL
        ctx.beginPath()
        ctx.arc(vp.x - 16, vp.y + 7, 7, 0, Math.PI * 2)
        ctx.fill()

        const blushGradR = ctx.createRadialGradient(vp.x + 16, vp.y + 7, 0.5, vp.x + 16, vp.y + 7, 7)
        blushGradR.addColorStop(0, 'rgba(244, 114, 182, 0.45)')
        blushGradR.addColorStop(1, 'rgba(244, 114, 182, 0)')
        ctx.fillStyle = blushGradR
        ctx.beginPath()
        ctx.arc(vp.x + 16, vp.y + 7, 7, 0, Math.PI * 2)
        ctx.fill()

        // Expressive glowing eyes tracking pointer
        const eyeOffsetX = yaw * 11
        const eyeOffsetY = pitch * 8
        const lx = vp.x - 11 + eyeOffsetX
        const rx = vp.x + 11 + eyeOffsetX
        const ey = vp.y - 2 + eyeOffsetY

        ctx.shadowColor = pal.eyeGlow
        ctx.shadowBlur = 10

        const drawEye = (ex: number, isRight: boolean) => {
          const isWinking = isRight && winkTimer > 0
          if (mood === 'pass' || isWinking) {
            // Joyful glowing ^ arc
            ctx.strokeStyle = pal.eye
            ctx.lineWidth = 2.8
            ctx.lineCap = 'round'
            ctx.beginPath()
            ctx.arc(ex, ey + 2.5, 5.2, Math.PI * 1.12, Math.PI * 1.88)
            ctx.stroke()
            return
          }

          const eyeH = Math.max(1.6, 8.6 * (1 - blinkClose * 0.92))
          const eyeW = mood === 'warn' ? 7.2 : 6.4

          ctx.fillStyle = pal.eye
          drawRoundedRect(ctx, ex - eyeW / 2, ey - eyeH / 2, eyeW, eyeH, eyeW / 2)
          ctx.fill()

          // Crisp white catchlight inside eye when open
          if (eyeH > 4) {
            ctx.shadowBlur = 0
            ctx.fillStyle = '#ffffff'
            ctx.beginPath()
            ctx.arc(ex - 1.4, ey - 1.8, 1.5, 0, Math.PI * 2)
            ctx.fill()
            ctx.shadowBlur = 10
          }
        }

        drawEye(lx, false)
        drawEye(rx, true)

        // Reactive mouth or live 5-bar digital voice equalizer when speaking
        const my = vp.y + 8.5 + eyeOffsetY * 0.5
        if (speaking) {
          ctx.fillStyle = pal.eye
          for (let b = -2; b <= 2; b++) {
            const amp = 2.2 + Math.abs(Math.sin(t * 14 + b * 1.15)) * 5.2
            drawRoundedRect(ctx, vp.x + eyeOffsetX + b * 4.2 - 1.2, my - amp / 2, 2.4, amp, 1.2)
            ctx.fill()
          }
        } else if (mood === 'pass' || pokeEnergy > 0.25) {
          ctx.strokeStyle = pal.eye
          ctx.lineWidth = 2.2
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.arc(vp.x + eyeOffsetX, my - 2, 5.2, 0.15 * Math.PI, 0.85 * Math.PI)
          ctx.stroke()
        } else if (mood === 'warn') {
          ctx.strokeStyle = pal.eye
          ctx.lineWidth = 2
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.moveTo(vp.x + eyeOffsetX - 3.5, my)
          ctx.quadraticCurveTo(vp.x + eyeOffsetX, my - 2.2, vp.x + eyeOffsetX + 3.5, my)
          ctx.stroke()
        } else {
          ctx.strokeStyle = pal.eye
          ctx.lineWidth = 2
          ctx.lineCap = 'round'
          ctx.beginPath()
          ctx.arc(vp.x + eyeOffsetX, my - 2.6, 4.2, 0.2 * Math.PI, 0.8 * Math.PI)
          ctx.stroke()
        }

        // Diagonal glossy glass screen reflection sweep
        ctx.shadowBlur = 0
        const glassSheen = ctx.createLinearGradient(vx, vy, vx + vw * 0.65, vy + vh * 0.7)
        glassSheen.addColorStop(0, 'rgba(255, 255, 255, 0.26)')
        glassSheen.addColorStop(0.38, 'rgba(255, 255, 255, 0.05)')
        glassSheen.addColorStop(0.55, 'rgba(255, 255, 255, 0)')
        ctx.fillStyle = glassSheen
        ctx.beginPath()
        ctx.ellipse(vx + vw * 0.28, vy + vh * 0.18, vw * 0.44, vh * 0.24, -0.25, 0, Math.PI * 2)
        ctx.fill()

        ctx.restore()
      },
    },
  ]

  // Sort torso/hands then head parts by Z for true 3D depth occlusion
  parts.sort((a, b) => a.z - b.z)
  for (const p of parts) p.draw()

  headParts.sort((a, b) => a.z - b.z)
  for (const p of headParts) p.draw()

  // 5. Front half of 3D orbital halo ring (passes IN FRONT of torso!)
  drawOrbitalRing(ctx, cx, bodyCy, t, 'front', pal.ringA, pal.ringB)

  // 6. Floating ambient micro-sparks + interactive click burst particles
  for (let i = 0; i < 4; i++) {
    const pt = (t * 0.45 + i * 0.77) % 1
    const sx = cx + Math.sin(t * 1.1 + i * 2.1) * 58
    const sy = pedY - pt * (cssH * 0.76)
    const alpha = Math.sin(pt * Math.PI) * 0.65
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = i % 2 === 0 ? pal.eye : pal.ringB
    ctx.beginPath()
    ctx.arc(sx, sy, 1.8, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i]
    if (!s) continue
    s.life += dt
    if (s.life >= s.maxLife) {
      sparks.splice(i, 1)
      continue
    }
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.vy += 80 * dt
    const alpha = 1 - s.life / s.maxLife
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = s.color
    ctx.shadowColor = s.color
    ctx.shadowBlur = 8
    ctx.beginPath()
    ctx.arc(s.x, s.y, s.size * alpha, 0, Math.PI * 2)
    ctx.fill()
    ctx.restore()
  }

  ctx.restore()

  if (!reducedMotion) {
    rafId = requestAnimationFrame(renderFrame)
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    window.addEventListener('pointermove', handleGlobalPointerMove, { passive: true })
  }
  rafId = requestAnimationFrame(renderFrame)
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('pointermove', handleGlobalPointerMove)
  }
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  if (pokeTipTimer) clearTimeout(pokeTipTimer)
})
</script>

<template>
  <div
    ref="stageRef"
    class="mascot-stage"
    :class="[`mood-${mood}`, { 'is-speaking': speaking }]"
    role="button"
    tabindex="0"
    aria-label="小知 3D 实验伴侣，点击可互动"
    @click="handlePoke"
    @keydown.enter.prevent="handlePoke"
    @keydown.space.prevent="handlePoke"
  >
    <div class="mascot-hud-top">
      <div class="mascot-identity">
        <span class="mascot-name">小知 · 实验助教</span>
        <span class="mascot-tag">3D 数字伴侣</span>
      </div>
      <span class="mascot-stage-pill">{{ stageBadge }}</span>
    </div>

    <canvas ref="canvasRef" class="mascot-canvas" />

    <transition name="poke-pop">
      <div v-if="pokeTip" class="mascot-poke-bubble" role="status">
        {{ pokeTip }}
      </div>
    </transition>

    <div class="mascot-hud-bottom">
      <span class="mascot-sensor-dot" :class="mood" aria-hidden="true" />
      <span class="mascot-sensor-text">{{ sensorText }}</span>
      <span class="mascot-poke-hint">点我 ✨</span>
    </div>
  </div>
</template>

<style scoped>
.mascot-stage {
  position: relative;
  border-radius: 18px;
  overflow: hidden;
  cursor: pointer;
  user-select: none;
  background:
    radial-gradient(ellipse 220px 140px at 50% 44%, rgba(99, 102, 241, 0.2), transparent 72%),
    radial-gradient(ellipse 180px 90px at 50% 96%, rgba(56, 189, 248, 0.22), transparent 74%),
    linear-gradient(180deg, #eef4ff 0%, #e5ecff 52%, #dde6ff 100%);
  border: 1px solid rgba(99, 102, 241, 0.24);
  border-top-color: rgba(255, 255, 255, 0.92);
  box-shadow:
    0 14px 30px -10px rgba(79, 70, 229, 0.2),
    inset 0 1px 0 rgba(255, 255, 255, 0.92),
    inset 0 -2px 0 rgba(79, 70, 229, 0.08);
  transition: border-color 0.22s ease, box-shadow 0.22s ease;
}

.mascot-stage:hover {
  border-color: rgba(99, 102, 241, 0.44);
  box-shadow:
    0 16px 34px -8px rgba(79, 70, 229, 0.26),
    inset 0 1px 0 rgba(255, 255, 255, 0.96);
}

:root[data-theme='dark'] .mascot-stage {
  background:
    radial-gradient(ellipse 240px 150px at 50% 42%, rgba(99, 102, 241, 0.28), transparent 70%),
    radial-gradient(ellipse 200px 95px at 50% 98%, rgba(56, 189, 248, 0.24), transparent 72%),
    linear-gradient(180deg, #131b38 0%, #0d132b 58%, #0a0f24 100%);
  border-color: rgba(129, 140, 248, 0.3);
  border-top-color: rgba(196, 181, 253, 0.45);
  box-shadow:
    0 18px 36px -6px rgba(0, 0, 0, 0.62),
    0 0 22px rgba(79, 70, 229, 0.16),
    inset 0 1px 0 rgba(255, 255, 255, 0.16),
    inset 0 -2px 0 rgba(0, 0, 0, 0.45);
}

.mascot-stage.mood-pass {
  border-color: rgba(16, 185, 129, 0.46);
}

.mascot-stage.mood-warn {
  border-color: rgba(245, 158, 11, 0.48);
}

.mascot-canvas {
  display: block;
  width: 100%;
  height: 194px;
  pointer-events: none;
}

.mascot-hud-top {
  position: absolute;
  top: 10px;
  left: 12px;
  right: 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  pointer-events: none;
  z-index: 2;
}

.mascot-identity {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.mascot-name {
  font-family: var(--display);
  font-size: 13.5px;
  font-weight: 800;
  color: var(--ink);
  letter-spacing: -0.01em;
}

.mascot-tag {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(99, 102, 241, 0.14);
  border: 1px solid rgba(99, 102, 241, 0.28);
  color: #4f46e5;
}

:root[data-theme='dark'] .mascot-tag {
  background: rgba(129, 140, 248, 0.22);
  border-color: rgba(165, 180, 252, 0.36);
  color: #c7d2fe;
}

.mascot-stage-pill {
  font-size: 11px;
  font-weight: 700;
  padding: 3px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid rgba(99, 102, 241, 0.28);
  color: #4338ca;
  box-shadow: 0 4px 10px -2px rgba(79, 70, 229, 0.16);
  white-space: nowrap;
}

:root[data-theme='dark'] .mascot-stage-pill {
  background: rgba(15, 23, 52, 0.78);
  border-color: rgba(165, 180, 252, 0.38);
  color: #e0e7ff;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.42);
}

.mascot-poke-bubble {
  position: absolute;
  bottom: 38px;
  left: 50%;
  transform: translateX(-50%);
  padding: 5px 12px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.9);
  color: #f8fafc;
  border: 1px solid rgba(125, 211, 252, 0.52);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  box-shadow: 0 10px 22px rgba(0, 0, 0, 0.42);
  pointer-events: none;
  z-index: 3;
}

.poke-pop-enter-active,
.poke-pop-leave-active {
  transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.poke-pop-enter-from,
.poke-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, 6px) scale(0.92);
}

.mascot-hud-bottom {
  position: relative;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 12px;
  background: rgba(255, 255, 255, 0.78);
  border-top: 1px solid rgba(99, 102, 241, 0.16);
  font-size: 11.5px;
  color: var(--ink-soft);
}

:root[data-theme='dark'] .mascot-hud-bottom {
  background: rgba(10, 15, 34, 0.72);
  border-top-color: rgba(148, 163, 184, 0.16);
  color: #cbd5e1;
}

.mascot-sensor-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--emerald);
  animation: radarPulse 1.8s infinite;
  flex: none;
}

.mascot-sensor-dot.editing {
  background: #8b5cf6;
}

.mascot-sensor-dot.warn {
  background: var(--amber);
}

.mascot-sensor-dot.pass {
  background: #34d399;
}

.mascot-sensor-text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.mascot-poke-hint {
  flex: none;
  font-size: 10.5px;
  font-weight: 700;
  color: var(--indigo-deep);
  opacity: 0.82;
}
</style>
