import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  CdpClient,
  api,
  authenticatePage,
  capture,
  chromeTarget,
  expectOk,
  freePort,
  localOnlyRequests,
  registerAndLogin,
  run,
  startProcess,
  stopProcess,
  waitForUrl,
} from './native-browser-smoke-helpers.mjs'

const root = path.resolve(import.meta.dirname, '..')
const python = path.join(root, 'backend', '.venv', 'bin', 'python')
const chromeBinary = process.env.CHROME_BINARY || '/usr/bin/google-chrome-stable'
const screenshotDir = process.env.BLUE_ALBUM_SCREENSHOT_DIR || '/tmp/blue-album-phase7-browser'
const password = 'Phase7Browser2026!'
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const FRAME_SELECTOR = '.mineradio-room-embed iframe'
const EXPECTED_TRACK_ALPHA = 'Fixture Alpha'
const EXPECTED_TRACK_BETA = 'Fixture Beta'
const ROOM_NAME = 'Phase 7 Native Room'

function wavBuffer(durationSeconds, frequency) {
  const sampleRate = 8000
  const samples = Math.floor(sampleRate * durationSeconds)
  const dataSize = samples * 2
  const buffer = Buffer.alloc(44 + dataSize)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + dataSize, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(sampleRate, 24)
  buffer.writeUInt32LE(sampleRate * 2, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataSize, 40)
  for (let index = 0; index < samples; index += 1) {
    const sample = Math.round(Math.sin(2 * Math.PI * frequency * index / sampleRate) * 6000)
    buffer.writeInt16LE(sample, 44 + index * 2)
  }
  return buffer
}

async function uploadTrack(base, roomId, token, title, frequency) {
  const form = new FormData()
  form.set('title', title)
  form.set('artist', 'Phase 7 Fixture')
  form.set('duration_seconds', '30')
  form.set('file', new Blob([wavBuffer(30, frequency)], { type: 'audio/wav' }), `${title}.wav`)
  return expectOk(await api(base, `/api/music/rooms/${roomId}/uploads`, {
    form,
    method: 'POST',
    token,
  }), `upload ${title}`)
}

function environmentFor(rootPath, appBase) {
  const storage = path.join(rootPath, 'shared')
  return {
    ...process.env,
    ACCESS_TOKEN_EXPIRE_MINUTES: '60',
    ADMIN_FILES_STORAGE_DIR: path.join(storage, 'private-storage', 'admin_files'),
    BACKEND_LOG_FILE: path.join(rootPath, 'backend.log'),
    BACKUP_OUTPUT_DIR: path.join(storage, 'backups'),
    CORS_ORIGINS: appBase,
    DATABASE_URL: `sqlite:///${path.join(rootPath, 'phase7.sqlite')}`,
    LIVE_RECORDING_ROOT: path.join(storage, 'uploads', 'live-recordings'),
    MUSIC_PROVIDER_CREDENTIAL_DIR: path.join(storage, 'private-storage', 'music'),
    PRIVATE_STORAGE_DIR: path.join(storage, 'private-storage'),
    PUBLIC_SYNC_STORAGE: path.join(storage, 'sync-storage'),
    SECRET_KEY: 'phase7-browser-isolated-secret-for-tests',
    TRANSFER_STORAGE_DIR: path.join(storage, 'transfers'),
    UPLOAD_DIR: path.join(storage, 'uploads'),
  }
}

function frameCondition(condition) {
  return `(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    const frameWindow = frame && frame.contentWindow
    const frameDocument = frame && frame.contentDocument
    return Boolean(frameWindow && frameDocument && (${condition}))
  })()`
}

async function waitForFrame(page, condition, timeout = 30000) {
  await page.waitFor(frameCondition(condition), timeout)
}

async function readFrame(page, expression) {
  return page.evaluate(`(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    if (!frame || !frame.contentWindow || !frame.contentDocument) return null
    const frameWindow = frame.contentWindow
    const frameDocument = frame.contentDocument
    return (${expression})
  })()`)
}

async function clickInFrame(page, text, selector = 'button') {
  const result = await page.evaluate(`(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    const doc = frame && frame.contentDocument
    if (!doc) return { found: false, frame: false }
    const element = [...doc.querySelectorAll(${JSON.stringify(selector)})]
      .find((candidate) => candidate.textContent.trim().includes(${JSON.stringify(text)}))
    if (!element) return { found: false, frame: true }
    if (element.disabled) return { disabled: true, found: true }
    element.click()
    return { disabled: false, found: true }
  })()`)
  if (!result.found) throw new Error(`${page.label} iframe is missing ${selector} containing ${text}`)
  if (result.disabled) throw new Error(`${page.label} iframe has disabled ${selector} containing ${text}`)
}

async function openDetailsInFrame(page, selector) {
  const opened = await page.evaluate(`(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    const details = frame && frame.contentDocument && frame.contentDocument.querySelector(${JSON.stringify(selector)})
    if (!details) return false
    details.open = true
    return details.open
  })()`)
  assert.equal(opened, true, `${page.label} iframe is missing ${selector}`)
}

async function fillInputInFrame(page, selector, value) {
  const found = await page.evaluate(`(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    const doc = frame && frame.contentDocument
    const frameWindow = frame && frame.contentWindow
    const element = doc && doc.querySelector(${JSON.stringify(selector)})
    if (!element || !frameWindow) return false
    const prototype = element instanceof frameWindow.HTMLTextAreaElement
      ? frameWindow.HTMLTextAreaElement.prototype
      : frameWindow.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, ${JSON.stringify(value)})
    element.dispatchEvent(new frameWindow.Event('input', { bubbles: true }))
    element.dispatchEvent(new frameWindow.Event('change', { bubbles: true }))
    return true
  })()`)
  if (!found) throw new Error(`${page.label} iframe is missing input ${selector}`)
}

async function waitForWebSocketFrame(page, direction, needle, fromIndex, timeout = 15000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const found = page.webSocketFrames
      .slice(fromIndex)
      .some((frame) => frame.direction === direction && frame.payload.includes(needle))
    if (found) return
    await sleep(100)
  }
  throw new Error(`${page.label} did not ${direction === 'sent' ? 'send' : 'receive'} a ${needle} WebSocket frame`)
}

async function assertPlaybackAdvances(clients, label) {
  const before = await Promise.all(clients.map((page) => readFrame(page, 'frameWindow.audio.currentTime')))
  await sleep(900)
  return Promise.all(clients.map(async (page, index) => {
    const state = await readFrame(page, `({
      currentTime: frameWindow.audio.currentTime,
      duration: frameWindow.audio.duration,
      paused: frameWindow.audio.paused,
      readyState: frameWindow.audio.readyState,
      source: frameWindow.audio.src,
    })`)
    assert(state, `${page.label} iframe audio state is unavailable`)
    assert.equal(state.paused, false, `${page.label} audio paused during ${label}`)
    assert(state.readyState >= 2, `${page.label} audio is not ready during ${label}`)
    assert(state.duration > 0, `${page.label} audio has no duration during ${label}`)
    assert(state.currentTime > before[index] + 0.2, `${page.label} audio did not advance during ${label}`)
    return { client: page.label, from: before[index], to: state.currentTime, duration: state.duration, source: state.source }
  }))
}

async function inspectPage(page, appBase, { expectedTrack, expectedSource }) {
  const state = await page.evaluate(`(() => {
    const frame = document.querySelector(${JSON.stringify(FRAME_SELECTOR)})
    const frameWindow = frame && frame.contentWindow
    const frameDocument = frame && frame.contentDocument
    const audio = frameWindow && frameWindow.audio
    return {
      audio: Boolean(audio),
      audioSource: String(audio && audio.src || ''),
      chatForm: Boolean(frameDocument && frameDocument.querySelector('.br-chat-form')),
      currentTrack: frameDocument?.querySelector('.br-now strong')?.textContent?.trim() || null,
      frameDocumentOverflow: frameDocument && frameWindow
        ? frameDocument.documentElement.scrollWidth - frameWindow.innerWidth
        : null,
      framePanel: Boolean(frameDocument && frameDocument.querySelector('#blue-room-panel')),
      frameSearch: Boolean(frameDocument && frameDocument.querySelector('#search-input')),
      frameSource: frame ? frame.getAttribute('src') : null,
      historyRows: frameDocument ? frameDocument.querySelectorAll('.br-history-row').length : 0,
      iframeCount: document.querySelectorAll('iframe').length,
      musicPlayerFailed: Boolean(document.querySelector('.room-start-error')),
      nativePlayer: Boolean(document.querySelector('.music-room-native')),
      overflow: document.documentElement.scrollWidth - innerWidth,
      roomTitle: frameDocument?.querySelector('#br-title')?.textContent?.trim() || null,
      syncStatus: frameDocument?.querySelector('.br-room-meta[data-sync-status]')?.dataset.syncStatus || null,
      syncReady: frame?.dataset.roomSyncReady === 'true',
    }
  })()`)
  assert.equal(state.iframeCount, 1, `${page.label} did not render the Mineradio iframe`)
  assert.match(state.frameSource || '', /^\/mineradio\/index\.html\?blue-room=/, `${page.label} did not embed the original Mineradio page`)
  assert.equal(state.nativePlayer, false, `${page.label} rendered the retired React room player`)
  assert.equal(state.musicPlayerFailed, false, `${page.label} shows the player load failure state`)
  assert.equal(state.audio, true, `${page.label} did not initialize the Mineradio audio player`)
  assert(state.audioSource.includes(expectedSource), `${page.label} audio is not playing the current room track`)
  assert.equal(state.framePanel, true, `${page.label} did not render the Mineradio room panel`)
  assert.equal(state.frameSearch, true, `${page.label} did not render the Mineradio search surface`)
  assert.equal(state.chatForm, true, `${page.label} did not render the Mineradio chat surface`)
  assert.equal(state.roomTitle, ROOM_NAME, `${page.label} did not receive the room state`)
  assert.equal(state.currentTrack, expectedTrack, `${page.label} did not display the current room track`)
  assert.equal(state.syncReady, true, `${page.label} player did not acknowledge room sync`)
  assert.equal(state.syncStatus, 'synced', `${page.label} did not reach the synced state`)
  assert(state.historyRows > 0, `${page.label} did not render the room playback history`)
  assert(state.overflow <= 1, `${page.label} has horizontal overflow: ${state.overflow}px`)
  assert(state.frameDocumentOverflow !== null && state.frameDocumentOverflow <= 1,
    `${page.label} iframe has horizontal overflow: ${state.frameDocumentOverflow}px`)
  assert.deepEqual(localOnlyRequests(page.requests, appBase), [], `${page.label} contacted an external origin`)
  assert.deepEqual(page.errors, [], `${page.label} emitted browser errors`)
  return state
}

async function main() {
  assert(fs.existsSync(python), 'backend/.venv is required for the browser gate')
  assert(fs.existsSync(chromeBinary), `Chrome is unavailable: ${chromeBinary}`)
  fs.rmSync(screenshotDir, { force: true, recursive: true })
  fs.mkdirSync(screenshotDir, { recursive: true })

  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'elysium-phase7-iframe-'))
  const processes = []
  const clients = []
  let roomId
  try {
    const [backendPort, frontendPort, hostDebugPort, memberDebugPort] = await Promise.all([
      freePort(), freePort(), freePort(), freePort(),
    ])
    const appBase = `http://127.0.0.1:${frontendPort}`
    const backendBase = `http://127.0.0.1:${backendPort}`
    const environment = environmentFor(temporaryRoot, appBase)
    fs.mkdirSync(environment.PUBLIC_SYNC_STORAGE, { recursive: true })

    await run(python, [path.join(root, 'backend', 'run_migrations.py')], { cwd: root, env: environment })
    processes.push(startProcess(python, [
      '-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(backendPort), '--log-level', 'warning',
    ], {
      cwd: path.join(root, 'backend'),
      env: environment,
      logPath: path.join(temporaryRoot, 'backend.log'),
    }))
    await waitForUrl(`${backendBase}/api/health`)

    processes.push(startProcess('npm', [
      'run', 'dev', '--', '--host', '127.0.0.1', '--port', String(frontendPort), '--strictPort',
    ], {
      cwd: path.join(root, 'frontend'),
      env: { ...process.env, VITE_BACKEND_PROXY_TARGET: backendBase },
      logPath: path.join(temporaryRoot, 'frontend.log'),
    }))
    await waitForUrl(appBase)

    const hostAuth = await registerAndLogin(appBase, 'phase7_native_host', password)
    const memberAuth = await registerAndLogin(appBase, 'phase7_native_member', password)
    const room = expectOk(await api(appBase, '/api/sync-rooms', {
      body: { control_mode: 'host_only', mode: 'music', room_name: ROOM_NAME, type: 'audio' },
      method: 'POST',
      token: hostAuth.access_token,
    }), 'create music room')
    roomId = room.id
    expectOk(await api(appBase, `/api/sync-rooms/${roomId}/join`, {
      method: 'POST',
      token: memberAuth.access_token,
    }), 'member join')
    const first = await uploadTrack(appBase, roomId, hostAuth.access_token, EXPECTED_TRACK_ALPHA, 330)
    const firstTrack = first.queue.find((item) => item.title === EXPECTED_TRACK_ALPHA && item.status === 'playing')
    assert(firstTrack, 'the first upload did not become the playing track')
    assert(firstTrack.stream_url, 'the first upload has no stream URL')
    const forbiddenUpload = new FormData()
    forbiddenUpload.set('file', new Blob([wavBuffer(1, 440)], { type: 'audio/wav' }), 'forbidden.wav')
    const denied = await api(appBase, `/api/music/rooms/${roomId}/uploads`, {
      form: forbiddenUpload, method: 'POST', token: memberAuth.access_token,
    })
    assert.equal(denied.status, 403, 'ordinary members must not upload room audio')
    const second = await uploadTrack(appBase, roomId, hostAuth.access_token, EXPECTED_TRACK_BETA, 440)
    assert.equal(second.queue.length, 2, 'rejected uploads must not add queue entries')
    const secondTrack = second.queue.find((item) => item.title === EXPECTED_TRACK_BETA && item.status !== 'playing')
    assert(secondTrack, 'the second upload was not queued')
    assert(secondTrack.stream_url, 'the second upload has no stream URL')

    for (const [label, debugPort] of [['host', hostDebugPort], ['member', memberDebugPort]]) {
      processes.push(startProcess(chromeBinary, [
        '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--mute-audio',
        '--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader',
        '--use-gl=angle', '--use-angle=swiftshader',
        '--no-first-run', '--no-default-browser-check',
        `--remote-debugging-port=${debugPort}`, `--user-data-dir=${path.join(temporaryRoot, `${label}-chrome`)}`, 'about:blank',
      ], { cwd: root, env: process.env, logPath: path.join(temporaryRoot, `${label}-chrome.log`) }))
    }
    const host = new CdpClient(await chromeTarget(`http://127.0.0.1:${hostDebugPort}`), 'host')
    const member = new CdpClient(await chromeTarget(`http://127.0.0.1:${memberDebugPort}`), 'member')
    clients.push(host, member)
    await Promise.all([host.connect(), member.connect()])
    await Promise.all([
      authenticatePage(host, appBase, hostAuth),
      authenticatePage(member, appBase, memberAuth),
    ])
    await Promise.all([
      host.setViewport(1440, 1000),
      member.setViewport(390, 844, true),
    ])
    await Promise.all(clients.map(async (page) => {
      await page.navigate(`${appBase}/rooms/music`)
      await page.waitFor("Boolean(document.querySelector('.room-entry') && document.querySelector('.room-lobby__tools button'))", 20000)
      const toolbarFits = await page.evaluate(`(() => {
        const tools = document.querySelector('.room-lobby__tools')
        const button = tools.querySelector('button')
        return tools.contains(button) && document.documentElement.scrollWidth <= innerWidth + 1
      })()`)
      assert.equal(toolbarFits, true, `${page.label} room list does not fit the viewport`)
    }))
    const roomUrl = `${appBase}/rooms/music/${roomId}`
    await Promise.all([host.navigate(roomUrl), member.navigate(roomUrl)])

    await Promise.all(clients.map((page) => waitForFrame(page,
      "frame.dataset.roomSyncReady === 'true' && frameDocument.querySelector('.br-room-meta[data-sync-status]')?.dataset.syncStatus === 'synced'",
      45000,
    )))
    await Promise.all(clients.map((page) => waitForFrame(page,
      `frameDocument.querySelector('.br-now strong')?.textContent?.trim() === ${JSON.stringify(EXPECTED_TRACK_ALPHA)}`,
      30000,
    )))
    await Promise.all(clients.map((page) => waitForFrame(page,
      `Boolean(frameWindow.audio) && !frameWindow.audio.paused && frameWindow.audio.readyState >= 2 && frameWindow.audio.duration > 0 && frameWindow.audio.src.includes(${JSON.stringify(firstTrack.stream_url)})`,
      30000,
    )))

    // A rendered player is not proof of playback: both clients must decode and advance.
    const initialPlayback = await assertPlaybackAdvances(clients, 'initial playback')

    await openDetailsInFrame(host, '.br-host-fold')
    await clickInFrame(host, '立即切歌')
    await Promise.all(clients.map((page) => waitForFrame(page,
      `frameDocument.querySelector('.br-now strong')?.textContent?.trim() === ${JSON.stringify(EXPECTED_TRACK_BETA)}`,
      20000,
    )))
    await Promise.all(clients.map((page) => waitForFrame(page,
      `Boolean(frameWindow.audio) && !frameWindow.audio.paused && frameWindow.audio.readyState >= 2 && frameWindow.audio.duration > 0 && frameWindow.audio.src.includes(${JSON.stringify(secondTrack.stream_url)})`,
      30000,
    )))
    const switchedPlayback = await assertPlaybackAdvances(clients, 'switched playback')

    const websocketStart = host.webSocketFrames.length
    await clickInFrame(host, '重新同步')
    await waitForWebSocketFrame(host, 'sent', 'request_snapshot', websocketStart)
    await waitForWebSocketFrame(host, 'received', 'room_snapshot', websocketStart)
    await waitForFrame(host,
      "frameDocument.querySelector('.br-room-meta[data-sync-status]')?.dataset.syncStatus === 'synced'",
      15000,
    )
    await assertPlaybackAdvances(clients, 'resynchronized playback')

    const chatMessage = 'Phase 7 iframe room hello'
    await fillInputInFrame(member, 'input[name="message"]', chatMessage)
    await clickInFrame(member, '发送')
    await Promise.all(clients.map((page) => waitForFrame(page,
      `frameDocument.querySelector('.br-chat')?.textContent?.includes(${JSON.stringify(chatMessage)}) === true`,
      15000,
    )))

    await Promise.all(clients.map((page) => waitForFrame(page,
      'frameDocument.querySelectorAll(".br-history-row").length > 0',
      15000,
    )))
    const history = expectOk(await api(appBase, `/api/music/rooms/${roomId}/history?limit=100`, {
      token: hostAuth.access_token,
    }), 'room history')
    assert(Array.isArray(history.items) && history.items.length > 0, 'room did not preserve history')
    assert(history.items.some((item) => JSON.stringify(item).includes(EXPECTED_TRACK_ALPHA)
      || JSON.stringify(item).includes(EXPECTED_TRACK_BETA)), 'room history is missing the switched tracks')

    const states = await Promise.all([
      inspectPage(host, appBase, { expectedTrack: EXPECTED_TRACK_BETA, expectedSource: secondTrack.stream_url }),
      inspectPage(member, appBase, { expectedTrack: EXPECTED_TRACK_BETA, expectedSource: secondTrack.stream_url }),
    ])
    const screenshots = [
      await capture(host, screenshotDir, 'phase7-host-desktop.png'),
      await capture(member, screenshotDir, 'phase7-member-mobile.png'),
    ]
    console.log(JSON.stringify({
      historyItems: history.items.length,
      initialPlayback,
      playback: switchedPlayback,
      playerArchitecture: 'mineradio-iframe',
      roomId,
      screenshots,
      states,
    }, null, 2))
  } catch (error) {
    const logs = fs.existsSync(temporaryRoot)
      ? fs.readdirSync(temporaryRoot).filter((name) => name.endsWith('.log')).map((name) => (
        `\n--- ${name} ---\n${fs.readFileSync(path.join(temporaryRoot, name), 'utf8').slice(-5000)}`
      )).join('')
      : ''
    throw new Error(`${error.stack || error.message}${logs}`)
  } finally {
    clients.forEach((client) => client.close())
    await Promise.all(processes.reverse().map(stopProcess))
    fs.rmSync(temporaryRoot, { force: true, recursive: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
