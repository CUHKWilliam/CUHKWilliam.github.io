'use strict'

const $ = selector => document.querySelector(selector)
const all = selector => Array.from(document.querySelectorAll(selector))
const decimal = (n, digits = 1) => n.toLocaleString('en-US', {
  minimumFractionDigits: digits, maximumFractionDigits: digits
})

const network = navigator.connection
const saveBandwidth = network?.saveData || /^(slow-2g|2g|3g)$/.test(network?.effectiveType)
const compact = saveBandwidth || matchMedia('(max-width: 760px), (pointer: coarse)').matches
const prefersStill = matchMedia('(prefers-reduced-motion: reduce)').matches
const overlayOpen = () => Boolean(document.querySelector('dialog[open]'))

// preload="none" is only a hint. Keep URLs off the media element until use.
function attachVideo(video) {
  if (!video.hasAttribute('src')) {
    let url = video.canPlayType('video/mp4') || !video.dataset.webm ? video.dataset.src : video.dataset.webm
    if (compact && (url.endsWith('.mp4') || video.id === 'wall') && !url.startsWith('data:')) {
      url = url.replace(/[^/]+$/, 'compact/$&')
    }
    video.src = url
  }
  return video
}

function prepareMedia() {
  const posters = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue
      target.poster = target.dataset.poster
      posters.unobserve(target)
    }
  }, {rootMargin: '160px 0px'})
  for (const video of all('video[data-poster]')) {
    posters.observe(video)
    if (video.controls) {
      for (const event of ['pointerdown', 'keydown']) {
        video.addEventListener(event, () => attachVideo(video), {once: true})
      }
    }
  }
}

const scripts = new Map()
function loadData(url) {
  if (!scripts.has(url)) scripts.set(url, new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.onload = resolve
    script.onerror = () => {
      scripts.delete(url)
      script.remove()
      reject(new Error('Cannot load ' + url))
    }
    script.src = url
    document.head.append(script)
  }))
  return scripts.get(url)
}

function whenNear(selector, init) {
  const nodes = all(selector)
  const observer = new IntersectionObserver(async entries => {
    if (!entries.some(e => e.isIntersecting)) return
    observer.disconnect()
    const url = nodes[0].dataset.script
    if (url) {
      try {
        await loadData(url)
      } catch {
        const retry = document.createElement('button')
        retry.className = 'action'
        retry.textContent = 'Retry loading replay'
        retry.onclick = () => { retry.remove(); whenNear(selector, init) }
        entries.find(e => e.isIntersecting).target.prepend(retry)
        return
      }
    }
    init()
  }, {rootMargin: '650px 0px'})
  nodes.forEach(node => observer.observe(node))
}

function liveLab() {
  const dialog = $('#live-lab')
  const link = $('#launch-lab')
  const mount = $('#lab-mount')
  if (!dialog.showModal) return
  link.onclick = event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    dialog.showModal()
    const message = document.createElement('p')
    message.textContent = 'Loading the interactive simulation…'
    const frame = document.createElement('iframe')
    frame.title = 'Interactive tabletop manipulation'
    frame.allow = 'fullscreen'
    frame.onload = () => message.remove()
    frame.src = link.href
    mount.replaceChildren(message, frame)
  }
  // Removing the browsing context stops the simulation worker and WebGL draws.
  dialog.onclose = () => mount.replaceChildren()
  dialog.onclick = event => { if (event.target === dialog) dialog.close() }
}

function gallery() {
  const wall = $('#wall')
  const button = $('#motion')
  // The small, silent hero plays independently of the gallery's data budget.
  let enabled = true
  let inView = !('IntersectionObserver' in window)
  let attempt = 0

  const dialog = $('#gallery')
  const grid = $('#sample-grid')
  const statusEl = $('#gallery-status')
  const playAllBtn = $('#gallery-playall')
  const searchInput = $('#gallery-search')
  const filterBtns = all('.gallery-filters button')
  const focusBox = $('#sample-focus')
  const focusVideo = $('#focus-video')
  const focusTitle = $('#focus-title')
  const focusMeta = $('#focus-meta')

  let items = []
  let hand = 'sharpa'
  let background = 'sharpa'
  let requestId = 0
  const handButtons = all('[data-hand]')
  const path = () => hand === 'et2' ? 'et2/' : ''
  async function selectHand(next) {
    const id = ++requestId
    closeFocus()
    clearGrid()
    hand = next
    items = []
    activeDataset = 'ALL'
    searchInput.value = ''
    filterBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.ds === 'ALL')))
    handButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.hand === next)))
    statusEl.textContent = 'Loading motions…'
    try {
      if (hand === 'sharpa' && typeof SAMPLES === 'undefined') await loadData(dialog.dataset.script)
      if (hand === 'et2' && typeof ET2_SAMPLES === 'undefined') await loadData('et2/samples.js')
      if (id !== requestId || !dialog.open) return
      items = hand === 'et2' ? ET2_SAMPLES : SAMPLES
      for (const btn of filterBtns) {
        const ds = btn.dataset.ds
        const count = ds === 'ALL' ? items.length : items.filter(row => row[2] === ds).length
        btn.querySelector('span').textContent = count
        btn.hidden = !count
      }
      buildGrid()
    } catch {
      if (id === requestId) statusEl.textContent = 'Could not load. Select the hand to retry.'
    }
  }
  handButtons.forEach(b => b.onclick = () => selectHand(b.dataset.hand))
  for (const b of all('[data-wall]')) b.onclick = () => {
    if (background === b.dataset.wall) return
    background = b.dataset.wall
    for (const tab of all('[data-wall]')) tab.setAttribute('aria-pressed', String(tab === b))
    const base = background === 'et2' ? 'et2/wall' : 'wall'
    wall.pause()
    wall.removeAttribute('src')
    wall.poster = base + '.webp'
    wall.dataset.src = base + '.mp4'
    wall.dataset.webm = base + '.webm'
    wall.load()
    sync()
  }
  let activeDataset = 'ALL'
  let filtered = []
  let gridPlaying = !saveBandwidth && !prefersStill
  let focusIndex = -1
  let scrollTop = 0
  let rendered = 0
  let timer
  const visible = new Set()
  const playing = new Map()
  const limit = compact ? 1 : 4
  const batch = compact ? 12 : 30

  function clipUrl(entry, focus = false) {
    const webm = focusVideo.canPlayType('video/webm; codecs="vp9"')
    if (!webm || (focus && focusVideo.canPlayType('video/mp4'))) return path() + 'replays/' + entry[1] + '.mp4'
    return path() + 'samples/' + entry[1] + '.webm'
  }

  function updateStatus() {
    playAllBtn.textContent = gridPlaying ? 'Pause previews' : 'Play previews'
    playAllBtn.hidden = !focusBox.hidden
    statusEl.textContent = focusBox.hidden ? filtered.length + ' motions' : (focusIndex + 1) + ' / ' + filtered.length
  }

  // A slot is held for the entire preview, including buffering and playback.
  function release(tile) {
    const video = playing.get(tile)
    if (!video) return
    playing.delete(tile)
    video.onplaying = video.onerror = null
    video.pause()
    video.removeAttribute('src')
    video.load()
    video.remove()
    tile.classList.remove('ready')
  }

  function stopPreviews() {
    clearTimeout(timer)
    playing.forEach((_, tile) => release(tile))
  }

  function playVisible() {
    if (!gridPlaying || !dialog.open || !focusBox.hidden || document.hidden) return
    const tiles = [...visible].sort((a, b) => a.index - b.index)
    for (const tile of tiles) {
      if (playing.size >= limit) break
      if (playing.has(tile) || !tile.isConnected) continue
      const video = document.createElement('video')
      video.muted = video.loop = video.playsInline = true
      video.onplaying = () => tile.classList.add('ready')
      video.onerror = () => release(tile)
      playing.set(tile, video)
      tile.firstElementChild.append(video)
      video.src = clipUrl(filtered[tile.index])
      video.play().catch(() => {
        if (playing.get(tile) === video) release(tile)
      })
    }
  }

  function previewAfterScroll() {
    clearTimeout(timer)
    timer = setTimeout(playVisible, 150)
  }

  const observer = new IntersectionObserver(entries => {
    if (!dialog.open || !focusBox.hidden) return
    for (const {target: tile, isIntersecting, intersectionRatio} of entries) {
      if (!tile.isConnected) continue
      if (isIntersecting && intersectionRatio >= .5) {
        visible.add(tile)
        const pos = Number(filtered[tile.index][0]) - 1
        const media = tile.firstElementChild
        if (!media.style.backgroundImage) {
          media.style.backgroundImage = 'url("' + thumbnail(Math.floor(pos / 8)) + '")'
          media.style.backgroundPosition = (pos % 4) * 100 / 3 + '% ' + (pos % 8 < 4 ? 0 : 100) + '%'
        }
      } else {
        visible.delete(tile)
        release(tile)
      }
    }
    previewAfterScroll()
  }, {root: grid, threshold: .5})

  function thumbnail(group) {
    return path() + 'thumbs/' + group + '.webp'
  }

  const more = new IntersectionObserver(entries => {
    if (dialog.open && focusBox.hidden && entries.some(e => e.target === grid.lastElementChild && e.isIntersecting)) appendBatch()
  }, {root: grid, rootMargin: '0px 0px 160px'})

  function appendBatch() {
    more.disconnect()
    const frag = document.createDocumentFragment()
    const end = Math.min(filtered.length, rendered + batch)
    for (; rendered < end; rendered++) {
      const index = rendered
      const entry = filtered[index]
      const tile = document.createElement('button')
      tile.type = 'button'
      tile.className = 'sample-tile'
      tile.index = index
      const shortName = entry[1].replace(/^(hot3d|oakink|taco|arctic_dataset)_/i, '')
      tile.innerHTML =
        '<div class="sample-media">' +
          '<div class="sample-badge"><span>#' + entry[0] + ' · ' + entry[2] + '</span><b>' + entry[4].toFixed(1) + ' cm</b></div>' +
        '</div>' +
        '<div class="sample-cap"><strong title="' + entry[1] + '">' + shortName + '</strong><span>' + entry[3].toFixed(1) + 's</span></div>'
      tile.onclick = () => openFocus(index)
      frag.appendChild(tile)
      observer.observe(tile)
    }
    grid.appendChild(frag)
    if (rendered < filtered.length) more.observe(grid.lastElementChild)
  }

  function openFocus(idx) {
    if (idx < 0 || idx >= filtered.length) return
    if (focusBox.hidden) {
      scrollTop = grid.scrollTop
      stopPreviews()
      visible.clear()
      observer.disconnect()
      more.disconnect()
      grid.hidden = true
      focusBox.hidden = false
    }
    focusIndex = idx
    const entry = filtered[idx]
    focusTitle.textContent = (hand === 'et2' ? 'ET2 hand · #' : 'Sharpa hand · #') + entry[0] + ' · ' + entry[1]
    focusMeta.textContent = entry[2] + ' · ' + entry[3].toFixed(1) + ' s · peak ' + entry[4].toFixed(1) + ' cm / ' + entry[5].toFixed(1) + '°'
    focusVideo.src = clipUrl(entry, true)
    focusVideo.play().catch(() => {})
    $('#focus-prev').disabled = idx === 0
    $('#focus-next').disabled = idx === filtered.length - 1
    updateStatus()
  }

  function closeFocus() {
    if (focusBox.hidden) return
    focusIndex = -1
    focusVideo.pause()
    focusVideo.removeAttribute('src')
    focusVideo.load()
    focusBox.hidden = true
    grid.hidden = false
    grid.scrollTop = scrollTop
    if (dialog.open) {
      for (const tile of grid.children) observer.observe(tile)
      if (rendered < filtered.length) more.observe(grid.lastElementChild)
    }
    updateStatus()
  }

  function clearGrid() {
    stopPreviews()
    observer.disconnect()
    more.disconnect()
    visible.clear()
    grid.replaceChildren()
    rendered = 0
  }

  function buildGrid() {
    clearGrid()
    const q = searchInput.value.trim().toLowerCase()
    filtered = items.filter(entry => {
      if (activeDataset !== 'ALL' && entry[2] !== activeDataset) return false
      return !q || entry[0].includes(q) || entry[1].toLowerCase().includes(q) || entry[2].toLowerCase().includes(q)
    })
    if (filtered.length) appendBatch()
    else grid.innerHTML = '<div class="sample-empty">No matching motions.</div>'
    grid.scrollTop = 0
    updateStatus()
  }

  if (typeof dialog.showModal === 'function') {
    for (const trigger of all('[data-gallery]')) trigger.addEventListener('click', async () => {
      dialog.showModal()
      sync()
      await selectHand(trigger.dataset.gallery || background)
    })
    dialog.addEventListener('close', () => {
      ++requestId
      closeFocus()
      clearGrid()
      sync()
    })
    dialog.addEventListener('click', event => {
      if (event.target === dialog) dialog.close()
    })
  }
  grid.addEventListener('scroll', previewAfterScroll, {passive: true})
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopPreviews()
    else playVisible()
  })
  filterBtns.forEach(btn => {
    btn.onclick = () => {
      activeDataset = btn.dataset.ds
      filterBtns.forEach(b => b.setAttribute('aria-pressed', String(b === btn)))
      if (!focusBox.hidden) closeFocus()
      buildGrid()
    }
  })
  searchInput.oninput = () => {
    if (!focusBox.hidden) closeFocus()
    buildGrid()
  }
  playAllBtn.onclick = () => {
    gridPlaying = !gridPlaying
    if (gridPlaying) playVisible()
    else stopPreviews()
    updateStatus()
  }
  $('#focus-close').onclick = closeFocus
  $('#focus-prev').onclick = () => openFocus(focusIndex - 1)
  $('#focus-next').onclick = () => openFocus(focusIndex + 1)
  dialog.addEventListener('keydown', event => {
    if (focusBox.hidden || event.target === searchInput) return
    if (event.key === 'ArrowLeft' && focusIndex > 0) {
      event.preventDefault()
      openFocus(focusIndex - 1)
    } else if (event.key === 'ArrowRight' && focusIndex < filtered.length - 1) {
      event.preventDefault()
      openFocus(focusIndex + 1)
    }
  })

  function render() {
    button.hidden = false
    button.textContent = enabled ? 'Pause background' : 'Play background'
    button.classList.toggle('playing', enabled)
  }
  function sync() {
    const id = ++attempt
    render()
    wall.autoplay = enabled && inView && !overlayOpen() && !document.hidden
    if (!wall.autoplay) return wall.pause()
    wall.muted = true
    attachVideo(wall).play().catch(error => {
      if (id !== attempt || error.name === 'AbortError') return
      wall.autoplay = false
      enabled = false
      render()
    })
  }
  button.onclick = () => {
    enabled = !enabled
    sync()
  }
  document.addEventListener('visibilitychange', sync)
  $('#live-lab').addEventListener('toggle', sync)
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      inView = entries.at(-1).isIntersecting
      sync()
    }).observe($('.hero'))
  }
  sync()
}

function bindSwipe(slides, move) {
  slides.onkeydown = event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    move(event.key === 'ArrowRight' ? 1 : -1)
  }
  let drag
  slides.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return
    slides.setPointerCapture(event.pointerId)
    drag = {id: event.pointerId, x: event.clientX, y: event.clientY}
  }
  slides.onpointerup = event => {
    if (drag?.id !== event.pointerId) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    drag = null
    if (Math.abs(dx) > Math.max(32, Math.abs(dy))) move(dx < 0 ? 1 : -1)
  }
  slides.onpointercancel = () => { drag = null }
  let wheelDistance = 0
  let wheelTimer
  slides.addEventListener('wheel', event => {
    if (Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
    event.preventDefault()
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => { wheelDistance = 0 }, 160)
    if (wheelDistance === null) return
    wheelDistance += event.deltaX
    if (Math.abs(wheelDistance) > 30) {
      move(Math.sign(wheelDistance))
      wheelDistance = null
    }
  }, {passive: false})
}

// Track explicit pauses separately from suspension while the figure is off screen.
function autoLoop(element, start, stop, threshold = .2) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let wanted = !reduced.matches && !saveBandwidth
  let visible = false
  let running = false
  function sync() {
    const next = wanted && visible && !document.hidden && !overlayOpen()
    if (running === next) return
    running = next
    if (running) start()
    else stop()
  }
  new IntersectionObserver(entries => {
    visible = entries.at(-1).intersectionRatio >= threshold
    sync()
  }, {threshold}).observe(element)
  document.addEventListener('visibilitychange', sync)
  $('#live-lab').addEventListener('toggle', sync)
  $('#gallery')?.addEventListener('toggle', sync)
  reduced.addEventListener('change', () => { if (reduced.matches) set(false) })
  function set(value) { wanted = value; sync() }
  function toggle() {
    if (!visible) element.scrollIntoView({block: 'center'})
    set(!running)
  }
  return {set, toggle, get running() { return running }}
}

function tickPlayer(key, container, examples, paint, setup) {
  const videos = Array.from(container.querySelectorAll('video'))
  const range = $('#' + key + '-frame')
  const play = $('#' + key + '-play')
  const next = $('#' + key + '-next')
  const back = $('#' + key + '-back')
  const clock = $('#' + key + '-time')
  const figure = container.closest('figure')
  const buttons = Array.from(figure.querySelectorAll('.grip-cases button'))
  let active, clip, record, current, request
  function show(i) {
    i = Math.min(record.frames.length - 1, Math.max(0, i))
    if (i === current) return
    current = i
    range.value = i
    back.disabled = i === 0
    next.disabled = i === record.frames.length - 1
    clock.textContent = ((record.start + i) / 20).toFixed(2) + ' s'
    range.setAttribute('aria-valuetext', clock.textContent)
    paint(record.frames[i], i, record)
  }
  function follow() {
    show(Math.floor(clip.currentTime * record.rate + 1e-5))
    request = requestAnimationFrame(follow)
  }
  function pause() {
    cancelAnimationFrame(request)
    clip.pause()
    play.textContent = 'Play'
  }
  function start() {
    play.textContent = 'Pause'
    attachVideo(clip).play().catch(error => {
      if (error.name !== 'AbortError') loop.set(false)
    })
    follow()
  }
  const loop = autoLoop(container.querySelector('.descent-poses'), start, pause)
  function seek(i) {
    loop.set(false)
    show(i)
    attachVideo(clip).currentTime = (current + .001) / record.rate
  }
  function select(i, autoplay = true) {
    if (clip) pause()
    active = (i + videos.length) % videos.length
    videos.forEach((video, j) => { video.hidden = j !== active })
    clip = videos[active]
    record = examples[active]
    current = -1
    range.max = record.frames.length - 1
    if (clip.readyState) clip.currentTime = 0
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(j === active)))
    setup(record, seek, active)
    show(0)
    if (loop.running) start()
    else if (autoplay && !matchMedia('(prefers-reduced-motion: reduce)').matches) loop.set(true)
  }
  buttons.forEach((button, i) => {
    button.onclick = () => {
      select(i)
      const bounds = clip.getBoundingClientRect()
      if (bounds.bottom > innerHeight || bounds.top < 0) figure.scrollIntoView({block: 'start'})
    }
  })
  bindSwipe(container.querySelector('.descent-poses'), delta => select(active + delta))
  if (key === 'step') $('#inspect-bottle').onclick = () => {
    loop.set(false)
    select(0, false)
    container.scrollIntoView({block: 'center'})
  }
  back.onclick = () => seek(current - 1)
  next.onclick = () => seek(current + 1)
  play.onclick = loop.toggle
  range.oninput = () => seek(Number(range.value))
  select(0, false)
}

function localOptimization() {
  const chart = $('#cost-curve')
  const table = $('#contact-terms')
  const parts = ['Thumb', 'Index', 'Middle', 'Ring', 'Little', 'Palm']
  table.innerHTML = '<div><span>Part</span><span>Gap</span><span>Request</span><span>Predict</span><span>Cost</span></div>' +
    parts.map(name => '<div><span>' + name + '</span><b></b><b></b><b></b><b></b></div>').join('')
  const rows = all('#contact-terms div').slice(1)
  function setup({frames, start}, seek) {
    const top = Math.ceil(Math.max(...frames.map(f => f.cost[0])) / 10) * 10
    const x = i => 36 + 314 * i / (frames.length - 1)
    const y = v => 115 - 102 * v / top
    const lines = frames.map(f => [f.cost[0], f.cost[1] + f.cost[2]])
    chart.innerHTML = [0, top / 2, top].map(v =>
      '<path d="M36 ' + y(v) + 'H350" stroke="var(--line)"/><text x="30" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>'
    ).join('') + [0, frames.length - 1].map((i, j) =>
      '<text x="' + x(i) + '" y="137" text-anchor="' + (j ? 'end' : 'start') + '">' + ((i + start) / 20).toFixed(2) + ' s</text>'
    ).join('') + '<path id="cost-now" stroke="var(--muted)" d="M0 8V115"/>' +
      ['var(--sand)', 'var(--mint)'].map((color, j) =>
        '<polyline fill="none" stroke="' + color + '" stroke-width="2" points="' +
        lines.map((row, i) => x(i) + ',' + y(row[j])).join(' ') + '"/><circle r="4" fill="' + color + '"/>'
      ).join('')
    chart.onclick = event => {
      const px = (event.clientX - chart.getBoundingClientRect().left) * 360 / chart.clientWidth
      seek(Math.round((px - 36) / 314 * (frames.length - 1)))
    }
    const dots = all('#cost-curve circle')
    cursor = i => {
      $('#cost-now').setAttribute('transform', 'translate(' + x(i) + ')')
      dots.forEach((dot, j) => {
        dot.setAttribute('cx', x(i))
        dot.setAttribute('cy', y(lines[i][j]))
      })
    }
  }
  let cursor
  function paint(frame, i) {
    const [before, gaps, motion] = frame.cost
    $('#local-before').textContent = before.toFixed(2)
    $('#local-cost').textContent = (gaps + motion).toFixed(2)
    $('#gap-cost').textContent = gaps.toFixed(2)
    $('#motion-cost').textContent = motion.toFixed(2)
    $('#row-count').textContent = frame.rows.length
    cursor(i)
    rows.forEach((row, digit) => {
      const values = frame.rows.find(r => r[0] === digit)
      row.querySelectorAll('b').forEach((cell, j) => {
        cell.textContent = values ? values[j + 1].toFixed(2) : '—'
      })
    })
  }
  tickPlayer('step', $('.descent'), controlTicks.local, paint, setup)
}

function contactModes() {
  const buttons = all('.mode-jumps [data-mode]')
  function setup({frames}, seek) {
    const path = frames.filter((frame, i) => frame.state !== frames[i - 1]?.state)
    $('#mode-path').textContent = path.map(f => buttons[f.state].textContent).join(' → ')
    buttons.forEach((button, mode) => {
      const first = frames.findIndex(f => f.state === mode)
      button.disabled = first < 0
      button.onclick = () => seek(first)
    })
  }
  const settings = [
    ['Contact solve', 'Off', 'On', 'On'],
    ['Previous correction¹', '0.93', '1.00', '1.00'],
    ['Contact gain', '—', '0.80', '0.80'],
    ['Wrist gain¹', '—', '+0.75', '−0.50'],
    ['Pose gain²', '—', '0.5525', '0.312'],
    ['Previous wrist²', '0.93', '0.42', '1.00'],
    ['Pose adjustment²', '—', '0.58', '1.00'],
    ['Local correction²', '—', '1.00', '0.55']
  ]
  $('#mode-params').innerHTML = settings.map(([name]) =>
    '<div><span>' + name + '</span><b></b></div>').join('')
  const rows = all('#mode-params > div')
  function paint({state, object, count, angle, lag, soon}, i, {frames}) {
    $('#mode-target').textContent = object
    let start = i
    while (start > 0 && frames[start - 1].state === state) start--
    const from = frames[start - 1]?.state ?? state
    $('#mode-count').textContent = count + ' / 5'
    $('#mode-angle').textContent = count >= 2 ? angle.toFixed(1) + '°' : '—'
    $('#mode-error').textContent = lag.toFixed(2) + ' mm'
    $('#mode-soon').textContent = soon ? 'Yes' : 'No'
    $('#mode-name').textContent = buttons[state].textContent
    buttons.forEach((button, j) => button.setAttribute('aria-pressed', String(j === state)))
    rows.forEach((row, j) => {
      const values = settings[j]
      const changed = i - start < 3 && values[from + 1] !== values[state + 1]
      row.classList.toggle('changed', changed)
      row.lastElementChild.textContent = (changed ? values[from + 1] + ' → ' : '') + values[state + 1]
    })
  }
  tickPlayer('fsm', $('.modes .duo'), controlTicks.modes, paint, setup)
}

function planningSteps() {
  const tasks = ['Open a mixer', 'Lift a roller', 'Rotate a coffee pot']
  const effects = ['Hinge angle change', 'Roller height change', 'Coffee pot rotation']
  const rows = all('.finalists > div').slice(1)
  const strip = $('#mpc-sequence')
  const letters = 'ABC'
  let steps
  function setup({frames, start}, seek, task) {
    $('#mpc-task').textContent = tasks[task]
    $('#mpc-effect').textContent = effects[task]
    steps = frames.map(({winner}, i) => {
      const button = document.createElement('button')
      button.textContent = letters[winner]
      button.setAttribute('aria-label', ((start + i) / 20).toFixed(2) + ' s, plan ' + letters[winner])
      button.onclick = () => seek(i)
      return button
    })
    strip.replaceChildren(...steps)
  }
  function paint({winner, nominal, cost, horizon, wrist, motion}, i, record) {
    $('#mpc-look').textContent = horizon + ' ms forecast'
    $('#mpc-choice').textContent = 'Send ' + letters[winner]
    rows.forEach((row, index) => {
      row.classList.toggle('selected', index === winner)
      row.children[1].textContent = decimal(nominal[index], 2)
      row.lastElementChild.textContent = decimal(cost[index], 2)
    })
    $('#mpc-index').textContent = (i + 1) + ' / ' + steps.length
    $('#mpc-wrist').textContent = decimal(wrist, 2) + ' mm'
    $('#mpc-motion').textContent = decimal(motion, 2) + record.unit
    steps.forEach((button, j) => button.setAttribute('aria-pressed', String(i === j)))
  }
  tickPlayer('mpc', $('.planning .duo'), controlTicks.planning, paint, setup)
  $('#open-forecast').onclick = () => { $('#forecast-detail').open = true }
}

// Per-hand mode transitions at 20 Hz, keyed by the corresponding replay.
const replayStates = {
  dino: {"poster":191,"hands":[[[0,"approach"]],[[0,"approach"],[49,"carry"],[357,"approach"]]]},
  laptop: {"poster":686,"hands":[[[0,"approach"],[93,"engage"],[122,"carry"],[172,"engage"],[195,"approach"],[251,"engage"],[312,"carry"],[345,"approach"],[451,"engage"],[475,"carry"],[553,"engage"],[558,"approach"],[621,"engage"],[648,"carry"],[732,"approach"],[837,"engage"],[856,"approach"]],[[0,"approach"],[93,"engage"],[202,"approach"],[258,"engage"],[343,"carry"],[345,"approach"],[451,"engage"],[474,"carry"],[555,"engage"],[572,"approach"],[622,"engage"],[732,"approach"],[837,"engage"],[856,"approach"]]]},
  knife: {"poster":162,"hands":[[[0,"approach"]],[[0,"approach"],[56,"carry"],[179,"approach"]]]},
  pitcher: {"poster":522,"hands":[[[0,"approach"],[17,"carry"],[584,"approach"]],[[0,"approach"],[17,"engage"],[20,"carry"],[584,"approach"]]]}
}

function showHandStates(clip) {
  const key = clip.dataset.replay
  const record = replayStates[key]
  const panel = document.createElement('div')
  panel.className = 'hand-states'
  panel.innerHTML = '<span>Left <b></b></span><time></time><span>Right <b></b></span>'
  clip.after(panel)
  const sides = panel.querySelectorAll('b')
  const clock = panel.querySelector('time')
  function update(tick) {
    clock.textContent = (tick / 20).toFixed(2) + ' s'
    record.hands.forEach((log, i) => {
      const mode = log.findLast(([start]) => start <= tick)[1]
      sides[i].textContent = mode[0].toUpperCase() + mode.slice(1)
      sides[i].dataset.mode = mode
    })
  }
  update(record.poster)
  const showTime = () => update(Math.floor(clip.currentTime * 40 + 1e-5))
  clip.addEventListener('seeked', showTime)
  if (clip.requestVideoFrameCallback) {
    const onFrame = (_, frame) => {
      update(Math.round(frame.mediaTime * 40))
      clip.requestVideoFrameCallback(onFrame)
    }
    clip.requestVideoFrameCallback(onFrame)
  } else {
    clip.addEventListener('timeupdate', showTime)
  }
}

// Each decision contains 75 nominal frames, 100 stress-test frames and 50
// frames of the executed command. Only the chosen pane moves during execution.
function planReplay() {
  const movie = $('#plan-video')
  const play = $('#plan-play')
  const range = $('#plan-frame')
  const times = all('.decision-times button')
  const phases = all('.plan-phases button')
  const panels = all('.plan-costs > div')
  const overlays = all('.plan-overlay span')
  const decisions = [
    {
      "models": [
        [
          283.5,
          "1.13"
        ],
        [
          353.7,
          "0.88"
        ]
      ],
      "scores": [
        [
          158.2363,
          169.1777,
          236.933
        ],
        [
          2938.8006,
          4253.1216,
          352298.5114
        ],
        [
          944.4281,
          1308.9572,
          97078.2483
        ]
      ],
      "duration": 600,
      "rise": 9.6
    },
    {
      "models": [
        [
          278.1,
          "1.15"
        ],
        [
          342.9,
          "0.90"
        ]
      ],
      "scores": [
        [
          137.5189,
          139.5078,
          141.5236
        ],
        [
          762.5555,
          653.171,
          1062.2452
        ],
        [
          325.5629,
          297.4732,
          411.6485
        ]
      ],
      "duration": 550,
      "rise": 11.86
    }
  ]
  let request, current = -1, section = -1
  function paint(frame) {
    if (frame === current) return
    current = frame
    range.value = frame
    const index = Math.floor(frame / 225)
    const offset = frame % 225
    const phase = offset < 75 ? 0 : offset < 175 ? 1 : 2
    const scored = offset >= 136
    const part = index * 4 + (phase === 2 ? 3 : scored ? 2 : phase)
    if (section === part) return
    section = part
    const {models, scores, duration, rise} = decisions[index]
    const winner = scores[2].indexOf(Math.min(...scores[2]))
    const selected = 'ABC'[winner]
    times.forEach((button, j) => button.setAttribute('aria-pressed', String(j === index)))
    phases.forEach((button, j) => button.setAttribute('aria-pressed', String(j === phase)))
    $('#plan-condition').textContent = phase === 2
      ? 'Execute ' + selected + ' · First 50 ms of ' + duration + ' ms'
      : models[phase][0] + ' g · Friction ' + models[phase][1] + ' · ' + duration + ' ms forecast'
    panels.forEach((panel, j) => {
      panel.classList.toggle('chosen', scored && j === winner)
      panel.querySelector('b').textContent = decimal(scores[scored ? 2 : phase][j], 1)
      overlays[j].className = phase === 2 && j !== winner ? 'unused' : scored && j === winner ? 'chosen' : ''
      overlays[j].textContent = phase === 2 && j !== winner ? 'Not sent' : ''
    })
    $('#plan-label').textContent = (scored ? 'Final score' : 'Model cost') + ' × 10⁶'
    $('#plan-note').textContent = phase === 2
      ? 'The bottle rose ' + rise + ' mm. MPC now measures the new state and replans at ' + (index ? '2.15' : '2.10') + ' s.'
      : scored ? (index ? 'B has the lowest combined score, even though A led under the current estimate.' : 'A has the lowest final score. MPC will send only its first 50 ms to the hands.')
      : phase === 1 ? (index ? 'With a heavier bottle and less friction, B now scores better than A.' : 'With a heavier, more slippery bottle, plan C loses its grip.')
      : index ? 'A new observation changes the estimates. These are three new plans. A leads in this model.' : 'All three plans lift the bottle with the current estimates. A has the lowest predicted cost.'
  }
  function follow() {
    paint(Math.min(449, Math.floor(movie.currentTime * 25 + 1e-5)))
    request = requestAnimationFrame(follow)
  }
  const loop = autoLoop($('.decision'), () => {
    play.textContent = 'Pause'
    attachVideo(movie).play().catch(error => { if (error.name !== 'AbortError') loop.set(false) })
    follow()
  }, () => {
    movie.pause()
    cancelAnimationFrame(request)
    play.textContent = 'Play'
  })
  function seek(frame) {
    loop.set(false)
    attachVideo(movie).currentTime = (frame + .01) / 25
    paint(frame)
  }
  play.onclick = loop.toggle
  movie.onclick = loop.toggle
  range.oninput = () => seek(Number(range.value))
  times.forEach((button, i) => { button.onclick = () => seek(i * 225) })
  phases.forEach((button, i) => {
    button.onclick = () => seek(Math.floor(current / 225) * 225 + [60, 135, 205][i])
  })
  paint(0)
}

function articleContents() {
  const menu = $('.contents details')
  const summary = menu.querySelector('summary')
  const links = all('.chapters a')
  const sections = links.map(link => $(link.hash))
  const label = $('#reading-section')
  let current, scheduled
  function update() {
    scheduled = false
    const nearEnd = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 2
    const index = nearEnd ? links.length - 1 : sections.findLastIndex(section => section.getBoundingClientRect().top <= 90)
    if (current === links[index]) return
    current?.removeAttribute('aria-current')
    current = links[index]
    current?.setAttribute('aria-current', 'location')
    label.hidden = !current
    label.textContent = current?.textContent || ''
  }
  function schedule() {
    if (!scheduled) requestAnimationFrame(update)
    scheduled = true
  }
  menu.addEventListener('toggle', () => {
    if (!menu.open) return
    if (menu.getBoundingClientRect().top > 40) menu.scrollIntoView({block: 'start'})
    current?.scrollIntoView({block: 'nearest'})
  })
  document.addEventListener('click', event => {
    if (menu.open && (!menu.contains(event.target) || event.target.closest('a'))) menu.open = false
  })
  document.addEventListener('keydown', event => {
    if (menu.open && event.key === 'Escape') {
      menu.open = false
      summary.focus({preventScroll: true})
    }
  })
  window.addEventListener('scroll', schedule, {passive: true})
  window.addEventListener('resize', schedule)
  update()
}

// Recorded every 50 ms of simulation time, in cm for the bottle and mm for the drawer.
const steeringCases = [
  {
    measure: 'Bottle lift', unit: 'cm', alert: 3.05, apply: 3.65, end: 9.55,
    points: [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.1,0,0,0,0,0,0,0.1,0.1,0.1,0.1,0.2,0.2,0.8,1.3,2.1,3,4.3,6.1,8.9,12,15,17.7,19.9,21.8,23.2,22.5,19.4,13.9,5.9,1,0.3,1.1,1.5,1.7,1.9,2,1.8,1.6,1.3,0.8,-0.1,0.7,0.8,0.3,0.2,0.5,0.5,0.3,0.1,0.2,0.2,0.4,0.3,0.1,0.1,0.1,0.1,0.1,0.1,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0.1,0.2,0.1,0,0,0.1,0.1,0.1,0.4,1,1.9,3,4.3,6.3,8.9,12.1,15.2,18.1,20.6,23,25.2,27.3,29.6,31.8,34,35.8,37.5,39.2,40.7,42,43.2,44.3,45.3,46.4,47.5,48.5,49.5,50.4,51.3,52.1,52.7,53.6,54.8,56.1,57.1,57.7,58.1,58.3,58.4,58.4,58.3,58.1,58.2,58.4,58.4,58.3,58.3,58.3,58.3,58.3,58.3],
    parameters: [
      ['Friction range', '0.805–1.495', '0.15–0.55'],
      ['Pressure weight', '2.3', '5'],
      ['Grip gain', '0.98', '1.40']
    ],
    initial: ['First lift', 'The planner assumes a high-friction grip. The fingers close and begin to lift.'],
    alertMessage: ['The bottle slips', 'The bottle is back on the table. The fingertips have lost contact, triggering a drop alert.'],
    update: ['S2 changes the grasp', 'The new friction range includes slippery surfaces. The controller can plan for a firmer grip.'],
    recovery: ['Reaching back', 'The bottle landed 16.9 cm away. The recovery routine moves the grasp target to its new position.'],
    result: ['Back in hand', 'The second grasp lifts the bottle 58.3 cm above its starting height.']
  },
  {
    measure: 'Drawer travel', unit: 'mm', alert: 1.15, apply: 3.45, end: 5.15,
    points: [0,0,0,0,0,0,0,0,0,0,0,0,0,0.1,0.1,0.1,0.2,0.2,0.3,0.3,0.4,0.4,0.4,0.5,0.5,0.6,0.6,0.7,0.7,0.7,0.8,0.8,0.9,0.9,1,1,1,1.1,1.1,1.2,1.2,1.3,1.3,1.3,1.4,1.4,1.5,1.5,1.6,1.6,1.7,1.7,1.7,1.8,1.8,1.9,1.9,2,2,2,2.1,2.1,2.2,2.2,2.3,2.3,2.3,2.4,2.4,2.5,2.7,6.3,14.5,24.1,32.3,38.9,44.9,51.5,58.6,66,73.2,80.1,87,93.9,100.9,108,115,122,128.7,134.2,137.4,138.4,138.7,139.1,139.6,139.9,140,140,140,140,140,140,140,140],
    parameters: [
      ['Force threshold', '2 N', '9 N'],
      ['Penalty weight', '0.30', '0.008'],
      ['Speed (m/s)', '0.156', '0.140']
    ],
    initial: ['First pull', 'The hand hooks the handle. The planner penalizes any predicted wrist force above 2 N.'],
    alertMessage: ['The drawer stalls', 'The handle barely moves. Each useful pull costs more in force penalties than it gains in progress.'],
    update: ['S2 relaxes the penalty', 'The penalty now starts at 9 N and carries less weight. MPC chooses a stronger pull.'],
    result: ['Fully open', 'The drawer traveled 140 mm. With the initial settings it moved only 3.9 mm in the same time.']
  }
]

function steeringReadout() {
  const playbackSpeed = .4
  const info = $('.s2-info')
  const body = info.querySelector('tbody')
  const jumps = all('.s2-events button')
  let active, phase, sample
  return (index, videoTime) => {
    const data = steeringCases[index]
    const seconds = Math.min(videoTime * playbackSpeed, data.end)
    const tick = Math.min(data.points.length - 1, Math.floor(seconds * 20 + .0001))
    if (data === active && tick === sample) return seconds
    sample = tick
    if (active !== data) {
      active = data
      phase = null
      $('#s2-measure').textContent = data.measure
      body.replaceChildren()
      for (const [name, value] of data.parameters) {
        const row = body.insertRow()
        const heading = document.createElement('th')
        heading.scope = 'row'
        heading.textContent = name
        row.append(heading)
        row.insertCell().textContent = value
        row.insertCell()
      }
      jumps.forEach((button, i) => {
        const instant = [data.alert, data.apply, data.end][i]
        button.dataset.seek = instant / playbackSpeed
        button.querySelector('time').textContent = instant.toFixed(2) + ' s'
      })
    }
    $('#s2-value').textContent = data.points[tick].toFixed(1) + ' ' + data.unit
    const t = tick / 20
    const next = t >= data.end ? 'result' : data.recovery && t >= 4.75 ? 'recovery'
      : t >= data.apply ? 'update' : t >= data.alert ? 'alertMessage' : 'initial'
    if (next === phase) return seconds
    phase = next
    const updated = t >= data.apply
    info.dataset.phase = phase
    info.toggleAttribute('data-updated', updated)
    $('#s2-phase').textContent = data[phase][0]
    $('#s2-action').textContent = data[phase][1]
    data.parameters.forEach((row, i) => { body.rows[i].cells[2].textContent = row[updated ? 2 : 1] })
    jumps.forEach((button, i) => {
      if (i === (phase === 'result' ? 2 : updated ? 1 : phase === 'alertMessage' ? 0 : -1)) button.setAttribute('aria-current', 'step')
      else button.removeAttribute('aria-current')
    })
    return seconds
  }
}

function taskReplays(key, readings) {
  const stage = $('#' + key + '-clips')
  const movies = Array.from(stage.querySelectorAll('video'))
  const figure = stage.closest('figure')
  const buttons = Array.from(figure.querySelectorAll('.grip-cases button'))
  const play = $('#' + key + '-play')
  const time = $('#' + key + '-time')
  const clock = $('#' + key + '-clock')
  let pendingSeek = null
  let index = 0
  let clip = movies[index]
  let request
  function paint() {
    time.value = clip.currentTime
    const seconds = readings ? readings(index, clip.currentTime) : clip.currentTime
    clock.textContent = seconds.toFixed(2) + ' s'
  }
  function follow() {
    paint()
    request = requestAnimationFrame(follow)
  }
  function pause() {
    cancelAnimationFrame(request)
    clip.pause()
    play.textContent = 'Play'
  }
  function start() {
    play.textContent = 'Pause'
    attachVideo(clip).play().catch(error => { if (error.name !== 'AbortError') loop.set(false) })
    follow()
  }
  const loop = autoLoop(stage, start, pause)
  function select(i) {
    pause()
    pendingSeek = null
    index = (i + movies.length) % movies.length
    movies.forEach((v, j) => {
      v.hidden = j !== index
      buttons[j].setAttribute('aria-pressed', String(j === index))
    })
    clip = movies[index]
    if (clip.readyState) clip.currentTime = 0
    time.max = clip.duration || 1
    time.disabled = !clip.readyState
    paint()
    if (loop.running) start()
    else if (!prefersStill) loop.set(true)
  }
  time.disabled = true
  movies.forEach((v, i) => {
    v.onloadedmetadata = () => {
      if (v !== clip) return
      time.max = v.duration
      time.disabled = false
      if (pendingSeek !== null) seek(pendingSeek)
      else paint()
    }
    buttons[i].onclick = () => select(i)
  })
  play.onclick = loop.toggle
  function seek(seconds) {
    loop.set(false)
    if (!clip.readyState) {
      pendingSeek = seconds
      clip.preload = 'auto'
      attachVideo(clip)
      return
    }
    pendingSeek = null
    clip.currentTime = seconds
    paint()
  }
  time.oninput = () => seek(Number(time.value))
  figure.querySelectorAll('.s2-events button').forEach(button => {
    button.onclick = () => seek(Number(button.dataset.seek))
  })
  bindSwipe(stage, delta => select(index + delta))
  paint()
}

function scenarios() {
  const strip = $('#slides')
  const clips = all('#slides video')
  clips.forEach(showHandStates)
  const index = () => Math.round(strip.scrollLeft / strip.clientWidth)
  function go(step) {
    const i = (index() + step + clips.length) % clips.length
    strip.scrollTo({left: i * strip.clientWidth, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'})
  }
  $('#prior').onclick = () => go(-1)
  $('#next').onclick = () => go(1)
  strip.onkeydown = event => {
    if (event.target !== strip || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    go(event.key === 'ArrowRight' ? 1 : -1)
  }
  strip.onscroll = () => {
    const active = index()
    $('#slide-number').textContent = (active + 1) + ' / ' + clips.length
  }
  clips.forEach(clip => loopVideo(clip, .51))
}

function loopVideo(clip, threshold = .2) {
  clip.loop = true
  const loop = autoLoop(clip, () => attachVideo(clip).play().catch(error => {
    if (error.name !== 'AbortError') loop.set(false)
  }), () => clip.pause(), threshold)
  clip.onpause = () => { if (loop.running && clip.paused) loop.set(false) }
  clip.onplay = () => { if (!loop.running) loop.set(true) }
}

// Each triple is one measured or sampled point, in hundredths of a millimeter.
function unpackPoints(encoded) {
  const bytes = atob(encoded)
  const xyz = new Float32Array(bytes.length / 2)
  for (let i = 0; i < xyz.length; i++) {
    const value = bytes.charCodeAt(2 * i) | (bytes.charCodeAt(2 * i + 1) << 8)
    xyz[i] = (value >= 32768 ? value - 65536 : value) / 100
  }
  return xyz
}

function drawCloud(ctx, model, observed, frame, kind, phase) {
  const pose = frame.stages[phase]
  const top = $('#cloud-view').getAttribute('aria-pressed') === 'true'
  const cube = kind === 'cube'
  const yaw = cube ? -.60 : 1.16
  const pitch = top ? Math.PI / 2 : cube ? .59 : .87
  const c = Math.cos(yaw), s = Math.sin(yaw)
  const tilt = Math.sin(pitch), up = Math.cos(pitch)
  const scale = cube ? 15 : kind === 'pen' ? 5 : 3.8
  const cx = kind === 'spoon' ? 300 : 400
  const cy = kind === 'spoon' ? 326 : 300
  const screenX = (x, y) => cx + scale * (c * x + s * y)
  const screenY = (x, y, z) => cy - scale * ((c * y - s * x) * tilt + up * z)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, 800, 600)
  function points(data, rotation, color, size) {
    ctx.fillStyle = color
    const [dx, dy, dz] = rotation ? pose.offset : [0, 0, 0]
    for (let i = 0; i < data.length; i += 3) {
      const a = data[i], b = data[i + 1], d = data[i + 2]
      const r = rotation
      const x = r ? r[0] * a + r[3] * b + r[6] * d : a
      const y = r ? r[1] * a + r[4] * b + r[7] * d : b
      const z = r ? r[2] * a + r[5] * b + r[8] * d : d
      ctx.fillRect(screenX(x + dx, y + dy) - size / 2, screenY(x + dx, y + dy, z + dz) - size / 2, size, size)
    }
  }
  if ($('#show-fit').checked) points(model, pose.rot, '#8f66d6a0', cube ? 8 : 4.5)
  if ($('#show-depth').checked) points(observed, null, '#2b6c9f', cube ? 10 : 6)
  if ($('#show-pads').checked) {
    ctx.strokeStyle = '#13784f'
    ctx.lineWidth = 4
    ctx.fillStyle = '#ffffffb0'
    for (const [x, y, z] of frame.pads) {
      ctx.beginPath()
      ctx.arc(screenX(x, y), screenY(x, y, z), 13, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }
  }
  ctx.fillStyle = '#4f555b'
  ctx.font = '25px system-ui'
  const length = scale * (cube ? 5 : 20)
  ctx.fillRect(30, 557, length, 3)
  ctx.fillText(cube ? '5 mm' : '20 mm', 42 + length, 567)
  ctx.fillText(observed.length / 3 + ' points', 30, 48)
}

function prepareGraspReplay() {
  const button = $('#load-grasp')
  function ready() {
    button.hidden = true
    $('#grasp-arrows').hidden = $('#grasp-content').hidden = $('#grasp-caption').hidden = false
    graspReplay()
  }
  function load() {
    if (button.disabled) return
    button.disabled = true
    button.textContent = 'Loading pose replay…'
    if (typeof graspTraces !== 'undefined') return ready()
    const script = document.createElement('script')
    script.src = button.dataset.script
    script.onload = ready
    script.onerror = () => {
      button.disabled = false
      button.textContent = 'Retry loading pose replay'
      script.remove()
    }
    document.head.appendChild(script)
  }
  button.onclick = load
  if (!saveBandwidth) {
    // Preload from below only. Expanding this figure above #pipeline would displace the diagram.
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      load()
    }, {rootMargin: '-50px 0px 400px'})
    observer.observe($('#pen'))
  }
}

function graspReplay() {
  const stageButtons = all('.fit-stages button')
  let phase = 2
  const slides = $('#grasp-slides')
  const sensors = $('#sensor-frames')
  const range = $('#pen-frame')
  const play = $('#pen-play')
  const cameras = ['#rgb', '#depth'].map(id => $(id).getContext('2d'))
  const examples = [
    ['Picking up a marked pen', 29, 24, 'The fingers hide the middle of the pen. Depth locates the shaft, and the color gradient reveals its rotation.'],
    ['Lifting a spoon by its handle', 52, 27, 'The fingers cover the handle. The visible bowl still tells the tracker how the spoon is tilted.'],
    ['Pinching a small cube', 52, 22, 'The camera sees only part of the cube. The tracker uses these exposed faces to adjust the entire model.']
  ]
  const views = all('#grasp-slides > div').map((slide, j) => {
    const [scene, cloud] = Array.from(slide.querySelectorAll('canvas'), canvas => canvas.getContext('2d'))
    const {kind, model, frames} = graspTraces[j]
    const [title, start, grip, note] = examples[j]
    return {scene, cloud, image: slide.querySelector('img'), kind, model: unpackPoints(model),
      frames, title, start, grip, note, tick: start}
  })
  let active = 0
  let request
  function render(view) {
    const {scene, image, cloud, model, kind, frames, tick} = view
    if (image.naturalWidth) {
      scene.drawImage(image, tick % 10 * 400, Math.floor(tick / 10) * 300, 400, 300, 0, 0, 400, 300)
    }
    const frame = frames[tick]
    frame.xyz ??= unpackPoints(frame.cloud)
    drawCloud(cloud, model, frame.xyz, frame, kind, phase)
  }
  function paint(i) {
    const view = views[active]
    const {frames} = view
    if (!i && !phase) phase = 2
    view.tick = i
    range.value = i
    render(view)
    const tile = active * frames.length + i
    if (sensors.naturalWidth) cameras.forEach((ctx, side) => {
      ctx.drawImage(sensors, tile % 10 * 192 + side * 96, Math.floor(tile / 10) * 96, 96, 96, 0, 0, 96, 96)
    })
    const {rise, held, gap, supported, prediction, thumb, other, xyz, stages} = frames[i]
    const height = value => decimal(value, 2) + ' mm'
    $('#pen-time').value = (i / 25).toFixed(2) + ' s'
    const ceiling = Math.max(1, ...stages.flatMap(stage => stage.bins))
    stageButtons.forEach((button, j) => {
      const {err, bins} = stages[j]
      button.disabled = !i && !j
      button.setAttribute('aria-pressed', String(j === phase))
      button.querySelector('b').textContent = !i && !j ? '—' : decimal(err, 3) + ' mm'
      const ctx = button.querySelector('canvas').getContext('2d')
      ctx.clearRect(0, 0, 480, 116)
      if (!i && !j) return
      ctx.fillStyle = ['#b45a17', '#2b6c9f', '#13784f'][j]
      bins.forEach((v, k) => {
        if (v == null) return
        const h = Math.max(1, 110 * v / ceiling)
        ctx.fillRect(10 * k, 114 - h, 8, h)
      })
    })
    const previous = frames[Math.max(0, i - 1)]
    const movement = i ? gap - previous.rise : 0
    const source = !i ? 'The tracker starts with an approximate pose.' : supported && !movement
      ? 'The hand prediction holds the estimated height steady between frames.' : supported
      ? 'Between camera frames, the loaded fingers move the estimated height ' +
        (movement < 0 ? 'down ' : 'up ') + height(Math.abs(movement)) + ' in 20 ms.'
      : 'Without a supported grip between images, the tracker holds the last pose.'
    const descriptions = [
      'The model is still at the previous camera pose. Compare it with the ' + xyz.length / 3 + ' new blue points.',
      held ? 'The wrist and finger readings predict a height of ' + height(prediction) + ' relative to the first frame.'
        : 'There is no supported wrist prediction here. The tracker starts from the last available pose.',
      'The camera fit adjusts the predicted height from ' + height(prediction) + ' to ' + height(rise) +
        ' using ' + xyz.length / 3 + ' depth points.'
    ]
    $('#fit-explanation').textContent = descriptions[phase]
    $('#touch').textContent = source + ' Thumb force ' + decimal(thumb, 2) + ' N, strongest opposing finger ' + decimal(other, 2) + ' N.'
  }
  stageButtons.forEach((button, j) => {
    button.onclick = () => {
      loop.set(false)
      phase = j
      $('#show-fit').checked = $('#show-depth').checked = true
      paint(views[active].tick)
    }
  })
  function stop() {
    cancelAnimationFrame(request)
    request = null
    play.textContent = 'Play'
  }
  function select(index) {
    stop()
    phase = 2
    active = index
    slides.style.setProperty('--slide', -100 * index + '%')
    Array.from(slides.children).forEach((slide, j) => slide.setAttribute('aria-hidden', String(j !== index)))
    const view = views[index]
    if (!view.image.hasAttribute('src')) view.image.src = view.image.dataset.src
    $('#grasp-title').textContent = view.title
    $('#grasp-number').textContent = (active + 1) + ' / ' + views.length
    $('#grasp-note').textContent = view.note
    range.max = view.frames.length - 1
    paint(view.tick)
    if (loop.running) startPlayback()
  }
  function move(step) {
    select((active + step + views.length) % views.length)
  }
  $('#grasp-prev').onclick = () => move(-1)
  $('#grasp-next').onclick = () => move(1)
  bindSwipe(slides, move)
  function startPlayback() {
    phase = 2
    paint(views[active].tick)
    const last = views[active].frames.length - 1
    const first = Number(range.value) === last ? 0 : Number(range.value)
    const start = performance.now()
    play.textContent = 'Pause'
    function advance(t) {
      const i = (first + Math.floor(Math.max(0, t - start) / 40)) % (last + 1)
      if (i !== views[active].tick) paint(i)
      request = requestAnimationFrame(advance)
    }
    advance(start)
  }
  const loop = autoLoop(slides, startPlayback, stop)
  play.onclick = loop.toggle
  range.oninput = () => { loop.set(false); paint(Number(range.value)) }
  const stops = all('[data-pen]')
  stops.forEach((button, j) => {
    button.onclick = () => {
      loop.set(false)
      const {grip, start} = views[active]
      paint([20, grip, start, 92][j])
    }
  })
  all('.cloud-keys input').forEach(input => { input.onchange = () => views.forEach(render) })
  $('#cloud-view').onclick = event => {
    const button = event.currentTarget
    const top = button.getAttribute('aria-pressed') !== 'true'
    button.setAttribute('aria-pressed', String(top))
    button.textContent = top ? 'Side view' : 'Top view'
    views.forEach(render)
  }
  for (const view of views) {
    view.image.onload = () => render(view)
    render(view)
  }
  sensors.onload = () => paint(views[active].tick)
  sensors.src = sensors.dataset.src
  select(0)
}

function results() {
  const buttons = all('[data-split]')
  const panels = all('[data-group]')
  buttons.forEach(button => {
    button.onclick = () => {
      buttons.forEach(item => item.setAttribute('aria-pressed', String(item === button)))
      panels.forEach(panel => { panel.hidden = panel.dataset.group !== button.dataset.split })
    }
  })
  const movie = $('#contact-video')
  const play = $('#contact-play')
  const range = $('#contact-frame')
  const loop = autoLoop($('.contact-test'), () => {
    play.textContent = 'Pause'
    attachVideo(movie).play().catch(error => { if (error.name !== 'AbortError') loop.set(false) })
  }, () => {
    movie.pause()
    play.textContent = 'Play'
  })
  function seek(frame) {
    loop.set(false)
    range.value = frame
    attachVideo(movie).currentTime = frame / 20
  }
  play.onclick = movie.onclick = loop.toggle
  movie.ontimeupdate = () => { if (loop.running) range.value = Math.floor(movie.currentTime * 20) }
  range.oninput = () => seek(Number(range.value))
  $('#contact-peak').onclick = () => seek(124)
}

function distribution(chart, before, after, labels) {
  const max = Math.ceil(Math.max(...before, ...after) / 5) * 5
  const pitch = 310 / after.length
  const x = i => 42 + (i + .5) * pitch
  const y = p => 96 - 80 * p / max
  const width = pitch * .31
  const peak = after.indexOf(Math.max(...after))
  chart.innerHTML = '<path d="M42 96H352M42 16H352" stroke="var(--line)"/>' +
    '<text x="37" y="20" text-anchor="end">' + max.toFixed(0) + '%</text>' +
    after.map((value, j) => {
      const bar = (offset, p, color) => '<rect x="' + (x(j) + offset) + '" y="' + y(p) +
        '" width="' + width + '" height="' + (96 - y(p)) + '" fill="' + color + '"/>'
      return '<g><title>' + labels[j] + ' · ' + before[j].toFixed(2) + '% → ' + value.toFixed(2) +
        '%</title>' + bar(-width - .6, before[j], '#c3c8cc') + bar(.6, value, 'var(--mint)') + '</g>'
    }).join('') +
    [0, 5, labels.length - 1].map((i, j) =>
      '<text x="' + (j === 2 ? 359 : x(i)) + '" y="116" text-anchor="' +
      (j === 2 ? 'end' : 'middle') + '">' + labels[i] + '</text>').join('')
  chart.setAttribute('aria-label', 'Most likely value ' + labels[peak] + ', weight ' +
    before[peak].toFixed(1) + '% to ' + after[peak].toFixed(1) + '%.')
}

function replay() {
  const movie = $('#detail')
  const range = $('#frame')
  const play = $('#play')
  const last = liftTrace.length - 1
  const rows = all('.forecast b')
  const friction = $('#probe-mu')
  const massLabels = Array.from({length: 15}, (_, i) => Math.round(189 + i * 16.2) + ' g')
  const frictionLabels = Array.from({length: 11}, (_, i) => (.805 + .069 * i).toFixed(3))
  movie.defaultPlaybackRate = movie.playbackRate = 0.5
  const fps = 40 // One encoded frame per control tick, shown at twice the simulated rate.
  let current = -1
  let seekTo = Number(range.value)
  let request
  const useVideoTime = typeof movie.requestVideoFrameCallback === 'function'

  function predictions() {
    const {forecast, measured, update} = liftTrace[current]
    const values = [0, 3, 6].map(k => forecast[k + Number(friction.value)])
    const low = Math.min(0, ...forecast, measured)
    const span = Math.max(1, Math.max(0, ...forecast, measured) - low)
    const pct = v => 2 + 96 * (v - low) / span
    rows.forEach((row, j) => {
      const v = j === 3 ? measured : values[j]
      row.textContent = current ? decimal(Math.round(v * 100) / 100 || 0, 2) + ' mm' : '—'
      const track = row.previousElementSibling
      track.style.setProperty('--left', pct(Math.min(0, v)) + '%')
      track.style.setProperty('--width', Math.abs(pct(v) - pct(0)) + '%')
      track.style.setProperty('--measurement', pct(measured) + '%')
    })
    const errors = values.map(v => Math.abs(v - measured))
    const nearest = errors.indexOf(Math.min(...errors))
    const closestMass = [189, 270, 416][nearest]
    $('#forecast-note').textContent = !current ? 'Waiting for the first measurement.' : !update
      ? 'This step gives too little evidence to update the estimates.'
      : 'The green line marks the measurement. At this friction, ' + closestMass +
        ' g comes closest in vertical motion, within ' + Math.max(.01, Math.ceil(errors[nearest] * 100) / 100).toFixed(2) + ' mm.'
  }
  friction.onchange = () => { loop.set(false); predictions() }
  function paint(tick) {
    const i = Math.min(last, Math.max(0, tick))
    if (current === i) return
    current = i
    range.value = i
    const now = liftTrace[i], prev = liftTrace[Math.max(0, i - 1)]
    $('#tick').value = (i / 20).toFixed(2) + ' s'
    $('#mode-label').textContent = i < 35 || i >= 171 ? 'Approach' : i < 38 ? 'Engage' : 'Carry'
    predictions()
    distribution($('#mass-plot'), prev.mass, now.mass, massLabels)
    distribution($('#mu-plot'), prev.friction, now.friction, frictionLabels)
    function change(key, digits) {
      const before = i ? decimal(prev[key], digits) + ' → ' : ''
      return before + decimal(now[key], digits)
    }
    $('#mass').textContent = change('mean', 1) + ' g'
    $('#friction').textContent = change('mu', 3)
    const [grams, frictionValue] = liftModels[i]
    $('#mpc-model').textContent = decimal(grams) + ' g · Friction ' + decimal(frictionValue, 2)
    const diff = now.mass.map((p, j) => p - prev.mass[j])
    const gain = diff.indexOf(Math.max(...diff))
    $('#evidence').textContent = !i ? 'The starting distribution has a mean mass of 270 g.'
      : !now.update ? 'No update. Both distributions stay the same.'
      : diff[gain] < .005 ? 'The estimated mass distribution changes by less than 0.005 percentage points per value.'
      : 'The largest gain goes to ' + massLabels[gain] + ' (' + decimal(prev.mass[gain], 2) +
        '% → ' + decimal(now.mass[gain], 2) + '%). Mass standard deviation ' + change('sd', 1) + ' g.'
  }
  function label() {
    const name = movie.paused ? current === last ? 'Replay' : 'Play' : 'Pause'
    play.textContent = name
    play.setAttribute('aria-label', name === 'Replay' ? 'Restart replay' : name + ' replay')
  }
  function stopCallbacks() {
    if (request === undefined) return
    if (useVideoTime) movie.cancelVideoFrameCallback(request)
    else cancelAnimationFrame(request)
    request = undefined
  }
  function nextFrame() {
    if (movie.paused) return
    if (useVideoTime) {
      request = movie.requestVideoFrameCallback((_, frame) => {
        paint(Math.round(frame.mediaTime * fps))
        nextFrame()
      })
    } else {
      request = requestAnimationFrame(() => {
        paint(Math.floor(movie.currentTime * fps + 1e-5))
        nextFrame()
      })
    }
  }
  function position() {
    if (seekTo !== null && movie.readyState >= 1) {
      movie.currentTime = (seekTo + 0.01) / fps
      seekTo = null
    }
  }
  function seek(tick) {
    loop.set(false)
    stopCallbacks()
    paint(tick)
    label()
    seekTo = tick
    if (movie.readyState >= 1) position()
    else attachVideo(movie).preload = 'auto'
  }
  movie.onloadedmetadata = position
  movie.onplay = () => { label(); stopCallbacks(); nextFrame() }
  movie.onpause = () => { stopCallbacks(); label() }
  movie.onended = () => { paint(last); label() }
  movie.onerror = () => {
    play.textContent = 'Video unavailable'
    play.disabled = true
  }
  movie.loop = true
  const player = movie.closest('.duo > div')
  const loop = autoLoop(player, () => {
    attachVideo(movie).play().catch(error => {
      if (error.name !== 'AbortError') {
        loop.set(false)
        movie.controls = true
      }
    })
  }, () => movie.pause())
  play.onclick = loop.toggle
  movie.onclick = () => { if (!movie.controls) loop.toggle() }
  all('[data-step]').forEach(button => { button.onclick = () => seek(Number(button.dataset.step)) })
  range.oninput = () => seek(Number(range.value))
  all('[data-tick]').forEach(link => {
    link.addEventListener('click', event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey) return
      event.preventDefault()
      seek(Number(link.dataset.tick))
      player.scrollIntoView({block: 'center'})
      play.focus({ preventScroll: true })
    })
  })
  movie.controls = false
  paint(seekTo)
  position()
}

prepareMedia()
liveLab()
gallery()
whenNear('.correction, .modes, .planning', () => {
  localOptimization()
  contactModes()
  planningSteps()
})
planReplay()
scenarios()
articleContents()
taskReplays('s2', steeringReadout())
taskReplays('humanoid')
prepareGraspReplay()
results()
whenNear('#lift', replay)
