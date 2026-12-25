'use strict'

const http = require('node:http')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const crypto = require('node:crypto')
const tls = require('node:tls')
const { execFile } = require('node:child_process')
const mineflayer = require('mineflayer')
const { SocksClient } = require('socks')
const { Authflow, Titles } = require('prismarine-auth')

let PORT = Number(process.env.BOTLAUNCHER_PORT || 3210)
const FIRST_PORT = PORT
const CAN_TRY_NEXT_PORT = !process.env.BOTLAUNCHER_PORT
const APP_DIR = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'BotLauncher')
const AUTH_DIR = path.join(APP_DIR, 'auth')
const INSTANCE_DIR = path.join(APP_DIR, 'instances')
const CONFIG_FILE = path.join(APP_DIR, 'config.json')
const INSTANCE_FILE = path.join(INSTANCE_DIR, `launcher-${process.pid}.json`)
const WEB_DIR = path.join(__dirname, 'public')
const MAX_BODY_BYTES = 64 * 1024
const RETRY_DELAY_MS = 3000
const MAX_RETRY_DELAY_MS = 60000

fs.mkdirSync(AUTH_DIR, { recursive: true })
fs.mkdirSync(INSTANCE_DIR, { recursive: true })

function defaultConfig () {
  return {
    server: { host: '', port: 25565, version: '1.21.11', afkCommand: '/afk' },
    profiles: []
  }
}

function safeProfile (profile) {
  return {
    id: profile.id,
    name: profile.name,
    accountName: profile.accountName || '',
    proxyLabel: profile.proxyLabel || '',
    proxyHost: profile.proxyHost || '',
    proxyPort: profile.proxyPort || 1080,
    proxyUsername: profile.proxyUsername || '',
    autoProxy: Boolean(profile.autoProxy),
    proxyExitIp: profile.proxyExitIp || '',
    afkTotalMs: Number(profile.afkTotalMs || 0),
    proxyAuthConfigured: Boolean(proxyPasswords.get(profile.id))
  }
}

function loadConfig () {
  try {
    const stored = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
    return {
      server: {
        host: String(stored.server?.host || ''),
        port: Number(stored.server?.port || 25565),
        version: '1.21.11',
        afkCommand: String(stored.server?.afkCommand || '/afk')
      },
      profiles: Array.isArray(stored.profiles)
        ? stored.profiles.filter(item => item && typeof item.id === 'string').map(item => ({
            id: item.id,
            name: String(item.name || 'Minecraft-Konto'),
            accountName: String(item.accountName || ''),
            proxyLabel: String(item.proxyLabel || ''),
            proxyHost: String(item.proxyHost || ''),
            proxyPort: Number(item.proxyPort || 1080),
            proxyUsername: String(item.proxyUsername || ''),
            autoProxy: Boolean(item.autoProxy),
            proxyExitIp: String(item.proxyExitIp || ''),
            afkTotalMs: Math.max(0, Number(item.afkTotalMs || 0))
          }))
        : []
    }
  } catch {
    return defaultConfig()
  }
}

let config = loadConfig()
const proxyPasswords = new Map()
const runtimes = new Map()
const runs = new Map()
const authRuns = new Map()
const eventClients = new Set()

function saveConfig () {
  fs.mkdirSync(APP_DIR, { recursive: true })
  const tmpFile = `${CONFIG_FILE}.${process.pid}.tmp`
  fs.writeFileSync(tmpFile, JSON.stringify(config, null, 2), 'utf8')
  fs.renameSync(tmpFile, CONFIG_FILE)
}

// Re-save on startup to migrate old profiles and remove obsolete email fields.
saveConfig()

function runtimeFor (id) {
  const runtime = runtimes.get(id)
  if (runtime) return runtime
  const profile = findProfile(id)
  if (profile?.accountName) return { status: 'authorized', message: `Microsoft-Konto verbunden: ${profile.accountName}`, attempt: 0, retries: 0, login: null, logs: [] }
  return { status: 'idle', message: 'Microsoft-Konto noch nicht verbunden', attempt: 0, retries: 0, login: null, logs: [] }
}

function publicState () {
  const totalAfkMs = config.profiles.reduce((total, profile) => total + Math.max(0, Number(profile.afkTotalMs || 0)), 0)
  const activeAfkCount = [...runs.values()].filter(run => currentRun(run) && run.afkStartedAt).length
  const liveAfkMs = [...runs.values()].reduce((total, run) => {
    return total + (currentRun(run) && run.afkStartedAt ? Math.max(0, Date.now() - run.afkStartedAt) : 0)
  }, 0)
  return {
    server: config.server,
    profiles: config.profiles.map(safeProfile),
    runtimes: Object.fromEntries(config.profiles.map(profile => [profile.id, runtimeFor(profile.id)])),
    summary: { totalAfkMs: totalAfkMs + liveAfkMs, activeAfkCount }
  }
}

function publish (kind = 'state', profileId = null) {
  const event = { kind, profileId, state: publicState() }
  const line = `data: ${JSON.stringify(event)}\n\n`
  for (const response of eventClients) response.write(line)
}

function writeLog (id, message) {
  const runtime = runtimeFor(id)
  runtime.logs = [...(runtime.logs || []), { time: new Date().toLocaleTimeString('de-DE'), message: String(message) }].slice(-30)
  runtimes.set(id, runtime)
}

function updateRuntime (id, patch, kind = 'state') {
  const runtime = { ...runtimeFor(id), ...patch }
  runtimes.set(id, runtime)
  publish(kind, id)
}

function findProfile (id) {
  return config.profiles.find(profile => profile.id === id)
}

function connectProfile (id) {
  const profile = findProfile(id)
  if (!profile) throw new Error('Konto nicht gefunden.')
  if (runs.has(id)) throw new Error('Stoppe zuerst den laufenden Bot, bevor du das Microsoft-Konto neu verbindest.')
  if (authRuns.has(id)) throw new Error('Die Microsoft-Anmeldung läuft bereits.')

  const authRun = { id, cancelled: false }
  authRuns.set(id, authRun)
  updateRuntime(id, { status: 'authenticating', message: 'Microsoft-Anmeldung wird vorbereitet …', login: null })

  const onMsaCode = data => {
    if (authRuns.get(id) !== authRun || authRun.cancelled) return
    const login = {
      url: String(data.verification_uri || data.verificationUri || 'https://microsoft.com/link'),
      code: String(data.user_code || data.userCode || ''),
      message: String(data.message || 'Microsoft-Anmeldung im Browser abschließen.')
    }
    updateRuntime(id, { status: 'authenticating', message: 'Microsoft-Anmeldung erforderlich.', login })
  }

  Promise.resolve().then(async () => {
    const authflow = new Authflow(
      profile.id,
      path.join(AUTH_DIR, profile.id),
      { authTitle: Titles.MinecraftNintendoSwitch, deviceType: 'Nintendo', flow: 'live' },
      onMsaCode
    )
    const result = await authflow.getMinecraftJavaToken({ fetchProfile: true, fetchCertificates: false })
    if (authRuns.get(id) !== authRun || authRun.cancelled) return
    const accountName = result?.profile?.name
    if (!accountName) throw new Error('Microsoft-Anmeldung abgeschlossen, aber kein Minecraft-Java-Profil gefunden.')
    profile.accountName = accountName
    saveConfig()
    authRuns.delete(id)
    writeLog(id, `Microsoft-Konto verbunden: ${accountName}`)
    updateRuntime(id, { status: 'authorized', message: `Konto verbunden: ${accountName}`, login: null })
  }).catch(error => {
    if (authRuns.get(id) !== authRun || authRun.cancelled) return
    authRuns.delete(id)
    const message = error?.message || 'Microsoft-Anmeldung fehlgeschlagen.'
    writeLog(id, `Anmeldung fehlgeschlagen: ${message}`)
    updateRuntime(id, { status: 'failed', message, login: null }, 'failed')
  })
}

function proxyKey (profile) {
  if (!profile.proxyHost) return ''
  return `${profile.proxyHost.trim().toLowerCase()}:${Number(profile.proxyPort)}`
}

function validateProxyAssignment (profile) {
  const key = proxyKey(profile)
  if (!key) return null
  const collision = config.profiles.find(other => other.id !== profile.id && proxyKey(other) === key)
  return collision ? `Der SOCKS5-Endpunkt wird bereits von „${collision.name}“ verwendet.` : null
}

const EUROPEAN_COUNTRIES = new Set([
  'AL', 'AD', 'AT', 'BY', 'BE', 'BA', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR',
  'HU', 'IS', 'IE', 'IT', 'XK', 'LV', 'LI', 'LT', 'LU', 'MT', 'MD', 'MC', 'ME', 'NL', 'MK', 'NO',
  'PL', 'PT', 'RO', 'SM', 'RS', 'SK', 'SI', 'ES', 'SE', 'CH', 'TR', 'UA', 'GB', 'VA'
])
const FREE_PROXY_LIST_URL = 'https://cdn.jsdelivr.net/gh/proxyscrape/free-proxy-list@main/proxies/protocols/socks5/data.json'

function readExitIpThroughProxy (proxy) {
  return new Promise((resolve, reject) => {
    let socket
    let body = ''
    let settled = false
    const timer = setTimeout(() => finish(new Error('IP-Prüfung hat zu lange gedauert.')), 7000)
    const finish = (error, ip) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket?.destroy()
      if (error) reject(error)
      else resolve(ip)
    }

    SocksClient.createConnection({
      proxy: { host: proxy.ip, port: Number(proxy.port), type: 5 },
      command: 'connect',
      destination: { host: 'api.ipify.org', port: 443 },
      timeout: 5000
    }).then(({ socket: tunnel }) => {
      socket = tls.connect({ socket: tunnel, servername: 'api.ipify.org', rejectUnauthorized: true })
      socket.setTimeout(5000, () => finish(new Error('IP-Prüfung hat zu lange gedauert.')))
      socket.once('error', error => finish(error))
      socket.once('secureConnect', () => socket.write('GET /?format=json HTTP/1.1\r\nHost: api.ipify.org\r\nConnection: close\r\n\r\n'))
      socket.on('data', chunk => {
        body += chunk.toString('utf8')
        if (body.length > 4096) finish(new Error('Ungültige Antwort vom IP-Prüfdienst.'))
      })
      socket.once('end', () => {
        const content = body.split('\r\n\r\n').slice(1).join('\r\n\r\n').trim()
        try {
          const ip = JSON.parse(content).ip
          if (typeof ip !== 'string' || !net.isIP(ip)) throw new Error('IP-Adresse fehlt.')
          finish(null, ip)
        } catch (error) {
          finish(error)
        }
      })
    }).catch(error => finish(error))
  })
}

async function findFreeEuropeProxies (count, excludedIps = new Set(), excludedEndpoints = new Set()) {
  const response = await fetch(FREE_PROXY_LIST_URL, { signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error('Die kostenlose Proxy-Liste ist gerade nicht erreichbar.')
  const data = await response.json()
  if (!Array.isArray(data)) throw new Error('Die Proxy-Liste hat ein unerwartetes Format.')
  const candidates = data
    .filter(item => item && item.protocol === 'socks5' && EUROPEAN_COUNTRIES.has(String(item.country_code || '').toUpperCase()))
    .filter(item => net.isIP(String(item.ip || '')) === 4 && Number.isInteger(Number(item.port)) && Number(item.port) > 0 && Number(item.port) <= 65535)
    .filter(item => Number(item.uptime_percent || 0) >= 50 && Number(item.latency_ms || 99999) < 4000)
    .filter(item => !excludedEndpoints.has(`${item.ip}:${item.port}`))
    .sort((a, b) => {
      const elite = Number(b.anonymity === 'elite') - Number(a.anonymity === 'elite')
      return elite || Number(a.latency_ms || 99999) - Number(b.latency_ms || 99999)
    })
    .slice(0, Math.min(80, Math.max(24, count * 16)))

  const verified = []
  const foundIps = new Set(excludedIps)
  let next = 0
  const worker = async () => {
    while (next < candidates.length && verified.length < count) {
      const candidate = candidates[next++]
      try {
        const started = Date.now()
        const exitIp = await readExitIpThroughProxy(candidate)
        const endpoint = `${candidate.ip}:${candidate.port}`
        if (foundIps.has(exitIp) || excludedEndpoints.has(endpoint)) continue
        foundIps.add(exitIp)
        verified.push({
          host: candidate.ip,
          port: Number(candidate.port),
          exitIp,
          country: String(candidate.country || candidate.country_code || 'Europa'),
          latency: Date.now() - started
        })
      } catch {}
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, candidates.length) }, worker))
  return verified.sort((a, b) => a.latency - b.latency).slice(0, count)
}

async function assignFreeEuropeProxies () {
  if ([...runs.values()].some(run => currentRun(run))) throw new Error('Stoppe zuerst alle Bots, bevor Proxys neu zugewiesen werden.')
  const profiles = config.profiles.filter(profile => profile.accountName)
  if (!profiles.length || profiles.length !== config.profiles.length) throw new Error('Verbinde zuerst alle Microsoft-Konten.')
  const proxies = await findFreeEuropeProxies(profiles.length)
  if (proxies.length < profiles.length) throw new Error(`Nur ${proxies.length} funktionierende Proxy-IP(s) gefunden; für ${profiles.length} Konten reichen sie nicht. Es wurde nichts geändert.`)
  profiles.forEach((profile, index) => {
    const proxy = proxies[index]
    profile.proxyLabel = `Kostenlos · ${proxy.country}`
    profile.proxyHost = proxy.host
    profile.proxyPort = proxy.port
    profile.proxyUsername = ''
    profile.proxyExitIp = proxy.exitIp
    profile.autoProxy = true
    proxyPasswords.delete(profile.id)
  })
  saveConfig()
  publish()
}

async function replaceFailedFreeProxy (profile, run) {
  const excludedIps = new Set(config.profiles.filter(other => other.id !== profile.id).map(other => other.proxyExitIp).filter(Boolean))
  const excludedEndpoints = new Set([`${profile.proxyHost}:${profile.proxyPort}`])
  const [proxy] = await findFreeEuropeProxies(1, excludedIps, excludedEndpoints)
  if (!currentRun(run) || !profile.autoProxy) throw new Error('Proxy-Suche abgebrochen.')
  if (!proxy) throw new Error('Kein anderer funktionierender EU-Proxy mit freier Exit-IP gefunden.')
  profile.proxyLabel = `Kostenlos · ${proxy.country}`
  profile.proxyHost = proxy.host
  profile.proxyPort = proxy.port
  profile.proxyUsername = ''
  profile.proxyExitIp = proxy.exitIp
  saveConfig()
  publish()
  return proxy
}

function validateServer () {
  if (!config.server.host.trim()) return 'Bitte zuerst die Server-IP oder den Hostnamen eintragen.'
  if (!Number.isInteger(config.server.port) || config.server.port < 1 || config.server.port > 65535) return 'Der Server-Port muss zwischen 1 und 65535 liegen.'
  return null
}

function currentRun (run) {
  return runs.get(run.id) === run && !run.stopping
}

function finishRun (run, status, message, kind = 'state') {
  if (runs.get(run.id) !== run) return
  closeAfkInterval(run)
  clearTimeout(run.retryTimer)
  clearTimeout(run.afkTimer)
  runs.delete(run.id)
  updateRuntime(run.id, { status, message, attempt: run.attempt, retries: run.retries, login: ['failed', 'stopped'].includes(status) ? null : run.login || null }, kind)
}

function closeAfkInterval (run) {
  if (!run.afkStartedAt) return
  const profile = findProfile(run.id)
  if (profile) profile.afkTotalMs = Math.max(0, Number(profile.afkTotalMs || 0)) + Math.max(0, Date.now() - run.afkStartedAt)
  run.afkStartedAt = 0
  saveConfig()
}

setInterval(() => {
  let changed = false
  const now = Date.now()
  for (const run of runs.values()) {
    if (!currentRun(run) || !run.afkStartedAt) continue
    const profile = findProfile(run.id)
    if (!profile) continue
    profile.afkTotalMs = Math.max(0, Number(profile.afkTotalMs || 0)) + Math.max(0, now - run.afkStartedAt)
    run.afkStartedAt = now
    changed = true
  }
  if (changed) {
    saveConfig()
    publish()
  }
}, 15000).unref()

function componentText (value, depth = 0) {
  if (value == null || depth > 30) return ''
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try { return componentText(JSON.parse(trimmed), depth + 1) } catch {}
    }
    return value
  }
  if (Array.isArray(value)) return value.map(part => componentText(part, depth + 1)).join('')
  if (typeof value !== 'object') return ''
  // Minecraft can send chat components as typed NBT tags.
  if (['compound', 'list', 'string'].includes(value.type) && Object.hasOwn(value, 'value')) {
    return componentText(value.value, depth + 1)
  }
  if (value.json) return componentText(value.json, depth + 1)
  const main = value.text != null
    ? componentText(value.text, depth + 1)
    : value.translate != null
      ? componentText(value.translate, depth + 1) + (value.with ? ` ${componentText(value.with, depth + 1)}` : '')
      : ''
  return main + (value.extra ? componentText(value.extra, depth + 1) : '')
}

function reasonText (reason) {
  if (reason == null) return 'Verbindung beendet'
  if (reason instanceof Error) return reason.message
  const text = componentText(reason).replace(/§[0-9a-fk-or]/gi, '').trim()
  return text ? text.slice(0, 1000) : 'Server hat die Verbindung beendet'
}

function isServerBan (text) {
  return /\b(banned|ban|gebannt|gesperrt|blacklisted|blacklist|botting)\b/i.test(text)
}

function scheduleRetry (run, reason) {
  if (!currentRun(run) || run.recovering) return
  run.recovering = true
  run.connected = false
  closeAfkInterval(run)
  run.retries += 1
  writeLog(run.id, `Verbindung getrennt: ${reasonText(reason)}`)

  const delayMs = Math.min(MAX_RETRY_DELAY_MS, RETRY_DELAY_MS * (2 ** Math.min(run.retries - 1, 5)))
  const waitSeconds = Math.ceil(delayMs / 1000)
  const message = `Verbindung verloren. Neuer Versuch ${run.retries} in ${waitSeconds} Sekunden …`
  updateRuntime(run.id, { status: 'retrying', message, attempt: run.attempt, retries: run.retries })
  run.retryTimer = setTimeout(() => {
    if (!currentRun(run)) return
    Promise.resolve().then(async () => {
      const profile = findProfile(run.id)
      if (run.proxyFailed && profile?.autoProxy) {
        updateRuntime(run.id, { message: 'Proxy funktioniert nicht mehr – suche einen anderen EU-Proxy …' })
        try {
          const replacement = await replaceFailedFreeProxy(profile, run)
          run.proxyFailed = false
          writeLog(run.id, `Ersatz-Proxy gewählt (${replacement.country}, Exit-IP ${replacement.exitIp}).`)
        } catch (error) {
          writeLog(run.id, `Noch kein Ersatz-Proxy verfügbar: ${error.message}`)
          run.recovering = false
          scheduleRetry(run, 'Warte auf einen verfügbaren Ersatz-Proxy')
          return
        }
      }
      run.recovering = false
      connectAttempt(run)
    }).catch(error => {
      run.recovering = false
      writeLog(run.id, error.message)
      scheduleRetry(run, error.message)
    })
  }, delayMs)
}

function connectAttempt (run) {
  if (!currentRun(run)) return
  const profile = findProfile(run.id)
  const serverError = validateServer()
  if (!profile || serverError) {
    finishRun(run, 'failed', serverError || 'Konto wurde entfernt.', 'failed')
    return
  }

  run.attempt += 1
  run.connected = false
  run.recovering = false
  run.afkSent = false
  run.login = null
  updateRuntime(run.id, {
    status: 'connecting',
    message: `Verbindungsversuch ${run.attempt} …`,
    attempt: run.attempt,
    retries: run.retries,
    login: null
  })

  const options = {
    // createBot requires a non-empty username before Microsoft auth runs.
    // This stable per-profile key is only used for the local token cache;
    // Microsoft device login supplies the real Minecraft profile name.
    username: profile.id,
    auth: 'microsoft',
    profilesFolder: path.join(AUTH_DIR, profile.id),
    host: config.server.host.trim(),
    port: config.server.port,
    version: config.server.version,
    hideErrors: true,
    logErrors: false,
    clientSettings: {
      viewDistance: 2,
      particleStatus: 'minimal',
      enableServerListing: false
    },
    onMsaCode: data => {
      if (!currentRun(run)) return
      run.login = {
        url: String(data.verification_uri || data.verificationUri || 'https://microsoft.com/link'),
        code: String(data.user_code || data.userCode || ''),
        message: String(data.message || 'Microsoft-Anmeldung im Browser abschließen.')
      }
      updateRuntime(run.id, { login: run.login, message: 'Microsoft-Anmeldung erforderlich.' })
    }
  }

  if (profile.proxyHost) {
    options.connect = client => {
      const proxy = {
        host: profile.proxyHost.trim(),
        port: Number(profile.proxyPort),
        type: 5
      }
      const username = profile.proxyUsername.trim()
      const password = proxyPasswords.get(profile.id)
      if (username) proxy.userId = username
      if (password) proxy.password = password
      SocksClient.createConnection({
        proxy,
        command: 'connect',
        destination: { host: config.server.host.trim(), port: config.server.port },
        timeout: 15000
      }).then(({ socket }) => {
        if (!currentRun(run)) {
          socket.destroy()
          return
        }
        socket.on('error', () => { run.proxyFailed = true })
        client.setSocket(socket)
        client.emit('connect')
      }).catch(error => {
        if (!currentRun(run)) return
        run.proxyFailed = true
        client.emit('error', error)
        client.emit('end', error?.message || 'SOCKS5-Verbindung fehlgeschlagen')
      })
    }
  }

  try {
    const bot = mineflayer.createBot(options)
    run.bot = bot
    bot.on('login', () => {
      if (currentRun(run)) updateRuntime(run.id, { message: 'Angemeldet, Welt wird geladen …' })
    })
    bot.on('spawn', () => {
      if (!currentRun(run)) return
      run.connected = true
      run.retries = 0
      run.recovering = false
      if (profile.accountName !== bot.username) {
        profile.accountName = bot.username
        saveConfig()
      }
      updateRuntime(run.id, { status: 'connected', message: 'Verbunden', attempt: run.attempt, retries: 0, login: null })
      if (!run.afkSent) {
        run.afkSent = true
        run.afkTimer = setTimeout(() => {
          if (!currentRun(run) || !run.connected || run.bot !== bot) return
          const command = config.server.afkCommand.trim()
          if (!command) return
          try {
            bot.chat(command)
            run.afkStartedAt = Date.now()
            writeLog(run.id, `Befehl gesendet: ${command}`)
            publish('state', run.id)
          } catch (error) {
            writeLog(run.id, `AFK-Befehl fehlgeschlagen: ${error.message}`)
            publish('state', run.id)
          }
        }, 1200)
      }
    })
    bot.on('kicked', reason => {
      if (!currentRun(run)) return
      const message = reasonText(reason)
      writeLog(run.id, `Vom Server getrennt: ${message}`)
      if (isServerBan(message)) {
        finishRun(run, 'failed', `Vom Server gesperrt: ${message}`, 'failed')
        return
      }
      publish('state', run.id)
    })
    bot.on('error', error => {
      if (!currentRun(run)) return
      writeLog(run.id, `Fehler: ${error?.message || error}`)
      updateRuntime(run.id, { message: `Fehler: ${error?.message || error}` })
      if (!run.connected) scheduleRetry(run, error?.message || error)
    })
    bot.once('end', reason => scheduleRetry(run, reason))
  } catch (error) {
    scheduleRetry(run, error?.message || error)
  }
}

function startProfile (id) {
  const profile = findProfile(id)
  if (!profile) throw new Error('Konto nicht gefunden.')
  if (!profile.accountName) throw new Error('Verbinde zuerst ein vorhandenes Microsoft-Konto.')
  if (authRuns.has(id)) throw new Error('Warte, bis die Microsoft-Anmeldung abgeschlossen ist.')
  if (runs.has(id)) throw new Error('Dieses Konto läuft bereits.')
  const serverError = validateServer()
  if (serverError) throw new Error(serverError)
  const proxyError = validateProxyAssignment(profile)
  if (proxyError) throw new Error(proxyError)
  if (profile.proxyExitIp) {
    const sameExit = config.profiles.find(other => other.id !== id && other.proxyExitIp === profile.proxyExitIp)
    if (sameExit) throw new Error(`„${profile.name}“ und „${sameExit.name}“ haben dieselbe geprüfte Exit-IP.`)
  }

  if (!profile.proxyHost) {
    const otherDirect = config.profiles.find(other => other.id !== id && runs.has(other.id) && !other.proxyHost)
    if (otherDirect) throw new Error(`„${otherDirect.name}“ läuft bereits ohne Proxy. Weise jedem gleichzeitig gestarteten Konto einen eigenen SOCKS5-Endpunkt zu.`)
  }

  const run = { id, attempt: 0, retries: 0, bot: null, connected: false, recovering: false, stopping: false, afkSent: false, login: null, retryTimer: null, afkTimer: null }
  runs.set(id, run)
  updateRuntime(id, { status: 'connecting', message: 'Wird gestartet …', attempt: 0, retries: 0, login: null, logs: runtimeFor(id).logs || [] })
  connectAttempt(run)
}

function stopProfile (id) {
  const authRun = authRuns.get(id)
  if (authRun) {
    authRun.cancelled = true
    authRuns.delete(id)
    updateRuntime(id, { status: 'stopped', message: 'Anmeldung abgebrochen', login: null })
  }
  const run = runs.get(id)
  if (!run) {
    updateRuntime(id, { status: 'stopped', message: 'Gestoppt', login: null })
    return
  }
  run.stopping = true
  clearTimeout(run.retryTimer)
  clearTimeout(run.afkTimer)
  try {
    run.bot?.end('Vom Launcher gestoppt')
  } catch {}
  finishRun(run, 'stopped', 'Gestoppt')
}

function startAll () {
  if (!config.profiles.length) throw new Error('Lege zuerst mindestens ein Minecraft-Konto an.')
  const unlinked = config.profiles.find(profile => !profile.accountName)
  if (unlinked) throw new Error(`Verbinde zuerst das Microsoft-Konto „${unlinked.name}“.`)
  const serverError = validateServer()
  if (serverError) throw new Error(serverError)
  const seen = new Map()
  const seenExitIps = new Map()
  let directProfile = null
  for (const profile of config.profiles) {
    const key = proxyKey(profile)
    if (!key) {
      if (directProfile) throw new Error(`„${profile.name}“ und „${directProfile}“ würden dieselbe direkte IP verwenden. Starte höchstens ein Konto ohne Proxy.`)
      directProfile = profile.name
      continue
    }
    if (seen.has(key)) throw new Error(`„${profile.name}“ und „${seen.get(key)}“ verwenden denselben SOCKS5-Endpunkt.`)
    seen.set(key, profile.name)
    if (profile.proxyExitIp && seenExitIps.has(profile.proxyExitIp)) throw new Error(`„${profile.name}“ und „${seenExitIps.get(profile.proxyExitIp)}“ haben dieselbe geprüfte Exit-IP.`)
    if (profile.proxyExitIp) seenExitIps.set(profile.proxyExitIp, profile.name)
  }
  const pendingProfiles = config.profiles.filter(profile => !runs.has(profile.id))
  pendingProfiles.forEach((profile, index) => {
    setTimeout(() => {
      try {
        startProfile(profile.id)
      } catch (error) {
        updateRuntime(profile.id, { status: 'failed', message: error.message }, 'failed')
      }
    }, index * 1200)
  })
}

function sendJson (response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  response.end(body)
}

function readJson (request) {
  return new Promise((resolve, reject) => {
    let data = ''
    request.on('data', chunk => {
      data += chunk
      if (Buffer.byteLength(data) > MAX_BODY_BYTES) {
        reject(new Error('Anfrage ist zu groß.'))
        request.destroy()
      }
    })
    request.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {})
      } catch {
        reject(new Error('Ungültige JSON-Anfrage.'))
      }
    })
    request.on('error', reject)
  })
}

function validateOrigin (request) {
  const origin = request.headers.origin
  return !origin || origin === `http://127.0.0.1:${PORT}`
}

function handleProfileSave (body, id = crypto.randomUUID()) {
  const current = findProfile(id)
  const name = String(body.name || '').trim().slice(0, 60) || `Konto ${config.profiles.length + 1}`
  const proxyLabel = String(body.proxyLabel || '').trim().slice(0, 60)
  const proxyHost = String(body.proxyHost || '').trim().slice(0, 253)
  const proxyPort = body.proxyPort === '' || body.proxyPort == null ? 1080 : Number(body.proxyPort)
  const proxyUsername = String(body.proxyUsername || '').trim().slice(0, 120)
  if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) throw new Error('Der SOCKS5-Port muss zwischen 1 und 65535 liegen.')

  const profile = { id, name, accountName: current?.accountName || '', proxyLabel, proxyHost, proxyPort, proxyUsername, autoProxy: false, proxyExitIp: '', afkTotalMs: Math.max(0, Number(current?.afkTotalMs || 0)) }
  const duplicate = validateProxyAssignment(profile)
  if (duplicate) throw new Error(duplicate)
  if (body.proxyPassword) proxyPasswords.set(id, String(body.proxyPassword))
  else if (body.clearProxyPassword) proxyPasswords.delete(id)
  else if (current && (current.proxyHost !== proxyHost || current.proxyPort !== proxyPort || current.proxyUsername !== proxyUsername)) proxyPasswords.delete(id)

  if (current) config.profiles = config.profiles.map(item => item.id === id ? profile : item)
  else config.profiles.push(profile)
  saveConfig()
  return safeProfile(profile)
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${PORT}`)
  try {
    if (url.pathname.startsWith('/api/') && !validateOrigin(request)) {
      sendJson(response, 403, { error: 'Unerlaubte Anfragequelle.' })
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/state') {
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/health') {
      sendJson(response, 200, { app: 'bot-launcher' })
      return
    }
    if (request.method === 'GET' && url.pathname === '/api/events') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
      })
      response.write(`data: ${JSON.stringify({ kind: 'state', state: publicState() })}\n\n`)
      eventClients.add(response)
      request.on('close', () => eventClients.delete(response))
      return
    }
    if (request.method === 'PUT' && url.pathname === '/api/server') {
      const body = await readJson(request)
      config.server.host = String(body.host || '').trim().slice(0, 253)
      config.server.port = Number(body.port || 25565)
      config.server.afkCommand = String(body.afkCommand || '/afk').trim().slice(0, 100)
      config.server.version = '1.21.11'
      const error = validateServer()
      if (error) throw new Error(error)
      saveConfig()
      publish()
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/profiles') {
      const body = await readJson(request)
      handleProfileSave(body)
      publish()
      sendJson(response, 201, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/proxies/free-europe') {
      await assignFreeEuropeProxies()
      sendJson(response, 200, publicState())
      return
    }
    const connectRoute = url.pathname.match(/^\/api\/profiles\/([0-9a-f-]+)\/connect$/i)
    if (connectRoute && request.method === 'POST') {
      connectProfile(connectRoute[1])
      sendJson(response, 202, publicState())
      return
    }
    const directRoute = url.pathname.match(/^\/api\/profiles\/([0-9a-f-]+)\/direct$/i)
    if (directRoute && request.method === 'POST') {
      const profile = findProfile(directRoute[1])
      if (!profile) throw new Error('Konto nicht gefunden.')
      if (runs.has(profile.id)) stopProfile(profile.id)
      profile.proxyLabel = ''
      profile.proxyHost = ''
      profile.proxyPort = 1080
      profile.proxyUsername = ''
      profile.proxyExitIp = ''
      profile.autoProxy = false
      proxyPasswords.delete(profile.id)
      saveConfig()
      publish()
      sendJson(response, 200, publicState())
      return
    }
    const profileRoute = url.pathname.match(/^\/api\/profiles\/([0-9a-f-]+)$/i)
    if (profileRoute && request.method === 'PUT') {
      const id = profileRoute[1]
      if (!findProfile(id)) throw new Error('Konto nicht gefunden.')
      const body = await readJson(request)
      handleProfileSave(body, id)
      publish()
      sendJson(response, 200, publicState())
      return
    }
    if (profileRoute && request.method === 'DELETE') {
      const id = profileRoute[1]
      if (runs.has(id) || authRuns.has(id)) stopProfile(id)
      config.profiles = config.profiles.filter(profile => profile.id !== id)
      proxyPasswords.delete(id)
      runtimes.delete(id)
      saveConfig()
      publish()
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/start') {
      const body = await readJson(request)
      startProfile(String(body.id || ''))
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/start-all') {
      startAll()
      sendJson(response, 202, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/stop') {
      const body = await readJson(request)
      stopProfile(String(body.id || ''))
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/stop-all') {
      for (const id of new Set([...runs.keys(), ...authRuns.keys()])) stopProfile(id)
      sendJson(response, 200, publicState())
      return
    }
    if (request.method === 'POST' && url.pathname === '/api/shutdown') {
      sendJson(response, 202, { ok: true })
      setTimeout(() => {
        for (const id of new Set([...runs.keys(), ...authRuns.keys()])) stopProfile(id)
        for (const client of eventClients) client.end()
        eventClients.clear()
        server.close(() => process.exit(0))
        setTimeout(() => process.exit(0), 1500).unref()
      }, 100)
      return
    }

    if (request.method === 'GET') {
      const allowedFiles = {
        '/': 'index.html',
        '/index.html': 'index.html',
        '/style.css': 'style.css',
        '/app.js': 'app.js'
      }
      const file = allowedFiles[url.pathname]
      if (file) {
        const content = fs.readFileSync(path.join(WEB_DIR, file))
        const contentType = file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8'
        response.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
        response.end(content)
        return
      }
    }
    sendJson(response, 404, { error: 'Nicht gefunden.' })
  } catch (error) {
    sendJson(response, 400, { error: error.message || 'Unbekannter Fehler.' })
  }
})

function listenOnPort (port) {
  PORT = port
  const onListening = () => {
    server.removeListener('error', onError)
    const appUrl = `http://127.0.0.1:${PORT}`
    fs.writeFileSync(INSTANCE_FILE, JSON.stringify({ pid: process.pid, port: PORT }), 'utf8')
    console.log(`Bot Launcher läuft: ${appUrl}`)
    if (PORT !== FIRST_PORT) console.log(`Port ${FIRST_PORT} war belegt; automatisch Port ${PORT} gewählt.`)
    console.log(`Kontodaten liegen lokal unter: ${APP_DIR}`)
    if (process.env.BOTLAUNCHER_NO_OPEN !== '1' && process.platform === 'win32') {
      setTimeout(() => execFile('cmd.exe', ['/c', 'start', '', appUrl], { windowsHide: true }, () => {}), 400)
    }
  }
  const onError = error => {
    server.removeListener('listening', onListening)
    if (error.code === 'EADDRINUSE' && CAN_TRY_NEXT_PORT && port < FIRST_PORT + 20) {
      listenOnPort(port + 1)
      return
    }
    console.error(`Launcher konnte Port ${PORT} nicht öffnen: ${error.message}`)
    process.exitCode = 1
  }
  server.once('listening', onListening)
  server.once('error', onError)
  server.listen(port, '127.0.0.1')
}

listenOnPort(FIRST_PORT)

process.on('exit', () => {
  try { fs.rmSync(INSTANCE_FILE, { force: true }) } catch {}
})

process.on('SIGINT', () => {
  for (const id of new Set([...runs.keys(), ...authRuns.keys()])) stopProfile(id)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
})
