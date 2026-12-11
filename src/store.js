/**
 * 存储层：目录布局、原子写、项目级锁、状态文件。
 *
 * 三条不变式：
 *   1. **写入必须原子**：先写同目录临时文件再 rename。直接 writeFileSync 到目标
 *      位置，一旦进程在中间被杀，留下的是半截 markdown，而下一轮它会被完整注入。
 *   2. **同一项目的写入要串行**：两个会话同时改一条记忆时，后写的必须看到先写的。
 *      锁是 O_EXCL 文件锁，20 秒没释放视为陈旧。
 *   3. **失败必须降级而不是阻塞**：拿不到锁就无锁执行并记警告——助手场景里
 *      卡住 4 秒比丢一次写更糟。
 *
 * @module dsh-memo/store
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  openSync,
  closeSync,
  writeSync,
} from 'node:fs'
import { join, basename } from 'node:path'
import {
  GLOBAL_PROJECT,
  entryId,
  normalizeEntry,
  parseFile,
  serializeFile,
  stamp,
} from './schema.js'
import { sanitizeSegment } from './paths.js'

const PROJECTS = 'projects'
const ARCHIVE = 'archive'
const META = '.meta'
const LOCK_STALE_MS = 20_000
const LOCK_TIMEOUT_MS = 4_000

/** 同步 sleep，不引第三方依赖；Atomics.wait 在 Windows 上精度够用。 */
export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

export function storePaths(root) {
  return {
    root,
    projects: join(root, PROJECTS),
    archive: join(root, ARCHIVE),
    meta: join(root, META),
    state: join(root, META, 'state.json'),
  }
}

export function ensureStore(root) {
  const p = storePaths(root)
  mkdirSync(p.projects, { recursive: true })
  mkdirSync(p.archive, { recursive: true })
  mkdirSync(p.meta, { recursive: true })
  return p
}

export function projectDir(root, project) {
  return join(root, PROJECTS, sanitizeSegment(project, GLOBAL_PROJECT))
}

export function entryPath(root, project, name) {
  return join(projectDir(root, project), `${sanitizeSegment(name, 'entry')}.md`)
}

/**
 * rename 在 Windows 上会被杀软/索引器短暂占用（EPERM/EBUSY），
 * 重试几次比直接抛错现实。
 */
export function renameWithRetry(from, to, attempts = 6) {
  let lastError
  for (let i = 0; i < attempts; i++) {
    try {
      renameSync(from, to)
      return true
    } catch (error) {
      lastError = error
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) break
      sleepSync(25 * (i + 1))
    }
  }
  throw lastError
}

/** 原子写：临时文件 → rename。临时文件放在同目录，保证跨设备 rename 不失败。 */
export function atomicWriteText(file, text) {
  mkdirSync(join(file, '..'), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  writeFileSync(tmp, text, 'utf8')
  try {
    renameWithRetry(tmp, file)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 临时文件清理失败不掩盖真正的错误 */
    }
    throw error
  }
}

/**
 * 项目级互斥锁。返回 {ok: boolean, degraded: boolean}，调用方据此决定是否警告。
 */
export function withLock(root, key, fn, { timeoutMs = LOCK_TIMEOUT_MS, staleMs = LOCK_STALE_MS } = {}) {
  ensureStore(root)
  const lockFile = join(root, META, `lock-${sanitizeSegment(key, 'store')}.lock`)
  const deadline = Date.now() + timeoutMs
  let acquired = false

  while (Date.now() < deadline) {
    try {
      const fd = openSync(lockFile, 'wx')
      writeSync(fd, String(process.pid))
      closeSync(fd)
      acquired = true
      break
    } catch (error) {
      if (error.code !== 'EEXIST') break
      try {
        const age = Date.now() - statSync(lockFile).mtimeMs
        if (age > staleMs) unlinkSync(lockFile)
      } catch {
        /* 锁文件刚好被释放，下一轮重试即可 */
      }
      sleepSync(25)
    }
  }

  try {
    return fn({ acquired, degraded: !acquired })
  } finally {
    if (acquired) {
      try {
        unlinkSync(lockFile)
      } catch {
        /* 已释放 */
      }
    }
  }
}

/** 遍历所有项目目录，读出全部记忆文件。 */
export function listEntryFiles(root, { includeArchived = false } = {}) {
  const files = []
  const projectsRoot = join(root, PROJECTS)
  if (!existsSync(projectsRoot)) return files
  for (const project of readdirSync(projectsRoot, { withFileTypes: true })) {
    if (!project.isDirectory()) continue
    const dir = join(projectsRoot, project.name)
    for (const file of readdirSync(dir, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.md')) files.push(join(dir, file.name))
    }
  }
  if (includeArchived) {
    const archiveRoot = join(root, ARCHIVE)
    if (existsSync(archiveRoot)) {
      for (const project of readdirSync(archiveRoot, { withFileTypes: true })) {
        if (!project.isDirectory()) continue
        const dir = join(archiveRoot, project.name)
        for (const file of readdirSync(dir, { withFileTypes: true })) {
          if (file.isFile() && file.name.endsWith('.md')) files.push(join(dir, file.name))
        }
      }
    }
  }
  return files
}

/** 读一个记忆文件；损坏时返回 null 而不是抛错（一条坏条目不该拖垮整个库）。 */
export function readEntryFile(file) {
  try {
    const { meta, body, history } = parseFile(readFileSync(file, 'utf8'))
    if (!meta.name) return null
    return { ...normalizeEntry({ ...meta, body, history }), file }
  } catch {
    return null
  }
}

export function listEntries(root, { includeArchived = false } = {}) {
  const out = []
  for (const file of listEntryFiles(root, { includeArchived })) {
    const entry = readEntryFile(file)
    if (entry) out.push(entry)
  }
  return out
}

export function findEntry(root, project, name) {
  const file = entryPath(root, project, name)
  if (!existsSync(file)) return null
  return readEntryFile(file)
}

/**
 * 按名称找记忆：先当前项目、再全局、最后扫全部项目。
 *
 * 没有这个回退，"取一条全局记忆"就必须先知道它挂在哪个项目下——
 * 但模型只知道名字。这是实际用起来第一次就撞上的问题。
 */
export function findEntryAnywhere(root, name, { project } = {}) {
  if (project) {
    const hit = findEntry(root, project, name)
    if (hit) return hit
  }
  if (project !== GLOBAL_PROJECT) {
    const global = findEntry(root, GLOBAL_PROJECT, name)
    if (global) return global
  }
  for (const entry of listEntries(root)) {
    if (entry.name === name) return entry
  }
  return null
}

/**
 * 写入一条记忆（upsert）。
 *
 * 正文变化时才记修订：改标签、置顶这类操作不该污染修订历史。
 */
export function writeEntry(root, input) {
  const entry = normalizeEntry(input)
  ensureStore(root)
  const file = entryPath(root, entry.project, entry.name)
  const existing = existsSync(file) ? readEntryFile(file) : null

  const merged = { ...entry }
  if (existing) {
    merged.createdAt = existing.createdAt
    merged.history = [...existing.history]
    if (existing.body !== entry.body) {
      merged.history.push({ at: stamp(), reason: input.reason || '修正', body: existing.body })
      merged.revisionCount = existing.revisionCount + 1
    } else {
      merged.revisionCount = existing.revisionCount
    }
    // 标志位沿用旧值，除非显式给了新值
    if (input.pinned === undefined) merged.pinned = existing.pinned
    if (input.persistent === undefined) merged.persistent = existing.persistent
  }

  merged.updatedAt = Date.now()
  atomicWriteText(file, serializeFile(merged))
  return { ...merged, file }
}

/** 归档：保留条目内容，移动到 archive/ 下，附带时间戳避免覆盖。 */
export function archiveEntry(root, project, name, reason = 'manual') {
  const file = entryPath(root, project, name)
  if (!existsSync(file)) return null
  const entry = readEntryFile(file)
  if (!entry) return null
  entry.archivedAt = Date.now()
  entry.archivedReason = reason
  const target = join(root, ARCHIVE, sanitizeSegment(project, GLOBAL_PROJECT), `${sanitizeSegment(name)}.${Date.now()}.md`)
  mkdirSync(join(target, '..'), { recursive: true })
  atomicWriteText(target, serializeFile(entry))
  unlinkSync(file)
  return target
}

/** 永久删除。只在用户明确说"删掉"时用。 */
export function deleteEntry(root, project, name) {
  const file = entryPath(root, project, name)
  if (!existsSync(file)) return false
  unlinkSync(file)
  return true
}

export function loadState(root) {
  const file = join(root, META, 'state.json')
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    return { usage: {}, ...parsed, usage: parsed.usage || {} }
  } catch {
    return { usage: {} }
  }
}

export function saveState(root, state) {
  ensureStore(root)
  atomicWriteText(join(root, META, 'state.json'), JSON.stringify(state, null, 2))
}

/** 记录一次召回：次数与时间戳驱动"常用记忆自动升级"。 */
export function recordRecall(root, entry, kind = 'find') {
  const state = loadState(root)
  const key = entryId(entry)
  const prev = state.usage[key] || { recalls: 0 }
  state.usage[key] = {
    recalls: prev.recalls + 1,
    lastRecalledAt: Date.now(),
    kind,
  }
  saveState(root, state)
  return state.usage[key]
}

/** 文件名不再是权威名称——名称在 frontmatter 里，改名会移动文件。 */
export function entryFileName(entry) {
  return basename(entry.file || `${sanitizeSegment(entry.name)}.md`)
}
