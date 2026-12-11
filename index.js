/**
 * Host half of the handwriting notebook.
 *
 * The library lives in DSH_HOME/handwriting-notebook so it is shared by every
 * workspace and survives switching sessions. Each note is an editable JSON
 * document (strokes, text, images, AI transcript); index.json is only a cache
 * that can be rebuilt from the note files.
 */
import { promises as fsp, existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import http from 'node:http'

export const name = 'handwriting-notebook'
export const inject = ['tools']

const DSH_HOME_ENV = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
const DSH_HOME = DSH_HOME_ENV !== '' ? DSH_HOME_ENV : path.join(os.homedir(), '.dsh')
const DSH_HOME_SOURCE = DSH_HOME_ENV !== '' ? 'DSH_HOME' : 'os.homedir()'
const DATA_HOME = path.join(DSH_HOME, 'handwriting-notebook')
const NOTES_DIR = path.join(DATA_HOME, 'notes')
const INDEX_FILE = path.join(DATA_HOME, 'index.json')
const BACKUP_DIR = path.join(DATA_HOME, 'backup')
const LATEST_BACKUP_FILE = path.join(BACKUP_DIR, 'latest.json')
const BACKUP_REFRESH_MS = 10 * 60 * 1000
const BACKUP_TICK_MS = 5 * 60 * 1000
const PUBLIC_EXPORT_FOLDER = '思考本备份'
const PUBLIC_EXPORT_NAME = 'handwriting-notebook-latest.json'
const BACKUP_PORT_BASE = Number(process.env.HW_BACKUP_PORT || 18642)
const BACKUP_TOKEN_FILE = path.join(BACKUP_DIR, 'token.txt')
const PUBLIC_EXPORT_ROOTS = [
  process.env.DSHM_PUBLIC_DIR || '',
  process.env.DSHM_WORKSPACE || '',
  '/storage/Users/currentUser/Download/com.dshm.dshclient',
  '/storage/Users/currentUser/Download',
  '/storage/Users/currentUser/Documents',
  '/storage/Users/currentUser/Desktop',
  '/storage/media/100/local/files/Docs',
  '/storage/media/100/local/files/Documents',
  '/storage/media/100/local/files/Download',
].filter(Boolean)
const HMS_QUEUE = path.join(DSH_HOME, 'speech-to-text', 'hms-bridge')
const MAX_NOTE_BYTES = 24 * 1024 * 1024
const MAX_ASR_BYTES = 20 * 1024 * 1024
const MAX_TITLE = 120
const API_INDEX = '/api/handwriting-notebook/index'
const API_NOTE = '/api/handwriting-notebook/note'
const API_SAVE = '/api/handwriting-notebook/save'
const API_OP = '/api/handwriting-notebook/op'
const API_EXPORT = '/api/handwriting-notebook/export'
const API_IMPORT = '/api/handwriting-notebook/import'
const API_BACKUP = '/api/handwriting-notebook/backup'
const API_BACKUP_URL = '/api/handwriting-notebook/backup/url'
const API_ASR = '/api/handwriting-notebook/asr'
const API_ACTIVITY = '/api/handwriting-notebook/activity'
const API_AI_ORGANIZE = '/api/handwriting-notebook/ai/organize'
const API_AI_STATUS = '/api/handwriting-notebook/ai/status'
const API_AI_CONFIG = '/api/handwriting-notebook/ai/config'
const PLUGIN_VERSION = '0.2.26'
const AI_CONFIG_FILE = path.join(DATA_HOME, 'config.json')
const AI_DEFAULT_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4'
const AI_DEFAULT_MODEL = 'glm-4.7-flash'
const AI_DEFAULT_ORGANIZE_MODEL = 'glm-4.5-flash'
const AI_ORGANIZE_TIMEOUT = 20000
const AI_ORGANIZE_RETRY_DELAY = 2000
const AI_ORGANIZE_MAX_TOKENS = 320
const AI_ORGANIZE_MAX_TOKENS_THINKING = 2048
const AI_ORGANIZE_TEXT_LIMIT = 1200
const ORGANIZE_SYSTEM = '整理成 1 个标题 + 3–6 行短句：去掉口头语、重复、语气词，保留数字与专名，按原顺序；不加 Markdown 符号，只输出这些行。'
const FORCED_MODE = String(process.env.HW_MODE || '').toLowerCase()
const DSHM_ENV = String(process.env.DSHM_PLATFORM || '').toLowerCase()
const hmsBridgePresent = () => { try { return existsSync(HMS_QUEUE) } catch { return false } }
const resolveMode = () => {
  if (FORCED_MODE === 'local' || FORCED_MODE === 'remote') return FORCED_MODE
  if (hmsBridgePresent() || DSHM_ENV === 'ohos') return 'local'
  return 'remote'
}
const MODE = resolveMode()
const hostLabel = () => String(process.env.HW_HOST_LABEL || '').trim() || (MODE === 'local' ? '平板' : '电脑')
const displayHost = () => `${MODE === 'local' ? '本地' : '远端'} · ${hostLabel()}`
const FORCED_ASR = String(process.env.HW_ASR_BACKEND || '').trim().toLowerCase()
const asrHomeLooksOhos = () => {
  const home = DSH_HOME.replace(/\\/g, '/')
  return /(^|\/)dsh\/home(\/|$)/.test(home) || /\/data\/storage\/el\d+\/base\/hap(\/|$)/.test(home)
}
const resolveAsrBackend = () => {
  if (['hms', 'fish-ears', 'none'].includes(FORCED_ASR)) return FORCED_ASR
  if (String(process.env.HW_ASR_FALLBACK || '') === '1') return 'fish-ears'
  if (hmsBridgePresent()) return 'hms'
  if (DSHM_ENV === 'ohos' || asrHomeLooksOhos()) return 'none'
  return 'fish-ears'
}
const dataHomeState = { checked: false, writable: false, error: '' }

const PAPER = new Set(['blank', 'lined', 'grid'])
const now = () => new Date().toISOString()
const str = (value, max = 100000) => typeof value === 'string' ? value.slice(0, max) : ''
const num = (value, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback

function safeId(value) {
  const id = str(value, 80).trim()
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : ''
}

function notePath(id) {
  return path.join(NOTES_DIR, `${id}.json`)
}

function metaOf(note) {
  const texts = note.canvas.texts.map((item) => item.text).join(' ').replace(/\s+/g, ' ').trim()
  const chat = note.ai.messages.map((message) => message.text).join(' ').replace(/\s+/g, ' ').trim()
  const excerpt = (texts || note.ocr.text || chat).slice(0, 280)
  return {
    id: note.id,
    title: note.title,
    titleEdited: note.titleEdited === true,
    folderId: note.folderId || '',
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
    openedAt: note.openedAt || note.updatedAt,
    paper: note.paper,
    strokes: note.canvas.strokes.length,
    texts: note.canvas.texts.length,
    images: note.canvas.images.length,
    messages: note.ai.messages.length,
    recordings: note.audio.length,
    excerpt,
  }
}

function emptyIndex() {
  return { version: 1, folders: [], notes: [] }
}

function normalizeOrigin(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const id = safeId(raw.id)
  if (!id) return undefined
  return {
    id,
    label: str(raw.label, 80).trim() || '未命名来源',
    mode: raw.mode === 'local' ? 'local' : 'remote',
    firstSeenAt: str(raw.firstSeenAt, 40) || now(),
  }
}

function ensureOrigin(index) {
  if (!index.origin) {
    index.origin = {
      id: `origin-${randomUUID().slice(0, 8)}`,
      label: displayHost(),
      mode: MODE,
      firstSeenAt: now(),
    }
  }
  return index.origin
}

function normalizeIndex(raw) {
  const index = emptyIndex()
  if (raw === null || typeof raw !== 'object') return index
  index.origin = normalizeOrigin(raw.origin)
  if (Array.isArray(raw.folders)) {
    for (const folder of raw.folders) {
      if (folder === null || typeof folder !== 'object') continue
      const id = safeId(folder.id)
      const name = str(folder.name, 80).trim()
      if (!id || !name) continue
      index.folders.push({ id, name, parentId: safeId(folder.parentId) || '', createdAt: str(folder.createdAt, 40) || now() })
    }
  }
  if (Array.isArray(raw.notes)) {
    for (const meta of raw.notes) {
      if (meta === null || typeof meta !== 'object' || !safeId(meta.id)) continue
      index.notes.push({
        ...metaOfPlaceholder(meta),
      })
    }
  }
  return index
}

function metaOfPlaceholder(meta) {
  return {
    id: safeId(meta.id),
    title: str(meta.title, MAX_TITLE) || '未命名',
    titleEdited: meta.titleEdited === true,
    folderId: safeId(meta.folderId) || '',
    createdAt: str(meta.createdAt, 40) || now(),
    updatedAt: str(meta.updatedAt, 40) || now(),
    openedAt: str(meta.openedAt, 40) || str(meta.updatedAt, 40) || now(),
    paper: PAPER.has(meta.paper) ? meta.paper : 'blank',
    strokes: Math.max(0, num(meta.strokes)),
    texts: Math.max(0, num(meta.texts)),
    images: Math.max(0, num(meta.images)),
    messages: Math.max(0, num(meta.messages)),
    recordings: Math.max(0, num(meta.recordings)),
    excerpt: str(meta.excerpt, 280),
  }
}

function normalizeMessageContext(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const kind = ['canvas', 'selection', 'recording'].includes(raw.kind) ? raw.kind : ''
  const label = str(raw.label, 120).trim()
  if (!kind || !label) return undefined
  const context = { kind, label }
  if (kind === 'selection') context.count = Math.max(0, num(raw.count))
  return context
}

function normalizeMessage(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const role = raw.role === 'assistant' ? 'assistant' : raw.role === 'user' ? 'user' : ''
  const text = str(raw.text, 100000)
  if (!role || !text.trim()) return undefined
  const message = {
    id: safeId(raw.id) || randomUUID(),
    role,
    text,
    at: str(raw.at, 40) || now(),
    kind: ['whole', 'selection', 'text', 'proactive', 'local', 'composer'].includes(raw.kind) ? raw.kind : 'text',
  }
  if (Array.isArray(raw.contexts)) {
    const contexts = raw.contexts.map(normalizeMessageContext).filter(Boolean).slice(0, 10)
    if (contexts.length) message.contexts = contexts
  }
  if (raw.meta && typeof raw.meta === 'object') {
    const usage = raw.meta.usage && typeof raw.meta.usage === 'object' ? {
      input: Math.max(0, num(raw.meta.usage.input)),
      output: Math.max(0, num(raw.meta.usage.output)),
      cacheRead: Math.max(0, num(raw.meta.usage.cacheRead)),
    } : undefined
    message.meta = {
      elapsedMs: Math.max(0, num(raw.meta.elapsedMs)),
      steps: Math.max(0, num(raw.meta.steps)),
      tools: Math.max(0, num(raw.meta.tools)),
      preset: str(raw.meta.preset, 40),
      presetFallback: raw.meta.presetFallback === true,
      usage,
    }
  }
  return message
}

function normalizePoint(raw) {
  if (Array.isArray(raw)) return { x: num(raw[0]), y: num(raw[1]), p: Math.min(1, Math.max(0.05, num(raw[2], 0.5))) }
  if (raw === null || typeof raw !== 'object') return undefined
  return { x: num(raw.x), y: num(raw.y), p: Math.min(1, Math.max(0.05, num(raw.p, 0.5))) }
}

function normalizeStroke(raw) {
  if (raw === null || typeof raw !== 'object' || !Array.isArray(raw.points)) return undefined
  const points = raw.points.map(normalizePoint).filter(Boolean)
  if (points.length === 0) return undefined
  return {
    id: safeId(raw.id) || randomUUID(),
    tool: ['pen', 'ballpoint', 'highlighter', 'eraser'].includes(raw.tool) ? raw.tool : 'pen',
    color: /^#[0-9a-fA-F]{3,8}$/.test(raw.color) ? raw.color : '#2b2b2b',
    width: Math.min(64, Math.max(0.5, num(raw.width, 2))),
    points,
  }
}

function normalizeTextItem(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const text = str(raw.text, 10000)
  if (!text) return undefined
  return {
    id: safeId(raw.id) || randomUUID(),
    x: num(raw.x), y: num(raw.y),
    text,
    size: Math.min(96, Math.max(10, num(raw.size, 22))),
    color: /^#[0-9a-fA-F]{3,8}$/.test(raw.color) ? raw.color : '#2b2b2b',
    width: Math.max(80, num(raw.width, 320)),
  }
}

function normalizeImageItem(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const src = str(raw.src, 20 * 1024 * 1024)
  if (!/^data:image\/(png|jpeg|webp|gif);base64,/.test(src)) return undefined
  return {
    id: safeId(raw.id) || randomUUID(),
    x: num(raw.x), y: num(raw.y),
    w: Math.max(8, num(raw.w, 240)), h: Math.max(8, num(raw.h, 180)),
    src,
  }
}

function normalizeAudio(raw) {
  if (raw === null || typeof raw !== 'object') return undefined
  const src = str(raw.src, 20 * 1024 * 1024)
  const match = /^data:audio\/([a-z0-9.+-]+)(?:;[^,]*)?;base64,/i.exec(src)
  if (!match) return undefined
  return {
    id: safeId(raw.id) || randomUUID(),
    mime: `audio/${match[1].toLowerCase()}`,
    src,
    duration: Math.min(3600, Math.max(0, num(raw.duration))),
    createdAt: str(raw.createdAt, 40) || now(),
    transcript: str(raw.transcript, 2000),
    title: str(raw.title, 80).trim(),
  }
}

export function normalizeNote(raw) {
  if (raw === null || typeof raw !== 'object') throw new Error('note must be an object')
  const id = safeId(raw.id)
  if (!id) throw new Error('note id is required')
  const createdAt = str(raw.createdAt, 40) || now()
  const updatedAt = now()
  const canvas = raw.canvas !== null && typeof raw.canvas === 'object' ? raw.canvas : {}
  const ai = raw.ai !== null && typeof raw.ai === 'object' ? raw.ai : {}
  const ocr = raw.ocr !== null && typeof raw.ocr === 'object' ? raw.ocr : {}
  const note = {
    version: 1,
    id,
    title: (str(raw.title, MAX_TITLE).trim() || '未命名思考'),
    titleEdited: raw.titleEdited === true,
    folderId: safeId(raw.folderId) || '',
    createdAt,
    updatedAt,
    openedAt: str(raw.openedAt, 40) || updatedAt,
    paper: PAPER.has(raw.paper) ? raw.paper : 'blank',
    canvas: {
      strokes: (Array.isArray(canvas.strokes) ? canvas.strokes : []).map(normalizeStroke).filter(Boolean).slice(0, 30000),
      texts: (Array.isArray(canvas.texts) ? canvas.texts : []).map(normalizeTextItem).filter(Boolean).slice(0, 2000),
      images: (Array.isArray(canvas.images) ? canvas.images : []).map(normalizeImageItem).filter(Boolean).slice(0, 300),
      view: {
        x: num(canvas.view?.x), y: num(canvas.view?.y),
        scale: Math.min(8, Math.max(0.05, num(canvas.view?.scale, 1))),
      },
    },
    ai: {
      sessionId: str(ai.sessionId, 200),
      agentPreset: str(ai.agentPreset, 40),
      presetRequested: str(ai.presetRequested, 40),
      presetFallback: ai.presetFallback === true,
      presetReason: str(ai.presetReason, 500),
      turnCount: Math.max(0, num(ai.turnCount)),
      messages: (Array.isArray(ai.messages) ? ai.messages : []).map(normalizeMessage).filter(Boolean).slice(-400),
    },
    audio: (Array.isArray(raw.audio) ? raw.audio : []).map(normalizeAudio).filter(Boolean).slice(-60),
    ocr: { text: str(ocr.text, 200000), updatedAt: str(ocr.updatedAt, 40) || null },
  }
  return note
}

async function ensureDirs() {
  await fsp.mkdir(NOTES_DIR, { recursive: true })
}

let dataHomeProbed = false
async function probeDataHome() {
  if (dataHomeProbed) return dataHomeState
  dataHomeProbed = true
  console.log(`[handwriting-notebook] DSH_HOME=${DSH_HOME} (source=${DSH_HOME_SOURCE})`)
  console.log(`[handwriting-notebook] data=${DATA_HOME}`)
  try {
    await fsp.mkdir(DATA_HOME, { recursive: true })
    const probe = path.join(DATA_HOME, `.write-probe-${process.pid}`)
    await fsp.writeFile(probe, String(Date.now()))
    await fsp.rm(probe, { force: true })
    dataHomeState.checked = true
    dataHomeState.writable = true
    console.log(`[handwriting-notebook] data-home writable=${DATA_HOME}`)
  } catch (error) {
    dataHomeState.checked = true
    dataHomeState.writable = false
    dataHomeState.error = error instanceof Error ? error.message : String(error)
    console.error(`[handwriting-notebook] data-home NOT writable=${DATA_HOME}: ${dataHomeState.error}`)
  }
  return dataHomeState
}

async function writeAtomic(file, value) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fsp.writeFile(temp, JSON.stringify(value), 'utf8')
  await fsp.rename(temp, file)
}

let cache
function cacheFresh(stat) {
  return cache !== undefined && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size
}

async function readIndex() {
  try {
    const stat = await fsp.stat(INDEX_FILE)
    if (cacheFresh(stat)) return cache.index
    const raw = JSON.parse((await fsp.readFile(INDEX_FILE, 'utf8')).replace(/^\uFEFF/, ''))
    const index = normalizeIndex(raw)
    cache = { mtimeMs: stat.mtimeMs, size: stat.size, index }
    return index
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
    return rebuildIndex()
  }
}

async function rebuildIndex() {
  await ensureDirs()
  let names = []
  try { names = await fsp.readdir(NOTES_DIR) } catch {}
  const index = emptyIndex()
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const note = normalizeNote(JSON.parse(await fsp.readFile(path.join(NOTES_DIR, name), 'utf8')))
      index.notes.push(metaOf(note))
    } catch {}
  }
  try {
    const existing = JSON.parse(await fsp.readFile(INDEX_FILE, 'utf8'))
    if (Array.isArray(existing.folders)) index.folders = normalizeIndex(existing).folders
  } catch {}
  await writeAtomic(INDEX_FILE, index)
  cache = undefined
  return index
}

async function writeIndex(index) {
  await ensureDirs()
  await writeAtomic(INDEX_FILE, index)
  cache = undefined
}

let chain = Promise.resolve()
function locked(operation) {
  const next = chain.then(operation, operation)
  chain = next.catch(() => {})
  return next
}

async function readNote(id) {
  const clean = safeId(id)
  if (!clean) throw new Error('Unknown note')
  try {
    return normalizeNote(JSON.parse(await fsp.readFile(notePath(clean), 'utf8')))
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('Note not found')
    throw error
  }
}

function noteText(note) {
  return note.canvas.texts.map((item) => item.text).join('\n')
}

function transcript(note) {
  return note.ai.messages.map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.text}`).join('\n\n')
}

function indexEntry(meta) {
  return meta
}

async function saveNote(raw) {
  const note = normalizeNote(raw)
  if (raw.audio === undefined) {
    const previous = await readNote(note.id).catch(() => null)
    if (previous) note.audio = previous.audio
  }
  const body = JSON.stringify(note)
  if (Buffer.byteLength(body) > MAX_NOTE_BYTES) throw new Error('Note is too large')
  return locked(async () => {
    await ensureDirs()
    await writeAtomic(notePath(note.id), note)
    const index = await readIndex()
    const meta = metaOf(note)
    const at = index.notes.findIndex((item) => item.id === note.id)
    if (at >= 0) index.notes[at] = meta
    else index.notes.push(meta)
    await writeIndex(index)
    return { note, meta }
  })
}

async function mutate(body) {
  const op = str(body.op, 40)
  return locked(async () => {
    await ensureDirs()
    const index = await readIndex()
    const folder = (id) => index.folders.find((item) => item.id === id)
    if (op === 'create_folder') {
      const name = str(body.name, 80).trim()
      if (!name) throw new Error('Folder name is required')
      const parentId = safeId(body.parentId)
      const created = { id: `f-${randomUUID().slice(0, 8)}`, name, parentId, createdAt: now() }
      index.folders.push(created)
      await writeIndex(index)
      return { folder: created }
    }
    if (op === 'rename_folder') {
      const target = folder(safeId(body.id))
      if (!target) throw new Error('Folder not found')
      const name = str(body.name, 80).trim()
      if (!name) throw new Error('Folder name is required')
      target.name = name
      await writeIndex(index)
      return { folder: target }
    }
    if (op === 'delete_folder') {
      const id = safeId(body.id)
      const target = folder(id)
      if (!target) throw new Error('Folder not found')
      const parentId = target.parentId || ''
      for (const item of index.folders) if (item.parentId === id) item.parentId = parentId
      index.folders = index.folders.filter((item) => item.id !== id)
      for (const meta of index.notes) if (meta.folderId === id) meta.folderId = parentId
      // Persist the moved notes so a stale index rebuild keeps the move.
      for (const meta of index.notes.filter((item) => item.folderId === parentId)) {
        try {
          const note = await readNote(meta.id)
          if (note.folderId === id) { note.folderId = parentId; note.updatedAt = now(); await writeAtomic(notePath(note.id), note) }
        } catch {}
      }
      await writeIndex(index)
      return { folder: target }
    }
    if (op === 'move_note') {
      const id = safeId(body.id)
      const folderId = safeId(body.folderId)
      if (folderId && !folder(folderId)) throw new Error('Folder not found')
      const note = await readNote(id)
      note.folderId = folderId
      note.updatedAt = now()
      await writeAtomic(notePath(id), note)
      const meta = index.notes.find((item) => item.id === id)
      if (meta) { meta.folderId = folderId; meta.updatedAt = note.updatedAt }
      await writeIndex(index)
      return { meta }
    }
    if (op === 'rename_note') {
      const id = safeId(body.id)
      const note = await readNote(id)
      const title = str(body.title, MAX_TITLE).trim()
      if (!title) throw new Error('Title is required')
      note.title = title
      note.titleEdited = true
      note.updatedAt = now()
      await writeAtomic(notePath(id), note)
      const meta = index.notes.find((item) => item.id === id)
      if (meta) { meta.title = title; meta.titleEdited = true; meta.updatedAt = note.updatedAt }
      await writeIndex(index)
      return { meta }
    }
    if (op === 'delete_note') {
      const id = safeId(body.id)
      await fsp.rm(notePath(id), { force: true })
      index.notes = index.notes.filter((item) => item.id !== id)
      await writeIndex(index)
      return { id }
    }
    if (op === 'touch_note') {
      const id = safeId(body.id)
      const note = await readNote(id)
      note.openedAt = now()
      await writeAtomic(notePath(id), note)
      const meta = index.notes.find((item) => item.id === id)
      if (meta) { meta.openedAt = note.openedAt; meta.updatedAt = note.updatedAt }
      await writeIndex(index)
      return { meta }
    }
    throw new Error(`Unknown operation: ${op}`)
  })
}

function localDay(ts) {
  const date = new Date(ts)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

async function buildActivity(rawDays) {
  const index = await readIndex()
  const days = Math.min(365, Math.max(7, Math.round(num(rawDays, 140))))
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1))
  const startKey = localDay(start.getTime())
  const daily = new Map()
  const add = (day, field) => {
    if (!day) return
    const item = daily.get(day) || { date: day, created: 0, edited: 0 }
    item[field] += 1
    daily.set(day, item)
  }
  for (const meta of index.notes) {
    const createdDay = localDay(meta.createdAt)
    if (createdDay >= startKey) add(createdDay, 'created')
    const editedDay = meta.updatedAt && String(meta.updatedAt) > String(meta.createdAt) ? localDay(meta.updatedAt) : ''
    if (editedDay >= startKey) add(editedDay, 'edited')
  }
  const rows = [...daily.values()]
  return {
    ok: true,
    days,
    daily: rows,
    total: { created: rows.reduce((sum, item) => sum + item.created, 0), edited: rows.reduce((sum, item) => sum + item.edited, 0) },
    updatedAt: now(),
  }
}

async function buildIndexPayload(query) {
  const index = await readIndex()
  ensureOrigin(index)
  await writeIndex(index)
  const home = await probeDataHome()
  const q = str(query, 200).trim().toLowerCase()
  let notes = [...index.notes].sort((a, b) => String(b.openedAt || b.updatedAt).localeCompare(String(a.openedAt || a.updatedAt)))
  if (q) {
    notes = notes.filter((meta) => `${meta.title} ${meta.excerpt}`.toLowerCase().includes(q))
    if (notes.length === 0) {
      for (const meta of index.notes) {
        try {
          const note = await readNote(meta.id)
          const haystack = `${note.title}\n${noteText(note)}\n${note.ocr.text}\n${transcript(note)}`.toLowerCase()
          if (haystack.includes(q)) notes.push(meta)
        } catch {}
      }
    }
  }
  return {
    ok: true,
    mode: MODE,
    hostLabel: displayHost(),
    dataHome: { path: DATA_HOME, writable: home.writable === true, error: home.error || '' },
    version: PLUGIN_VERSION,
    origin: index.origin,
    index: { version: 1, folders: index.folders, notes, origin: index.origin },
    recent: notes.slice(0, 12).map((meta) => meta.id),
  }
}

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  })
}

function asrUnavailable(message) {
  const error = new Error(message)
  error.code = 'ASR_UNAVAILABLE'
  return error
}

async function backupLibrary(index) {
  await fsp.mkdir(BACKUP_DIR, { recursive: true })
  const notes = []
  for (const meta of index.notes) {
    try { notes.push(await readNote(meta.id)) } catch {}
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const file = path.join(BACKUP_DIR, `${stamp}.json`)
  await writeAtomic(file, {
    format: 'dsh-handwriting-notebook-backup',
    version: 1,
    at: now(),
    origin: index.origin,
    index,
    notes,
  })
  const names = (await fsp.readdir(BACKUP_DIR)).filter((name) => name.endsWith('.json')).sort()
  for (const old of names.slice(0, -5)) await fsp.rm(path.join(BACKUP_DIR, old), { force: true })
  return path.basename(file)
}

function dayStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

async function collectLibrary() {
  const index = await readIndex()
  ensureOrigin(index)
  const notes = []
  for (const meta of index.notes) {
    try { notes.push(await readNote(meta.id)) } catch {}
  }
  return { format: 'dsh-handwriting-notebook', version: 1, exportedAt: now(), origin: index.origin, folders: index.folders, notes }
}

async function writeBackup(options = {}) {
  const force = options.force === true
  await fsp.mkdir(BACKUP_DIR, { recursive: true })
  if (!force) {
    try {
      const stat = await fsp.stat(LATEST_BACKUP_FILE)
      if (Date.now() - stat.mtimeMs < BACKUP_REFRESH_MS) return { skipped: true, file: LATEST_BACKUP_FILE }
    } catch {}
  }
  const payload = await collectLibrary()
  await writeAtomic(LATEST_BACKUP_FILE, { ...payload, format: 'dsh-handwriting-notebook-latest', kind: 'latest', savedAt: now() })
  return { file: LATEST_BACKUP_FILE, notes: payload.notes.length, bytes: Buffer.byteLength(JSON.stringify(payload)) }
}

async function publicRoots() {
  const roots = [...PUBLIC_EXPORT_ROOTS]
  try {
    const base = '/storage/Users/currentUser/Download'
    for (const name of await fsp.readdir(base)) {
      if (/dsh|deepseek|harness/i.test(name)) {
        const candidate = path.join(base, name)
        if (!roots.includes(candidate)) roots.push(candidate)
      }
    }
  } catch {}
  return roots
}

async function mirrorToPublicDir(file) {
  if (MODE !== 'local') return { skipped: true, reason: 'remote', attempts: [] }
  const attempts = []
  for (const root of await publicRoots()) {
    const dir = path.join(root, PUBLIC_EXPORT_FOLDER)
    const target = path.join(dir, PUBLIC_EXPORT_NAME)
    try {
      await fsp.mkdir(dir, { recursive: true })
      await fsp.copyFile(file, target)
      attempts.push({ root, ok: true })
      return { path: target, attempts }
    } catch (error) {
      attempts.push({ root, ok: false, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return { error: attempts.length ? attempts[attempts.length - 1].error : '没有可写的公共目录', attempts }
}
let backupServer = null
let backupToken = ''
let backupPort = 0

async function ensureBackupToken() {
  if (backupToken) return backupToken
  try { backupToken = (await fsp.readFile(BACKUP_TOKEN_FILE, 'utf8')).trim() } catch {}
  if (!backupToken) {
    backupToken = randomUUID().replace(/-/g, '')
    try { await fsp.mkdir(BACKUP_DIR, { recursive: true }); await fsp.writeFile(BACKUP_TOKEN_FILE, backupToken, 'utf8') } catch {}
  }
  return backupToken
}

function lanAddresses() {
  const list = []
  try {
    for (const items of Object.values(os.networkInterfaces())) {
      for (const item of items || []) {
        if (item && item.family === 'IPv4' && !item.internal) list.push(item.address)
      }
    }
  } catch {}
  const preferred = list.filter((ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip))
  return preferred.length ? preferred : list
}

async function ensureBackupServer() {
  if (backupServer) return backupServer
  const token = await ensureBackupToken()
  for (let port = BACKUP_PORT_BASE; port < BACKUP_PORT_BASE + 10; port += 1) {
    const server = http.createServer(async (request, response) => {
      try {
        const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)
        if (url.pathname === '/download') {
          if (url.searchParams.get('t') !== token) { response.writeHead(403); response.end('forbidden'); return }
          try {
            const body = await fsp.readFile(LATEST_BACKUP_FILE)
            response.writeHead(200, {
              'content-type': 'application/json; charset=utf-8',
              'content-disposition': `attachment; filename="handwriting-notebook-${dayStamp()}.json"`,
              'content-length': body.length,
              'cache-control': 'no-store',
            })
            response.end(body)
          } catch { response.writeHead(404); response.end('no backup yet') }
          return
        }
        response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        response.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>思考本备份</title><body style="font-family:system-ui;padding:18px;line-height:1.7"><h3>思考本备份</h3><p><a style="font-size:18px" href="/download?t=${token}">下载最新备份（JSON）</a></p><p style="color:#666;word-break:break-all">沙箱路径：${LATEST_BACKUP_FILE}</p></body>`)
      } catch { try { response.writeHead(500); response.end('error') } catch {} }
    })
    const started = await new Promise((resolve) => {
      server.once('error', () => resolve(false))
      server.listen(port, '0.0.0.0', () => resolve(true))
    })
    if (started) {
      backupServer = server
      backupPort = port
      if (typeof server.unref === 'function') server.unref()
      console.log(`[handwriting-notebook] backup http://0.0.0.0:${port}/download?t=***`)
      return backupServer
    }
    try { server.close() } catch {}
  }
  return null
}

function backupLanUrl() {
  if (!backupPort || !backupToken) return ''
  const list = lanAddresses()
  if (!list.length) return ''
  return `http://${list[0]}:${backupPort}/download?t=${backupToken}`
}
function failure(error, status = 400) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
  return jsonResponse({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
    ...(code ? { code } : {}),
  }, status)
}

function envText(name) {
  const value = process.env[name]
  return typeof value === 'string' ? value.trim() : ''
}

async function readAiConfig() {
  const file = await readAiFile()
  const apiKey = envText('HW_GLM_API_KEY') || str(file.apiKey, 500).trim()
  const model = envText('HW_AI_MODEL') || str(file.model, 100).trim() || AI_DEFAULT_MODEL
  const organizeModel = envText('HW_AI_ORGANIZE_MODEL') || str(file.organizeModel, 100).trim() || AI_DEFAULT_ORGANIZE_MODEL
  const baseUrl = (envText('HW_AI_BASE_URL') || str(file.baseUrl, 500).trim() || AI_DEFAULT_BASE_URL).replace(/\/+$/, '')
  const provider = str(file.provider, 40).trim() || 'glm'
  return { configured: apiKey !== '', apiKey, model, organizeModel, baseUrl, provider }
}

async function readAiFile() {
  try {
    const loaded = JSON.parse(await fsp.readFile(AI_CONFIG_FILE, 'utf8'))
    if (loaded && typeof loaded === 'object' && loaded.ai && typeof loaded.ai === 'object') return loaded.ai
  } catch {}
  return {}
}

function keyHint(apiKey) {
  const key = String(apiKey || '')
  return key.length >= 8 ? `…${key.slice(-4)}` : ''
}

function aiPublic(config) {
  return {
    configured: config.configured,
    model: config.model,
    organizeModel: config.organizeModel,
    baseUrl: config.baseUrl,
    keyHint: keyHint(config.apiKey),
  }
}

// 端侧（DSHM）没有文件系统入口，Key 只能从插件里的设置面板写进来；空字段一律视为「不改」
async function saveAiConfig(input) {
  const patch = input && typeof input === 'object' ? input : {}
  const current = { ...(await readAiFile()) }
  const apiKey = str(patch.apiKey, 500).trim()
  const model = str(patch.model, 100).trim()
  const organizeModel = str(patch.organizeModel, 100).trim()
  const baseUrl = str(patch.baseUrl, 500).trim()
  if (patch.clearApiKey === true) delete current.apiKey
  if (apiKey) current.apiKey = apiKey
  if (model) current.model = model
  if (organizeModel) current.organizeModel = organizeModel
  if (baseUrl) current.baseUrl = baseUrl
  current.provider = str(current.provider, 40).trim() || 'glm'
  await fsp.mkdir(path.dirname(AI_CONFIG_FILE), { recursive: true })
  await writeAtomic(AI_CONFIG_FILE, { ai: current })
  const saved = await readAiConfig()
  console.log(`[handwriting-notebook] ai config saved: configured=${saved.configured} model=${saved.model} organize=${saved.organizeModel}`)
  return { ok: true, ...aiPublic(saved) }
}

function aiFailure(code, error, started, model, usage = {}) {
  const inTokens = Math.max(0, Math.round(num(usage.prompt_tokens, 0)))
  const outTokens = Math.max(0, Math.round(num(usage.completion_tokens, 0)))
  console.log(`[handwriting-notebook] ai glm model=${model} status=${code} elapsed=${Date.now() - started} in=${inTokens} out=${outTokens}`)
  return { ok: false, code, error }
}

async function callGlm(config, text, options) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeout)
  try {
    const payload = {
      model: config.organizeModel,
      messages: [{ role: 'system', content: ORGANIZE_SYSTEM }, { role: 'user', content: text }],
      temperature: 0.3,
      max_tokens: options.maxTokens,
      stream: false,
    }
    if (options.disableThinking) payload.thinking = { type: 'disabled' }
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(payload),
      signal: controller.signal,
    })
    let body = null
    try { body = await response.json() } catch {}
    return { response, body }
  } finally {
    clearTimeout(timer)
  }
}

function glmErrorCode(body) {
  const code = body && body.error && body.error.code
  return code === undefined || code === null ? '' : String(code)
}

// 免费档高峰期会 429，退避后自动再试一次，省得用户手动点第二遍
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function callGlmWithRetry(config, text, options, attempts = 2) {
  let result = null
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    result = await callGlm(config, text, options)
    if (result.response.status !== 429) return result
    if (attempt + 1 < attempts) {
      console.log(`[handwriting-notebook] ai glm 429, retry in ${AI_ORGANIZE_RETRY_DELAY}ms`)
      await sleep(AI_ORGANIZE_RETRY_DELAY)
    }
  }
  return result
}

function normalizeOrganized(content) {
  const lines = String(content || '')
    .replace(/```[a-zA-Z0-9]*/g, '')
    .split(/\r?\n/)
    .map((line) => line
      .replace(/^\s*#{1,6}\s*/, '')
      .replace(/^\s*(?:[-*+•·]|\d+[.)、])\s*/, '')
      .replace(/[*`_~]/g, '')
      .trim())
    .filter(Boolean)
  if (lines.length >= 2) return lines
  // 小模型常把结果写成一整段，按句切开补回多行
  const sentences = lines.join('').split(/(?<=[。！？!?；;])/).map((s) => s.trim()).filter(Boolean)
  return sentences.length >= 2 ? sentences : lines
}

async function organizeWithGlm(text) {
  const started = Date.now()
  const config = await readAiConfig()
  if (!config.configured) return aiFailure('NO_KEY', '未配置 GLM API Key', started, config.organizeModel)
  let result
  try {
    result = await callGlmWithRetry(config, text, { disableThinking: true, maxTokens: AI_ORGANIZE_MAX_TOKENS, timeout: AI_ORGANIZE_TIMEOUT })
    // glm-5.x 这类「始终思考」模型会拒绝 thinking.disabled（错误码 1210），退回默认思考并放大预算
    if (!result.response.ok && glmErrorCode(result.body) === '1210') {
      result = await callGlmWithRetry(config, text, { disableThinking: false, maxTokens: AI_ORGANIZE_MAX_TOKENS_THINKING, timeout: AI_ORGANIZE_TIMEOUT * 2 })
    }
  } catch (error) {
    const timedOut = error && error.name === 'AbortError'
    return aiFailure('NETWORK', timedOut ? 'GLM 请求超时' : 'GLM 网络请求失败', started, config.organizeModel)
  }
  const response = result.response
  const body = result.body
  const usage = body && body.usage ? body.usage : {}
  const choice = body && body.choices && body.choices[0] ? body.choices[0] : null
  const finish = String(choice && choice.finish_reason ? choice.finish_reason : '')
  const reasoningTokens = Math.round(num(usage.completion_tokens_details && usage.completion_tokens_details.reasoning_tokens, 0))
  if (!response.ok) {
    const code = response.status === 401 || response.status === 403 ? 'BAD_KEY' : response.status === 429 ? 'RATE_LIMIT' : `HTTP_${response.status}`
    const raw = body && body.error && (typeof body.error === 'string' ? body.error : body.error.message)
    return aiFailure(code, typeof raw === 'string' && raw ? raw : `GLM 请求失败（HTTP ${response.status}）`, started, config.organizeModel, usage)
  }
  const content = String(choice && choice.message && choice.message.content ? choice.message.content : '').trim()
  if (!content) {
    if (finish === 'length') {
      return aiFailure('TRUNCATED', `模型思考占满 max_tokens（reasoning=${reasoningTokens}），没有输出正文；把 organizeModel 换成不强制思考的模型`, started, config.organizeModel, usage)
    }
    return aiFailure('EMPTY', 'GLM 返回空内容', started, config.organizeModel, usage)
  }
  const model = String(body && body.model ? body.model : config.organizeModel)
  const lines = normalizeOrganized(content).slice(0, 7)
  if (lines.length < 2) {
    return aiFailure('FORMAT', '模型没有按「标题 + 短句」的格式输出', started, config.organizeModel, usage)
  }
  const inTokens = Math.max(0, Math.round(num(usage.prompt_tokens, 0)))
  const outTokens = Math.max(0, Math.round(num(usage.completion_tokens, 0)))
  console.log(`[handwriting-notebook] ai glm model=${model} status=ok finish=${finish} elapsed=${Date.now() - started} in=${inTokens} out=${outTokens} reasoning=${reasoningTokens}`)
  return { ok: true, text: lines.join('\n'), model, elapsedMs: Date.now() - started, usage }
}

function wavInfo(bytes) {
  if (bytes.length < 44 || bytes[0] !== 0x52 || bytes[1] !== 0x49 || bytes[2] !== 0x46 || bytes[3] !== 0x46) {
    throw new Error('音频不是 WAV')
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const sampleRate = view.getUint32(24, true)
  const channels = view.getUint16(22, true)
  const bits = view.getUint16(34, true)
  if (sampleRate !== 16000 || channels !== 1 || bits !== 16) {
    throw new Error(`需要 16kHz 单声道 16bit WAV，收到 ${sampleRate}Hz/${channels}ch/${bits}bit`)
  }
  return { durationMs: Math.max(0, Math.round((bytes.length - 44) / 32)) }
}

async function transcribeHms(wav, durationMs) {
  const id = `hw-${Date.now()}-${randomUUID().slice(0, 8)}`
  const req = path.join(HMS_QUEUE, `${id}.req`)
  const tmp = path.join(HMS_QUEUE, `${id}.tmp`)
  await fsp.mkdir(HMS_QUEUE, { recursive: true })
  await fsp.writeFile(tmp, JSON.stringify({ audio: Buffer.from(wav).toString('base64'), language: 'zh-CN' }))
  await fsp.rename(tmp, req)
  const budget = Math.max(30000, durationMs + 30000)
  const deadline = Date.now() + budget
  const dispatchDeadline = Date.now() + 8000
  let consumed = false
  try {
    for (;;) {
      const done = await fsp.readFile(path.join(HMS_QUEUE, `${id}.done`), 'utf8').catch(() => '')
      if (done) {
        const text = JSON.parse(done).text
        if (typeof text === 'string') return text
      }
      const failed = await fsp.readFile(path.join(HMS_QUEUE, `${id}.fail`), 'utf8').catch(() => '')
      if (failed) {
        const error = JSON.parse(failed).error
        throw new Error(typeof error === 'string' && error ? error : 'DSHM 原生识别失败')
      }
      if (!consumed) {
        consumed = await fsp.access(path.join(HMS_QUEUE, `${id}.wip`)).then(() => true).catch(() => false)
      }
      if (!consumed && Date.now() > dispatchDeadline) {
        throw asrUnavailable('DSHM 语音桥 8 秒内未取走请求，请确认系统语音服务已启用')
      }
      if (Date.now() > deadline) throw new Error('DSHM 原生识别超时')
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  } finally {
    await Promise.all(['.req', '.tmp', '.wip', '.done', '.fail'].map((suffix) => fsp.rm(path.join(HMS_QUEUE, `${id}${suffix}`), { force: true })))
  }
}

async function transcribeFishEars(wav) {
  const timeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(3000)
    : undefined
  let response
  try {
    response = await fetch('http://127.0.0.1:8771/asr', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: wav,
      signal: timeout,
    })
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw new Error('本机 ASR 3 秒未响应')
    throw new Error('本机 ASR 3 秒未响应')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok || !data || data.ok === false) {
    throw new Error(data?.error || `本机 ASR 返回 HTTP ${response.status}`)
  }
  return typeof data.text === 'string' ? data.text : ''
}

function looksWav(bytes) {
  return bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x41
}

// 客户端可能发来 MediaRecorder 的 WebM/MP4，用 ffmpeg 转 16k 单声道 WAV；找不到 ffmpeg 就明确报不可转码
async function transcodeToWav(audio) {
  const scratch = path.join(DATA_HOME, 'tmp')
  await fsp.mkdir(scratch, { recursive: true })
  const id = `asr-${Date.now()}-${randomUUID().slice(0, 8)}`
  const input = path.join(scratch, `${id}.src`)
  const output = path.join(scratch, `${id}.wav`)
  await fsp.writeFile(input, audio)
  try {
    const { execFile } = await import('node:child_process')
    // fish-ears 装过 ffmpeg 就复用它；其他情况走 PATH
    const fishFfmpeg = path.join(DSH_HOME, 'profiles', process.env.DSH_PROFILE || 'desktop', 'node_modules', 'dsh-fish-ears', '.bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
    const binary = process.env.HW_FFMPEG || (existsSync(fishFfmpeg) ? fishFfmpeg : 'ffmpeg')
    await new Promise((resolve, reject) => {
      execFile(binary, ['-y', '-loglevel', 'error', '-i', input, '-ac', '1', '-ar', '16000', '-acodec', 'pcm_s16le', output], { timeout: 120000 }, (error, _stdout, stderr) => {
        if (error) reject(new Error(`${error.code === 'ENOENT' ? '本机没有 ffmpeg，无法转码录音' : String(stderr || error.message).trim().slice(0, 200)}`))
        else resolve()
      })
    })
    return await fsp.readFile(output)
  } finally {
    await Promise.all([fsp.rm(input, { force: true }), fsp.rm(output, { force: true })])
  }
}

async function transcribeWav(audio) {
  let wav = audio
  if (!looksWav(audio)) {
    try {
      wav = await transcodeToWav(audio)
    } catch (error) {
      throw Object.assign(new Error(error.message), { code: 'ASR_TRANSCODE_UNAVAILABLE' })
    }
  }
  const { durationMs } = wavInfo(wav)
  const backend = resolveAsrBackend()
  if (backend === 'hms') return transcribeHms(wav, durationMs)
  if (backend === 'fish-ears') return transcribeFishEars(wav)
  if (DSHM_ENV === 'ohos' || asrHomeLooksOhos()) throw asrUnavailable('当前 DSHM 语音桥未安装，无法转写录音')
  throw asrUnavailable('当前 ASR 已禁用（HW_ASR_BACKEND=none）')
}

function registerRoutes(ctx) {
  ctx.inject(['connection'], (scope) => {
    scope.effect(() => scope.connection.fetch.register({
      path: API_INDEX,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const query = new URL(request.url).searchParams.get('q') || ''
          return jsonResponse(await buildIndexPayload(query))
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: index')

    scope.effect(() => scope.connection.fetch.register({
      path: API_ACTIVITY,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const days = new URL(request.url).searchParams.get('days') || '140'
          return jsonResponse(await buildActivity(days))
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: activity')

    scope.effect(() => scope.connection.fetch.register({
      path: API_NOTE,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const note = await readNote(new URL(request.url).searchParams.get('id'))
          return jsonResponse({ ok: true, note })
        } catch (error) { return failure(error, 404) }
      },
    }), 'handwriting-notebook: note')

    scope.effect(() => scope.connection.fetch.register({
      path: API_SAVE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await request.json()
          const saved = await saveNote(body?.note)
          return jsonResponse({ ok: true, meta: saved.meta })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: save')

    scope.effect(() => scope.connection.fetch.register({
      path: API_OP,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await request.json()
          return jsonResponse({ ok: true, ...(await mutate(body ?? {})) })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: op')

    scope.effect(() => scope.connection.fetch.register({
      path: API_ASR,
      methods: ['POST'],
      // buffered 默认请求体上限会拒收 Realtime 之外的 8MB 录音，这里放宽到 MAX_ASR_BYTES
      requestBody: { limit: MAX_ASR_BYTES },
      fetch: async (request) => {
        try {
          const declared = Number(request.headers.get('content-length') ?? 0)
          if (declared > MAX_ASR_BYTES) throw new Error('音频太大')
          const wav = new Uint8Array(await request.arrayBuffer())
          if (wav.length === 0) throw new Error('没有音频')
          if (wav.length > MAX_ASR_BYTES) throw new Error('音频太大')
          const text = await transcribeWav(wav)
          return jsonResponse({ ok: true, text })
        } catch (error) { return failure(error, 502) }
      },
    }), 'handwriting-notebook: asr')

    scope.effect(() => scope.connection.fetch.register({
      path: API_EXPORT,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          const index = await readIndex()
          ensureOrigin(index)
          const notes = []
          for (const meta of index.notes) {
            try { notes.push(await readNote(meta.id)) } catch {}
          }
          const payload = { format: 'dsh-handwriting-notebook', version: 1, exportedAt: now(), origin: index.origin, folders: index.folders, notes }
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'content-disposition': `attachment; filename="handwriting-notebook-${now().slice(0, 10)}.json"`,
              'cache-control': 'no-store',
            },
          })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: export')

    scope.effect(() => scope.connection.fetch.register({
      path: API_IMPORT,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await request.json()
          const payload = body?.payload
          if (!payload || !Array.isArray(payload.notes)) throw new Error('Invalid notebook export')
          const index = await readIndex()
          ensureOrigin(index)
          const incoming = normalizeOrigin(payload.origin)
          const ids = new Set(index.notes.map((meta) => meta.id))
          const overwriteCount = payload.notes.filter((raw) => ids.has(safeId(raw?.id))).length
          if ((!incoming || incoming.id !== index.origin.id) && body?.overwrite !== true) {
            return jsonResponse({
              ok: false,
              code: 'IMPORT_ORIGIN_CONFLICT',
              error: `来源不同，导入将覆盖 ${overwriteCount} 篇笔记；默认取消`,
              overwriteCount,
              origin: incoming || null,
            }, 409)
          }
          const backup = await backupLibrary(index)
          const folderIds = new Set(index.folders.map((folder) => folder.id))
          for (const folder of Array.isArray(payload.folders) ? payload.folders : []) {
            const id = safeId(folder?.id)
            const name = str(folder?.name, 80).trim()
            if (!id || !name || folderIds.has(id)) continue
            index.folders.push({ id, name, parentId: safeId(folder.parentId) || '', createdAt: str(folder.createdAt, 40) || now() })
            folderIds.add(id)
          }
          let imported = 0
          let overwritten = 0
          for (const raw of payload.notes) {
            try {
              const note = normalizeNote({ ...raw, id: safeId(raw?.id) || `n-${randomUUID().slice(0, 8)}` })
              await writeAtomic(notePath(note.id), note)
              const meta = metaOf(note)
              const at = index.notes.findIndex((item) => item.id === note.id)
              if (at >= 0) { index.notes[at] = meta; overwritten += 1 }
              else index.notes.push(meta)
              imported += 1
            } catch {}
          }
          await writeIndex(index)
          return jsonResponse({ ok: true, imported, overwritten, backup })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: import')
    scope.effect(() => scope.connection.fetch.register({
      path: API_BACKUP,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          const result = await writeBackup({ force: true })
          const mirror = await mirrorToPublicDir(result.file)
          for (const attempt of mirror.attempts || []) {
            console.log(`[handwriting-notebook] public ${attempt.ok ? 'ok' : 'fail'} ${attempt.root}${attempt.error ? ` (${attempt.error})` : ''}`)
          }
          return jsonResponse({ ok: true, notes: result.notes, bytes: result.bytes, file: result.file, publicPath: mirror.path || '', publicError: mirror.error || '', attempts: mirror.attempts || [], lanUrl: backupLanUrl() })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: backup')
    scope.effect(() => scope.connection.fetch.register({
      path: API_BACKUP_URL,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        try {
          await ensureBackupServer()
          return jsonResponse({ ok: true, lanUrl: backupLanUrl(), port: backupPort })
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: backup-url')

    scope.effect(() => scope.connection.fetch.register({
      path: API_AI_STATUS,
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        try { return jsonResponse(aiPublic(await readAiConfig())) } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: ai status')

    scope.effect(() => scope.connection.fetch.register({
      path: API_AI_CONFIG,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await request.json()
          return jsonResponse(await saveAiConfig(body))
        } catch (error) { return failure(error) }
      },
    }), 'handwriting-notebook: ai config')

    scope.effect(() => scope.connection.fetch.register({
      path: API_AI_ORGANIZE,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        try {
          const body = await request.json()
          const text = str(body && body.text, AI_ORGANIZE_TEXT_LIMIT).trim()
          if (!text) return jsonResponse({ ok: false, code: 'EMPTY', error: '没有可整理的转写' })
          return jsonResponse(await organizeWithGlm(text))
        } catch (error) {
          return jsonResponse({ ok: false, code: 'NETWORK', error: error instanceof Error ? error.message : String(error) })
        }
      },
    }), 'handwriting-notebook: ai organize')
  })
}

function registerTool(ctx) {
  const params = {
    type: 'object',
    additionalProperties: false,
    properties: {
      op: { type: 'string', enum: ['list', 'search', 'read'], description: 'list headings, search text, or read one note.' },
      query: { type: 'string', description: 'Search phrase for op=search.' },
      noteId: { type: 'string', description: 'Note id for op=read.' },
      limit: { type: 'number', description: 'Maximum notes to return (1-50).' },
    },
    required: ['op'],
  }
  ctx.tools.register({
    name: 'notebook_history',
    description: 'Read the user\'s handwriting notebook history after they ask you to recall past thinking. Notes contain typed canvas text, OCR text when available, and the AI transcript; original strokes stay in the app. Use list/search first, then read one note.',
    parameters: params,
    output: {
      schema: { type: 'object', additionalProperties: true, properties: { text: { type: 'string' }, data: { type: 'object', additionalProperties: true } } },
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    async execute(args) {
      const input = args !== null && typeof args === 'object' ? args : {}
      const op = str(input.op, 20)
      const limit = Math.min(50, Math.max(1, Math.round(num(input.limit, 20))))
      const index = await readIndex()
      if (op === 'list') {
        const folders = index.folders.map((folder) => `${folder.id}\t${folder.name}\tparent=${folder.parentId || '-'}`)
        const notes = [...index.notes].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, limit)
        const lines = [`笔记库：${index.notes.length} 篇，${index.folders.length} 个文件夹`, '文件夹：', ...(folders.length ? folders : ['(无)']), '笔记：']
        for (const meta of notes) lines.push(`${meta.id}\t${meta.title}\t更新 ${meta.updatedAt}\t${meta.strokes} 笔迹 / ${meta.messages} 条对话`)
        return { text: lines.join('\n'), data: { folders: index.folders, notes } }
      }
      if (op === 'search') {
        const q = str(input.query, 200).trim().toLowerCase()
        if (!q) throw new Error('query is required')
        const hits = []
        for (const meta of index.notes) {
          try {
            const note = await readNote(meta.id)
            const sources = [
              ['文字', noteText(note)],
              ['识别', note.ocr.text],
              ['对话', transcript(note)],
              ['标题', note.title],
            ]
            for (const [source, text] of sources) {
              const at = text.toLowerCase().indexOf(q)
              if (at >= 0) {
                hits.push({ id: note.id, title: note.title, source, snippet: text.slice(Math.max(0, at - 80), at + 180).replace(/\s+/g, ' ') })
                break
              }
            }
          } catch {}
          if (hits.length >= limit) break
        }
        return {
          text: hits.length ? hits.map((hit) => `${hit.id}\t${hit.title}\t[${hit.source}] ${hit.snippet}`).join('\n') : '没有匹配的笔记内容。',
          data: { query: q, hits },
        }
      }
      if (op === 'read') {
        const note = await readNote(input.noteId)
        const lines = [
          `标题：${note.title}`,
          `创建：${note.createdAt}　修改：${note.updatedAt}`,
          `画布：${note.canvas.strokes.length} 条笔迹，${note.canvas.texts.length} 个文字块，${note.canvas.images.length} 张图片`,
          '用户文字：', noteText(note) || '(无)',
          'OCR：', note.ocr.text || '(尚未识别)',
          '对话：', transcript(note) || '(无)',
        ]
        return { text: lines.join('\n'), data: { note: { ...note, canvas: { ...note.canvas, images: note.canvas.images.map((image) => ({ ...image, src: '' })) } } } }
      }
      throw new Error(`Unknown op: ${op}`)
    },
  })
}

// 思考本会话零工具：Host 层插件把工具注册在全局层，所有 agent 都会继承；
// 预设只控制预设作用域里的插件，管不到这些全局工具。这里在 notebook agent 的
// 作用域挂 deny 掩码，把创建时可见的全部全局工具挡掉，standard/minimal 不受影响。
// ponytail: 依赖 dsh-tools restrict 的 scope 链语义，随 DSH 升级可能需要复核
export const NOTEBOOK_PRESET = 'notebook'

function restrictNotebook(agentCtx) {
  if (!agentCtx || typeof agentCtx !== 'object') return
  try {
    if (agentCtx.get('agentPresets')?.composedPreset(agentCtx) !== NOTEBOOK_PRESET) return
  } catch {
    return
  }
  const tools = agentCtx.tools
  if (!tools || typeof tools.restrict !== 'function' || typeof tools.view !== 'function') return
  let names
  try {
    names = [...tools.view(agentCtx).restrictableNames]
  } catch {
    return
  }
  try {
    // allow: [] 连以后才注册的全局工具也一起挡掉；旧版若不接受空 allow，再退回显式 deny
    tools.restrict({ allow: [] })
    const visible = typeof tools.schemas === 'function' ? tools.schemas(agentCtx).length : -1
    console.log(`[handwriting-notebook] tool isolation: deny all ${names.length} global tool(s) in ${NOTEBOOK_PRESET} sessions; visible=${visible}`)
    return
  } catch {}
  try {
    tools.restrict({ deny: names })
    console.log(`[handwriting-notebook] tool isolation: deny ${names.length} global tool(s) in ${NOTEBOOK_PRESET} sessions`)
  } catch (error) {
    console.warn(`[handwriting-notebook] tool isolation failed: ${error && error.message}`)
  }
}

export function apply(ctx) {
  try {
    ctx.on('agent/created', ({ agent } = {}) => {
      try { restrictNotebook(agent && agent.ctx) } catch (error) {
        console.warn(`[handwriting-notebook] tool isolation listener failed: ${error && error.message}`)
      }
    })
  } catch (error) {
    console.warn(`[handwriting-notebook] tool isolation listener failed: ${error && error.message}`)
  }
  console.log(`[handwriting-notebook] mode = ${MODE} (${displayHost()})`)
  console.log(`[handwriting-notebook] asr backend = ${resolveAsrBackend()}`)
  void probeDataHome()
  void readAiConfig().then((config) => {
    console.log(`[handwriting-notebook] ai configured=${config.configured} model=${config.model} baseUrl=${config.baseUrl}`)
  })
  const runBackup = async () => {
    try {
      const result = await writeBackup()
      if (result && !result.skipped) {
        console.log(`[handwriting-notebook] backup ${result.file} (${result.notes} notes, ${result.bytes} bytes)`)
        const mirror = await mirrorToPublicDir(result.file)
        if (mirror.path) console.log(`[handwriting-notebook] public backup -> ${mirror.path}`)
        else for (const attempt of mirror.attempts || []) console.log(`[handwriting-notebook] public fail ${attempt.root} (${attempt.error})`)
      }
    } catch (error) {
      console.warn(`[handwriting-notebook] backup failed: ${error && error.message}`)
    }
  }
  void ensureBackupServer().then(() => {
    const url = backupLanUrl()
    if (url) console.log(`[handwriting-notebook] backup download ready: ${url}`)
    else console.warn('[handwriting-notebook] backup download server not started (no LAN ip or port busy)')
  }).catch((error) => console.warn(`[handwriting-notebook] backup server failed: ${error && error.message}`))
  void runBackup()
  const backupTimer = setInterval(() => { void runBackup() }, BACKUP_TICK_MS)
  if (typeof backupTimer.unref === 'function') backupTimer.unref()
  registerRoutes(ctx)
  registerTool(ctx)
}
