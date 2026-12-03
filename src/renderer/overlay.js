import { VideoRTC } from './vendor/video-rtc.js'

customElements.define('video-stream', VideoRTC)

const LABELS = {
  person: ['🧍', 'Person'],
  car: ['🚗', 'Car'],
  motorcycle: ['🏍️', 'Motorcycle'],
  bicycle: ['🚲', 'Bicycle'],
  dog: ['🐕', 'Dog'],
  cat: ['🐈', 'Cat'],
  bird: ['🐦', 'Bird'],
  package: ['📦', 'Package'],
  crying: ['😢', 'Crying'],
  yell: ['📢', 'Yelling'],
  scream: ['😱', 'Screaming'],
  speech: ['🗣️', 'Speech'],
  bark: ['🐕', 'Barking'],
  fire_alarm: ['🚨', 'Fire alarm']
}

const COLORS = ['#ff6b6b', '#51cf66', '#339af0', '#fcc419', '#cc5de8', '#ff922b']

const card = document.getElementById('card')
const timerBar = document.getElementById('timer-bar')
const camEl = document.getElementById('cam')
const detectionsEl = document.getElementById('detections')
const infoEl = document.getElementById('info')
const videoBox = document.getElementById('video')
const bboxCanvas = document.getElementById('bbox-canvas')
const bboxCtx = bboxCanvas.getContext('2d')
const poster = document.getElementById('poster')
const closeBtn = document.getElementById('close')
const placementEl = document.getElementById('placement')
const placementLock = document.getElementById('placement-lock')
const placementCancel = document.getElementById('placement-cancel')
const gridEl = document.getElementById('grid')
const actionsEl = document.getElementById('actions')

const activeEvents = new Map()
const colorMap = new Map()
let colorIndex = 0
let activeStreamUrl = null
let activeClickUrl = null
let stream = null
let dismissTimer = null
let timerAnimation = null
let lastShownEvent = null
let streamWatchdog = null
let streamPlaying = false
let streamFailed = false
let posterFailed = false
let hideTimer = null
let liveTiles = []
// While the right-click menu is open the dismiss countdown waits, so the pop-up can't slide
// away under it; pendingDismiss holds the countdown (seconds) to start once the menu closes.
let menuOpen = false
let pendingDismiss = 0
let dismissSeconds = 0
let haActive = false
let haShownAt = 0
let haButtons = []

const STREAM_TIMEOUT_MS = 8000
const MAX_ZOOM = 8
const ZOOM_RATE = 0.0015
const RESIZE_RATE = 0.001
const DRAG_THRESHOLD_PX = 4
const DBLCLICK_WAIT_MS = 250
// A pop-up can slide in under the mouse, so a click meant for the window below must not
// open the gate. After a press a button rests, because a second pulse stops most gates.
const HA_GUARD_MS = 700
const HA_COOLDOWN_MS = 3000
const HA_CONFIRM_MS = 3000
const HA_RESULT_MS = 1500
const HA_ERROR_MS = 4000
const HA_TRANSITION_MS = 30000

function createZoom(el) {
  let scale = 1
  let tx = 0
  let ty = 0

  function apply() {
    if (scale <= 1) {
      scale = 1
      tx = 0
      ty = 0
      el.style.transform = ''
      el.classList.remove('zoomed')
      return
    }
    const w = el.offsetWidth
    const h = el.offsetHeight
    tx = Math.min(0, Math.max(w - w * scale, tx))
    ty = Math.min(0, Math.max(h - h * scale, ty))
    el.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`
    el.classList.add('zoomed')
  }

  return {
    el,
    get scale() { return scale },
    get zoomed() { return scale > 1 },
    zoomAt(factor, mx, my) {
      let next = Math.min(MAX_ZOOM, scale * factor)
      if (next < 1.001) next = 1
      tx = mx - (mx - tx) * next / scale
      ty = my - (my - ty) * next / scale
      scale = next
      apply()
    },
    panBy(dx, dy) {
      tx += dx
      ty += dy
      apply()
    },
    refit: apply,
    reset() {
      scale = 1
      apply()
    }
  }
}

const videoZoom = createZoom(videoBox)
let drag = null
let suppressClick = false
let pendingClick = null

function assignColor(id) {
  if (!colorMap.has(id)) {
    colorMap.set(id, COLORS[colorIndex % COLORS.length])
    colorIndex++
  }
  return colorMap.get(id)
}

function showTimerBarActive() {
  if (timerAnimation) { timerAnimation.cancel(); timerAnimation = null }
  timerBar.style.transform = 'scaleX(1)'
  timerBar.style.background = 'rgba(220, 60, 60, 0.85)'
  timerBar.style.opacity = '1'
}

function startTimerBar(seconds) {
  if (timerAnimation) timerAnimation.cancel()
  timerBar.style.background = 'rgba(255, 255, 255, 0.75)'
  timerBar.style.opacity = '1'
  timerAnimation = timerBar.animate(
    [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }],
    { duration: seconds * 1000, easing: 'linear', fill: 'forwards' }
  )
}

function resetTimerBar() {
  if (timerAnimation) { timerAnimation.cancel(); timerAnimation = null }
  timerBar.style.opacity = '0'
  timerBar.style.transform = ''
  timerBar.style.background = ''
}

function labelText(label) {
  const entry = LABELS[label]
  return entry ? `${entry[0]} ${entry[1]}` : label
}

function syncCanvasSize() {
  const w = bboxCanvas.offsetWidth
  const h = bboxCanvas.offsetHeight
  if (!w || !h) return false
  if (bboxCanvas.width !== w || bboxCanvas.height !== h) {
    bboxCanvas.width = w
    bboxCanvas.height = h
  }
  return true
}

function getVideoTransform() {
  if (!stream || !stream.video) return null
  const vw = stream.video.videoWidth
  const vh = stream.video.videoHeight
  if (!vw || !vh) return null

  const cw = bboxCanvas.width
  const ch = bboxCanvas.height
  const videoAspect = vw / vh
  const containerAspect = cw / ch

  let scale, offsetX, offsetY
  if (videoAspect > containerAspect) {
    scale = ch / vh
    offsetX = (cw - vw * scale) / 2
    offsetY = 0
  } else {
    scale = cw / vw
    offsetX = 0
    offsetY = (ch - vh * scale) / 2
  }
  return { scale, offsetX, offsetY, vw, vh }
}

function drawBoxes() {
  if (!syncCanvasSize()) return
  bboxCtx.clearRect(0, 0, bboxCanvas.width, bboxCanvas.height)

  const t = getVideoTransform()
  if (!t) return

  for (const [id, ev] of activeEvents) {
    if (!ev.box) continue
    const color = colorMap.get(id) || '#ffffff'
    const [x1, y1, x2, y2] = ev.box

    const cx = x1 * t.vw * t.scale + t.offsetX
    const cy = y1 * t.vh * t.scale + t.offsetY
    const bw = (x2 - x1) * t.vw * t.scale
    const bh = (y2 - y1) * t.vh * t.scale
    const r = Math.min(6, bw / 4, bh / 4)

    bboxCtx.beginPath()
    bboxCtx.roundRect(cx, cy, bw, bh, r)
    bboxCtx.shadowColor = 'rgba(0,0,0,0.75)'
    bboxCtx.shadowBlur = 4 / videoZoom.scale
    bboxCtx.strokeStyle = color
    bboxCtx.lineWidth = 2 / videoZoom.scale
    bboxCtx.stroke()
    bboxCtx.shadowBlur = 0
  }
}

function clearBoxes() {
  bboxCtx.clearRect(0, 0, bboxCanvas.width, bboxCanvas.height)
}

function renderDetections() {
  const events = [...activeEvents.values()]
  if (events.length > 0) camEl.textContent = events[0].name

  detectionsEl.innerHTML = ''
  for (const ev of events) {
    const color = colorMap.get(ev.id) || 'rgba(255, 255, 255, 0.45)'
    const chip = document.createElement('div')
    chip.className = 'chip'
    chip.style.borderColor = color
    const name = document.createElement('span')
    name.textContent = labelText(ev.label)
    chip.appendChild(name)
    if (ev.score != null) {
      const score = document.createElement('span')
      score.className = 'chip-score'
      score.textContent = Math.round(ev.score * 100) + '%'
      chip.appendChild(score)
    }
    detectionsEl.appendChild(chip)
  }

  const extras = []
  const subLabels = [...new Set(events.flatMap(e => e.subLabel ? [e.subLabel] : []))]
  const plates = [...new Set(events.flatMap(e => e.plate ? [e.plate] : []))]
  const zones = [...new Set(events.flatMap(e => e.zones || []))]
  if (subLabels.length) extras.push('👤 ' + subLabels.join(', '))
  if (plates.length) extras.push('🔢 ' + plates.join(', '))
  if (zones.length) extras.push('📍 ' + zones.join(', '))
  infoEl.textContent = extras.join('   ')
  infoEl.style.display = extras.length ? 'block' : 'none'
}

function createStream(url) {
  const el = document.createElement('video-stream')
  el.background = true
  el.mode = 'webrtc,mse'
  el.src = url
  return el
}

function configureVideo(target, muted, onPlaying) {
  if (!target.isConnected) return
  if (!target.video) {
    requestAnimationFrame(() => configureVideo(target, muted, onPlaying))
    return
  }
  target.video.muted = muted
  target.video.controls = false
  target.video.disableRemotePlayback = true
  target.video.addEventListener('playing', () => onPlaying(target.video), { once: true })
}

function startStream(url, muted) {
  stopStream()
  streamPlaying = false
  streamFailed = false
  stream = createStream(url)
  videoBox.appendChild(stream)
  configureVideo(stream, muted, (video) => {
    streamPlaying = true
    clearTimeout(streamWatchdog)
    poster.style.opacity = '0'
    if (video.videoWidth && video.videoHeight) window.overlay.resize(video.videoWidth / video.videoHeight)
    drawBoxes()
  })
  streamWatchdog = setTimeout(() => {
    if (!streamPlaying) {
      streamFailed = true
      window.overlay.streamFailed()
    }
  }, STREAM_TIMEOUT_MS)
}

function stopStream() {
  clearTimeout(streamWatchdog)
  if (stream) {
    stream.ondisconnect()
    stream.remove()
    stream = null
  }
}

function freshUrl(url) {
  return url + (url.includes('?') ? '&' : '?') + 't=' + Date.now()
}

function stopLive() {
  for (const tile of liveTiles) {
    clearTimeout(tile.watchdog)
    if (tile.stream) {
      tile.stream.ondisconnect()
      tile.stream.remove()
    }
  }
  liveTiles = []
  gridEl.innerHTML = ''
  gridEl.classList.add('hidden')
  card.classList.remove('live')
}

function startTileStream(tile) {
  clearTimeout(tile.watchdog)
  if (tile.stream) {
    tile.stream.ondisconnect()
    tile.stream.remove()
  }
  tile.playing = false
  tile.failed = false
  tile.stream = createStream(tile.camera.streamUrl)
  tile.zoomEl.insertBefore(tile.stream, tile.zoomEl.firstChild)
  configureVideo(tile.stream, tile.muted, (video) => {
    tile.playing = true
    clearTimeout(tile.watchdog)
    tile.poster.style.opacity = '0'
    if (liveTiles.length === 1 && video.videoWidth && video.videoHeight) {
      window.overlay.resize(video.videoWidth / video.videoHeight)
    }
  })
  tile.watchdog = setTimeout(() => {
    if (!tile.playing) {
      tile.failed = true
      window.overlay.streamFailed()
    }
  }, STREAM_TIMEOUT_MS)
}

function loadTilePoster(tile) {
  tile.posterFailed = false
  if (tile.camera.poster) {
    tile.poster.style.opacity = '1'
    tile.poster.src = freshUrl(tile.camera.poster)
  } else {
    tile.poster.style.opacity = '0'
  }
}

function buildTile(camera, muted) {
  const el = document.createElement('div')
  el.className = 'tile'
  const zoomEl = document.createElement('div')
  zoomEl.className = 'tile-zoom'
  const img = document.createElement('img')
  img.className = 'tile-poster'
  img.alt = ''
  zoomEl.appendChild(img)
  const name = document.createElement('span')
  name.className = 'tile-name'
  name.textContent = camera.name
  el.append(zoomEl, name)
  const tile = { camera, muted, el, zoomEl, zoom: createZoom(zoomEl), poster: img, stream: null, watchdog: null, playing: false, failed: false, posterFailed: false }
  img.addEventListener('error', () => {
    if (!img.getAttribute('src')) return
    tile.posterFailed = true
    window.overlay.streamFailed()
  })
  if (camera.clickUrl) el.classList.add('clickable')
  return tile
}

function clearActions() {
  for (const b of haButtons) {
    clearTimeout(b.armTimer)
    clearTimeout(b.flashTimer)
    clearTimeout(b.cooldownTimer)
    clearTimeout(b.transitionTimer)
  }
  haButtons = []
  haActive = false
  actionsEl.innerHTML = ''
  actionsEl.classList.add('hidden')
}

function addActions(container, camera, buttons) {
  if (!camera || !Array.isArray(buttons) || !buttons.length) return
  haActive = true
  haShownAt = Date.now()
  for (const spec of buttons) {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'ha-btn'
    const icon = document.createElement('span')
    icon.className = 'ha-icon'
    icon.textContent = spec.icon || ''
    const label = document.createElement('span')
    label.className = 'ha-label'
    label.textContent = spec.label
    const stateEl = document.createElement('span')
    stateEl.className = 'ha-state'
    const dot = document.createElement('span')
    dot.className = 'ha-dot'
    const text = document.createElement('span')
    text.className = 'ha-text'
    stateEl.append(dot, text)
    el.append(icon, label, stateEl)
    const b = {
      camera,
      id: spec.id,
      label: spec.label,
      confirm: !!spec.confirm,
      el,
      text,
      state: null,
      error: null,
      busy: false,
      armed: false,
      flash: null,
      transition: null,
      cooldownUntil: 0,
      armTimer: null,
      flashTimer: null,
      cooldownTimer: null,
      transitionTimer: null
    }
    haButtons.push(b)
    container.appendChild(el)
    updateAction(b)
  }
  container.classList.remove('hidden')
}

// In a live view grid each tile carries its own camera's buttons, at its bottom right
// like on a pop-up.
function addTileActions(tile) {
  const buttons = tile.camera.buttons
  if (!Array.isArray(buttons) || !buttons.length) return
  const box = document.createElement('div')
  box.className = 'tile-actions'
  wireActions(box)
  tile.el.appendChild(box)
  addActions(box, tile.camera.id, buttons)
}

function updateAction(b) {
  const s = b.state || {}
  let text = s.text || ''
  if (b.transition) text = b.transition.text
  if (b.armed) text = 'Click again'
  if (b.flash === 'err') text = 'Failed'
  b.text.textContent = text
  const cls = b.el.classList
  cls.toggle('has-state', !!text)
  cls.toggle('kind-door', s.kind === 'door')
  cls.toggle('kind-lock', s.kind === 'lock')
  cls.toggle('active', s.active === true || !!b.transition)
  cls.toggle('unavailable', s.available === false)
  cls.toggle('pending', b.busy)
  cls.toggle('armed', b.armed)
  cls.toggle('ok', b.flash === 'ok')
  cls.toggle('err', b.flash === 'err')
  cls.toggle('cooldown', !b.busy && b.cooldownUntil > Date.now())
  const problem = b.error || s.error
  b.el.title = problem ? `${b.label}: ${problem}` : (s.text ? `${b.label}: ${s.text}` : b.label)
}

function flashAction(b, kind, ms) {
  b.flash = kind
  clearTimeout(b.flashTimer)
  b.flashTimer = setTimeout(() => {
    b.flash = null
    updateAction(b)
  }, ms)
  updateAction(b)
}

// The button says Opening or Closing until the state sensor flips, so a gate that
// ignored the pulse is easy to spot.
function startTransition(b, wasOpen) {
  b.transition = { from: wasOpen, text: wasOpen ? 'Closing…' : 'Opening…' }
  clearTimeout(b.transitionTimer)
  b.transitionTimer = setTimeout(() => {
    b.transition = null
    updateAction(b)
  }, HA_TRANSITION_MS)
  updateAction(b)
}

function extendDismiss() {
  if (dismissTimer) scheduleDismiss(dismissSeconds)
}

async function pressAction(b) {
  const wasOpen = b.state && b.state.kind === 'door' && typeof b.state.active === 'boolean' ? b.state.active : null
  b.busy = true
  b.error = null
  b.flash = null
  updateAction(b)
  extendDismiss()
  let result
  try {
    result = await window.overlay.haPress(b.camera, b.id)
  } catch (err) {
    result = { error: 'Peek could not send the press.' }
  }
  if (!haButtons.includes(b)) return
  b.busy = false
  b.cooldownUntil = Date.now() + HA_COOLDOWN_MS
  clearTimeout(b.cooldownTimer)
  b.cooldownTimer = setTimeout(() => updateAction(b), HA_COOLDOWN_MS)
  if (result && result.ok) {
    flashAction(b, 'ok', HA_RESULT_MS)
    if (wasOpen !== null) startTransition(b, wasOpen)
  } else {
    b.error = (result && result.error) || 'The press failed.'
    flashAction(b, 'err', HA_ERROR_MS)
  }
  extendDismiss()
}

function showLive(data) {
  clearTimeout(dismissTimer)
  clearTimeout(hideTimer)
  hideTimer = null
  resetTimerBar()
  clearBoxes()
  stopStream()
  clearActions()
  stopLive()
  videoZoom.reset()
  activeEvents.clear()
  colorMap.clear()
  colorIndex = 0
  activeStreamUrl = null
  activeClickUrl = null
  lastShownEvent = null
  card.classList.remove('clickable')

  const count = data.cameras.length
  const cols = Math.ceil(Math.sqrt(count))
  gridEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`
  gridEl.style.gridTemplateRows = `repeat(${Math.ceil(count / cols)}, 1fr)`
  gridEl.classList.toggle('single', count === 1)
  camEl.textContent = count === 1 ? data.cameras[0].name : 'Live view'

  for (const camera of data.cameras) {
    const tile = buildTile(camera, data.muted)
    liveTiles.push(tile)
    gridEl.appendChild(tile.el)
    loadTilePoster(tile)
    startTileStream(tile)
  }

  if (count === 1) addActions(actionsEl, data.cameras[0].id, data.cameras[0].buttons)
  else for (const tile of liveTiles) addTileActions(tile)

  card.classList.add('live')
  gridEl.classList.remove('hidden')
  card.classList.remove('hidden')
  requestAnimationFrame(() => card.classList.add('show'))
}

function scheduleDismiss(seconds) {
  clearTimeout(dismissTimer)
  dismissTimer = null
  if (menuOpen) {
    pendingDismiss = seconds
    return
  }
  dismissSeconds = seconds
  dismissTimer = setTimeout(hide, seconds * 1000)
  startTimerBar(seconds)
}

function show(event) {
  clearTimeout(dismissTimer)
  dismissTimer = null
  pendingDismiss = 0
  clearTimeout(hideTimer)
  hideTimer = null
  if (card.classList.contains('live')) stopLive()
  lastShownEvent = event

  const reuseCard = card.classList.contains('show') && event.streamUrl === activeStreamUrl

  if (!reuseCard || !event.showAllObjectsInFrame) {
    activeEvents.clear()
    activeStreamUrl = event.streamUrl
  }

  activeClickUrl = event.clickUrl || null
  card.classList.toggle('clickable', !!activeClickUrl)

  assignColor(event.id)
  activeEvents.set(event.id, event)
  renderDetections()
  drawBoxes()
  showTimerBarActive()

  if (reuseCard) return

  clearActions()
  addActions(actionsEl, event.camera, event.buttons)
  videoZoom.reset()
  drawBoxes()
  posterFailed = false
  if (event.poster) {
    poster.style.opacity = '1'
    poster.src = event.poster + (event.poster.includes('?') ? '&' : '?') + 't=' + Date.now()
  } else {
    poster.style.opacity = '0'
    poster.removeAttribute('src')
  }
  startStream(event.streamUrl, !event.sound)
  card.classList.remove('hidden')
  requestAnimationFrame(() => card.classList.add('show'))
}

function hide() {
  clearTimeout(dismissTimer)
  dismissTimer = null
  pendingDismiss = 0
  resetTimerBar()
  clearBoxes()
  activeEvents.clear()
  colorMap.clear()
  colorIndex = 0
  activeStreamUrl = null
  activeClickUrl = null
  haActive = false
  card.classList.remove('clickable')
  card.classList.remove('show')
  clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    hideTimer = null
    clearActions()
    stopStream()
    stopLive()
    videoZoom.reset()
    card.classList.add('hidden')
    window.overlay.hide()
  }, 320)
}

window.overlay.onEvent((event) => {
  if (event.type === 'new') {
    show(event)
  } else if (event.type === 'update' && activeEvents.has(event.id)) {
    activeEvents.set(event.id, event)
    renderDetections()
    drawBoxes()
  } else if (event.type === 'end' && activeEvents.has(event.id)) {
    activeEvents.delete(event.id)
    colorMap.delete(event.id)
    if (activeEvents.size > 0) {
      renderDetections()
      drawBoxes()
    } else {
      clearBoxes()
      if (event.dismiss > 0) scheduleDismiss(event.dismiss)
    }
  }
})

poster.addEventListener('error', () => {
  if (!card.classList.contains('show')) return
  posterFailed = true
  window.overlay.streamFailed()
})

window.overlay.onLiveOpen((data) => showLive(data))

window.overlay.onLiveClose((opts) => {
  if (opts.animate) {
    hide()
    return
  }
  if (!card.classList.contains('live')) return
  clearTimeout(hideTimer)
  hideTimer = null
  clearActions()
  stopLive()
  card.classList.remove('show')
  card.classList.add('hidden')
})

window.overlay.onDismiss(() => {
  if (card.classList.contains('show') && !card.classList.contains('live')) hide()
})

window.overlay.onReauth(() => {
  if (card.classList.contains('live')) {
    for (const tile of liveTiles) {
      if (tile.posterFailed) loadTilePoster(tile)
      if (tile.failed) startTileStream(tile)
    }
    return
  }
  if (!card.classList.contains('show') || !lastShownEvent) return
  if (posterFailed && lastShownEvent.poster) {
    posterFailed = false
    poster.style.opacity = '1'
    poster.src = lastShownEvent.poster + (lastShownEvent.poster.includes('?') ? '&' : '?') + 't=' + Date.now()
  }
  if (streamFailed) {
    startStream(lastShownEvent.streamUrl, !lastShownEvent.sound)
  }
})

closeBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  hide()
})

function onActionClick(e) {
  e.stopPropagation()
  const el = e.target.closest('.ha-btn')
  const b = el && haButtons.find(x => x.el === el)
  if (!b || !haActive) return
  const now = Date.now()
  if (now - haShownAt < HA_GUARD_MS || b.busy || now < b.cooldownUntil) return
  if (b.state && b.state.available === false) return
  if (b.confirm && !b.armed) {
    b.armed = true
    clearTimeout(b.armTimer)
    b.armTimer = setTimeout(() => {
      b.armed = false
      updateAction(b)
    }, HA_CONFIRM_MS)
    updateAction(b)
    extendDismiss()
    return
  }
  b.armed = false
  clearTimeout(b.armTimer)
  pressAction(b)
}

// Clicks on a button must not reach the card, which would open Frigate, pan or reset zoom.
function wireActions(container) {
  container.addEventListener('click', onActionClick)
  container.addEventListener('dblclick', (e) => e.stopPropagation())
  container.addEventListener('pointerdown', (e) => e.stopPropagation())
}

wireActions(actionsEl)

// Keeps the pop-up's detections and info clear of the buttons as their width changes,
// such as Closed becoming Opening…. A hidden #actions measures 0.
new ResizeObserver(() => {
  const width = actionsEl.offsetWidth
  card.style.setProperty('--actions-w', width ? width + 12 + 'px' : '0px')
}).observe(actionsEl)

window.overlay.onHaState((data) => {
  if (!data || !haActive || !Array.isArray(data.states)) return
  for (const s of data.states) {
    const b = haButtons.find(x => x.camera === data.camera && x.id === s.id)
    if (!b) continue
    b.state = s
    if (b.transition && typeof s.active === 'boolean' && s.active !== b.transition.from) {
      b.transition = null
      clearTimeout(b.transitionTimer)
    }
    updateAction(b)
  }
})

// Right-click shows the tray menu here, so its options are a click away without the taskbar.
card.addEventListener('contextmenu', (e) => {
  e.preventDefault()
  if (!placementEl.classList.contains('hidden') || menuOpen) return
  menuOpen = true
  if (dismissTimer) {
    clearTimeout(dismissTimer)
    dismissTimer = null
    pendingDismiss = dismissSeconds
    showTimerBarActive()
  }
  window.overlay.showMenu()
})

window.overlay.onMenuClosed(() => {
  menuOpen = false
  const seconds = pendingDismiss
  pendingDismiss = 0
  if (seconds > 0 && card.classList.contains('show') && !card.classList.contains('live') && activeEvents.size === 0) {
    scheduleDismiss(seconds)
  }
})

function tileAt(target) {
  const el = target.closest('.tile')
  return el ? liveTiles.find(t => t.el === el) : null
}

function zoomFor(target) {
  if (!card.classList.contains('live')) return videoZoom
  const tile = tileAt(target)
  return tile ? tile.zoom : null
}

function clickUrlFor(target) {
  if (!card.classList.contains('live')) return activeClickUrl
  const tile = tileAt(target)
  return tile ? tile.camera.clickUrl : null
}

card.addEventListener('wheel', (e) => {
  e.preventDefault()
  if (e.ctrlKey) {
    window.overlay.scaleBy(Math.exp(-e.deltaY * RESIZE_RATE))
    return
  }
  const zoom = zoomFor(e.target)
  if (!zoom) return
  const rect = zoom.el.parentElement.getBoundingClientRect()
  zoom.zoomAt(Math.exp(-e.deltaY * ZOOM_RATE), e.clientX - rect.left, e.clientY - rect.top)
  if (zoom === videoZoom) drawBoxes()
}, { passive: false })

card.addEventListener('pointerdown', (e) => {
  suppressClick = false
  if (e.button !== 0 || e.target.closest('#close')) return
  const zoom = zoomFor(e.target)
  if (!zoom || !zoom.zoomed) return
  drag = { zoom, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false }
})

window.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return
  const dx = e.clientX - drag.x
  const dy = e.clientY - drag.y
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
    drag.moved = true
    card.setPointerCapture(drag.id)
    card.classList.add('panning')
  }
  drag.zoom.panBy(dx, dy)
  drag.x = e.clientX
  drag.y = e.clientY
})

function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return
  if (drag.moved) suppressClick = true
  card.classList.remove('panning')
  drag = null
}

card.addEventListener('dragstart', (e) => e.preventDefault())

window.addEventListener('pointerup', endDrag)
window.addEventListener('pointercancel', endDrag)

card.addEventListener('click', (e) => {
  if (suppressClick) {
    suppressClick = false
    return
  }
  if (e.detail > 1) return
  const url = clickUrlFor(e.target)
  if (!url) return
  const zoom = zoomFor(e.target)
  if (!zoom || !zoom.zoomed) {
    window.overlay.openUrl(url)
    return
  }
  clearTimeout(pendingClick)
  pendingClick = setTimeout(() => {
    pendingClick = null
    window.overlay.openUrl(url)
  }, DBLCLICK_WAIT_MS)
})

card.addEventListener('dblclick', (e) => {
  clearTimeout(pendingClick)
  pendingClick = null
  const zoom = zoomFor(e.target)
  if (!zoom) return
  zoom.reset()
  if (zoom === videoZoom) drawBoxes()
})

window.addEventListener('resize', () => {
  videoZoom.refit()
  for (const tile of liveTiles) tile.zoom.refit()
  drawBoxes()
})

window.overlay.onMode((mode) => {
  placementEl.classList.toggle('hidden', mode !== 'placement')
})

placementLock.addEventListener('click', () => window.overlay.lockPlacement())
placementCancel.addEventListener('click', () => window.overlay.cancelPlacement())
