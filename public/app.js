'use strict'

const profileList = document.querySelector('#profile-list')
const flash = document.querySelector('#flash')
const serverForm = document.querySelector('#server-form')
const addForm = document.querySelector('#add-form')
const accountCount = document.querySelector('#account-count')
const afkTotalTime = document.querySelector('#afk-total-time')
let lastProfileSignature = ''
let serverDirty = false
let flashTimer = null
let stateCache = null
let afkBaseMs = 0
let afkSnapshotAt = Date.now()
let activeAfkCount = 0

function renderAfkTotal () {
  const totalSeconds = Math.floor((afkBaseMs + activeAfkCount * Math.max(0, Date.now() - afkSnapshotAt)) / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  afkTotalTime.textContent = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}
setInterval(renderAfkTotal, 1000)

const statusNames = {
  idle: 'Bereit',
  authenticating: 'Anmeldung …',
  authorized: 'Konto verbunden',
  connecting: 'Verbindet …',
  connected: 'Verbunden',
  retrying: 'Verbindet neu …',
  failed: 'Fehler',
  stopped: 'Gestoppt'
}

function escapeHtml (value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
}

function safeMicrosoftUrl (value) {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return null
    const host = url.hostname.toLowerCase()
    if (host === 'microsoft.com' || host.endsWith('.microsoft.com') || host === 'live.com' || host.endsWith('.live.com') || host.endsWith('.microsoftonline.com')) return url.href
  } catch {}
  return null
}

async function api (url, method = 'GET', body) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error || `Anfrage fehlgeschlagen (${response.status}).`)
  return result
}

function showFlash (message, isError = false) {
  flash.textContent = message
  flash.style.color = isError ? 'var(--red)' : ''
  flash.classList.toggle('is-error', isError)
  clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { flash.textContent = ''; flash.classList.remove('is-error') }, 6500)
}

function renderProfiles (state) {
  const profiles = state.profiles || []
  accountCount.textContent = String(profiles.length)
  lastProfileSignature = JSON.stringify(profiles)
  if (!profiles.length) {
    profileList.innerHTML = '<div class="empty-state"><strong>Noch keine Konten angelegt</strong>Füge ein Microsoft-Konto hinzu, um einen headless Bot zu starten.</div>'
    return
  }

  profileList.innerHTML = profiles.map(profile => {
    const runtime = state.runtimes?.[profile.id] || { status: profile.accountName ? 'authorized' : 'idle', message: 'Nicht gestartet', logs: [] }
    const proxyText = profile.proxyHost
      ? `${profile.proxyLabel ? `${profile.proxyLabel} · ` : ''}${profile.proxyHost}:${profile.proxyPort}${profile.proxyExitIp ? ` · IP ${profile.proxyExitIp}` : ''}`
      : 'Direkte Verbindung · kein SOCKS5'
    const passwordPlaceholder = profile.proxyAuthConfigured ? 'Passwort hinterlegt (bis Neustart)' : 'Optional'
    const proxyDisabled = profile.accountName ? '' : 'disabled'
    return `
      <article class="profile-card" data-id="${escapeHtml(profile.id)}">
        <div class="card-top">
          <div class="avatar" aria-hidden="true">${escapeHtml((profile.name || 'B').slice(0, 1).toUpperCase())}</div>
          <div class="identity"><h3>${escapeHtml(profile.name)}</h3><p>${profile.accountName ? `Minecraft-Konto: ${escapeHtml(profile.accountName)}` : 'Microsoft-Konto zuerst verbinden'}</p></div>
          <span class="status" data-role="status" data-status="${escapeHtml(runtime.status || 'idle')}">${escapeHtml(statusNames[runtime.status] || 'Bereit')}</span>
        </div>
        <p class="runtime-message" data-role="message">${escapeHtml(runtime.message || 'Nicht gestartet')}</p>
        <div class="login-box hidden" data-role="login"></div>
        <div class="profile-form">
          <label class="field"><span>Launcher-Name</span><input data-field="name" value="${escapeHtml(profile.name)}" maxlength="60"></label>
          <label class="field"><span>Tunnel-Ort</span><input data-field="proxyLabel" value="${escapeHtml(profile.proxyLabel)}" placeholder="Berlin" maxlength="60" ${proxyDisabled}></label>
          <label class="field"><span>SOCKS5-Host</span><input data-field="proxyHost" value="${escapeHtml(profile.proxyHost)}" placeholder="Proxy-Host" ${proxyDisabled}></label>
          <label class="field small-field"><span>Port</span><input data-field="proxyPort" type="number" min="1" max="65535" value="${escapeHtml(profile.proxyPort || 1080)}" ${proxyDisabled}></label>
          <label class="field"><span>Proxy-Benutzer</span><input data-field="proxyUsername" value="${escapeHtml(profile.proxyUsername)}" autocomplete="off" ${proxyDisabled}></label>
          <label class="field"><span>Proxy-Passwort</span><input data-field="proxyPassword" type="password" placeholder="${escapeHtml(passwordPlaceholder)}" autocomplete="new-password" ${proxyDisabled}></label>
        </div>
        <div class="card-actions">
          <span class="proxy-info">${escapeHtml(proxyText)}</span>
          <button class="button button-quiet" data-action="save" type="button">Änderungen speichern</button>
          <button class="button button-secondary" data-action="direct" type="button" ${profile.proxyHost ? '' : 'disabled'}>Proxy entfernen</button>
          <button class="button button-secondary" data-action="connect" type="button">${profile.accountName ? 'Microsoft neu prüfen' : 'Microsoft verbinden'}</button>
          <button class="button button-primary" data-action="start" type="button">▶ Start</button>
          <button class="button button-secondary" data-action="stop" type="button">Stop</button>
          <button class="button button-danger" data-action="delete" type="button">Entfernen</button>
        </div>
        <div class="logs" data-role="logs"></div>
      </article>`
  }).join('')
  for (const profile of profiles) applyRuntime(profile.id, state.runtimes?.[profile.id] || {})
}

function setServerFields (server) {
  if (serverDirty || !server) return
  serverForm.elements.host.value = server.host || ''
  serverForm.elements.port.value = server.port || 25565
  serverForm.elements.afkCommand.value = server.afkCommand || '/afk'
}

function applyRuntime (id, runtime) {
  const card = profileList.querySelector(`[data-id="${CSS.escape(id)}"]`)
  if (!card) return
  const status = card.querySelector('[data-role="status"]')
  const message = card.querySelector('[data-role="message"]')
  const login = card.querySelector('[data-role="login"]')
  const logs = card.querySelector('[data-role="logs"]')
  const oldStatus = status.dataset.status
  const statusName = statusNames[runtime.status] || 'Bereit'
  status.dataset.status = runtime.status || 'idle'
  status.textContent = statusName
  message.textContent = runtime.message || 'Nicht gestartet'
  const profile = stateCache?.profiles.find(item => item.id === id)
  const busy = ['authenticating', 'connecting', 'connected', 'retrying'].includes(runtime.status)
  card.querySelector('[data-action="start"]').disabled = !profile?.accountName || busy
  card.querySelector('[data-action="connect"]').disabled = ['authenticating', 'connecting', 'connected', 'retrying'].includes(runtime.status)
  card.querySelector('[data-action="stop"]').disabled = !busy

  if (runtime.login?.code) {
    const url = safeMicrosoftUrl(runtime.login.url)
    login.classList.remove('hidden')
    login.innerHTML = `<span class="login-copy"><strong>Microsoft-Anmeldung abschließen</strong>${escapeHtml(runtime.login.message || 'Link öffnen und diesen Code eingeben.')}</span><span class="login-code">${escapeHtml(runtime.login.code)}</span>${url ? `<a class="login-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Microsoft öffnen ↗</a>` : ''}`
  } else {
    login.classList.add('hidden')
    login.textContent = ''
  }
  logs.innerHTML = (runtime.logs || []).slice(-4).map(item => `<div>${escapeHtml(item.time)} · ${escapeHtml(item.message)}</div>`).join('')

  if (runtime.status === 'failed' && oldStatus !== 'failed' && 'Notification' in window && Notification.permission === 'granted') {
    const profile = stateCache?.profiles.find(item => item.id === id)
    new Notification('Launcher-Verbindung fehlgeschlagen', { body: `${profile?.name || 'Minecraft-Konto'}: ${runtime.message || 'Verbindung fehlgeschlagen.'}` })
  }
}

function applyState (state) {
  stateCache = state
  afkBaseMs = Math.max(0, Number(state.summary?.totalAfkMs || 0))
  activeAfkCount = Math.max(0, Number(state.summary?.activeAfkCount || 0))
  afkSnapshotAt = Date.now()
  renderAfkTotal()
  setServerFields(state.server)
  const signature = JSON.stringify(state.profiles || [])
  if (signature !== lastProfileSignature) renderProfiles(state)
  else for (const profile of state.profiles || []) applyRuntime(profile.id, state.runtimes?.[profile.id] || {})
}

async function refreshState () {
  applyState(await api('/api/state'))
}

async function requestNotifications () {
  if ('Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission() } catch {}
  }
}

serverForm.addEventListener('input', () => { serverDirty = true })
serverForm.addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(serverForm)
  try {
    const state = await api('/api/server', 'PUT', {
      host: form.get('host'),
      port: Number(form.get('port')),
      afkCommand: form.get('afkCommand')
    })
    serverDirty = false
    applyState(state)
    showFlash('Server-Einstellungen gespeichert.')
  } catch (error) { showFlash(error.message, true) }
})

addForm.addEventListener('submit', async event => {
  event.preventDefault()
  const form = new FormData(addForm)
  try {
    const created = await api('/api/profiles', 'POST', { name: form.get('name') })
    const profile = created.profiles.at(-1)
    addForm.reset()
    document.querySelector('.add-panel').open = false
    applyState(created)
    const state = await api(`/api/profiles/${encodeURIComponent(profile.id)}/connect`, 'POST', {})
    applyState(state)
    showFlash('Microsoft-Anmeldung gestartet. Öffne den Link und bestätige den Gerätecode.')
  } catch (error) { showFlash(error.message, true) }
})

profileList.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]')
  if (!button) return
  const card = button.closest('.profile-card')
  const id = card.dataset.id
  const action = button.dataset.action
  try {
    if (action === 'connect') {
      const state = await api(`/api/profiles/${encodeURIComponent(id)}/connect`, 'POST', {})
      applyState(state)
      showFlash('Microsoft-Konto wird geprüft. Bei Bedarf erscheint ein Gerätecode.')
    } else if (action === 'start') {
      await requestNotifications()
      const state = await api('/api/start', 'POST', { id })
      applyState(state)
      showFlash('Bot wird gestartet. Beim ersten Start erscheint der Microsoft-Anmeldelink.')
    } else if (action === 'stop') {
      applyState(await api('/api/stop', 'POST', { id }))
      showFlash('Bot gestoppt.')
    } else if (action === 'save') {
      const value = field => card.querySelector(`[data-field="${field}"]`).value
      const body = {
        name: value('name'), proxyLabel: value('proxyLabel'),
        proxyHost: value('proxyHost'), proxyPort: Number(value('proxyPort')),
        proxyUsername: value('proxyUsername'), proxyPassword: value('proxyPassword')
      }
      const state = await api(`/api/profiles/${encodeURIComponent(id)}`, 'PUT', body)
      applyState(state)
      showFlash('Kontoeinstellungen gespeichert.')
    } else if (action === 'direct') {
      applyState(await api(`/api/profiles/${encodeURIComponent(id)}/direct`, 'POST', {}))
      showFlash('Proxy entfernt. Du kannst den Bot jetzt direkt starten.')
    } else if (action === 'delete') {
      const profile = stateCache?.profiles.find(item => item.id === id)
      if (!window.confirm(`„${profile?.name || 'Dieses Konto'}“ entfernen? Ein laufender Bot oder eine Anmeldung wird beendet.`)) return
      applyState(await api(`/api/profiles/${encodeURIComponent(id)}`, 'DELETE'))
      showFlash('Konto entfernt.')
    }
  } catch (error) { showFlash(error.message, true) }
})

document.querySelector('#start-all').addEventListener('click', async event => {
  event.currentTarget.disabled = true
  await requestNotifications()
  try {
    applyState(await api('/api/start-all', 'POST', {}))
    showFlash('Bots werden nacheinander gestartet. Höchstens ein Konto kann direkt verbinden.')
  } catch (error) { showFlash(error.message, true) } finally { event.currentTarget.disabled = false }
})

document.querySelector('#stop-all').addEventListener('click', async event => {
  try {
    applyState(await api('/api/stop-all', 'POST', {}))
    showFlash('Alle Bots gestoppt.')
  } catch (error) { showFlash(error.message, true) }
})

document.querySelector('#auto-proxy').addEventListener('click', async event => {
  if (!window.confirm('Kostenlose öffentliche Proxys werden von fremden Personen betrieben. Sie können Minecraft-Verkehr mitlesen oder ausfallen. Microsoft-Anmeldung und Passwort werden nicht über diese Proxys eingegeben. Trotzdem fortfahren?')) return
  const button = event.currentTarget
  button.disabled = true
  showFlash('Suche und prüfe kostenlose EU-Proxys. Das kann etwas dauern …')
  try {
    applyState(await api('/api/proxies/free-europe', 'POST', {}))
    showFlash('Proxys wurden geprüft und mit verschiedenen Exit-IPs zugewiesen.')
  } catch (error) {
    showFlash(error.message, true)
  } finally {
    button.disabled = false
  }
})

async function initialize () {
  try {
    applyState(await api('/api/state'))
    const events = new EventSource('/api/events')
    events.onmessage = event => {
      try {
        const payload = JSON.parse(event.data)
        if (payload.state) applyState(payload.state)
      } catch {}
    }
  } catch (error) { showFlash(error.message, true) }
}

initialize()
