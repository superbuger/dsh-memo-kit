/**
 * 迁移打包：把整个记忆库导出成单个 JSON，或从 JSON 恢复。
 *
 * 为什么是 JSON 而不是 zip：
 *   - 零依赖（Node 自带 JSON），不用引入压缩库；
 *   - 文件本身可读、可 diff、可手工修；
 *   - 一条记忆是纯文本，体积本来就小（几百条也就几百 KB）。
 *
 * 与 memory_save 的区别：恢复走的是**直接写文件**，不触发修订逻辑——
 * 迁移要的是「原样搬过去」，不是「在新机器上再改一次」。
 *
 * @module pack
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ensureStore, entryPath, listEntries, loadState, saveState, atomicWriteText } from './store.js'
import { sanitizeSegment } from './paths.js'
import { entryId, normalizeEntry, serializeFile } from './schema.js'

export const PACK_FORMAT = 'dsh-memo-kit-pack'
export const PACK_VERSION = 1

const ENTRY_FIELDS = [
  'project',
  'name',
  'description',
  'type',
  'tags',
  'createdAt',
  'updatedAt',
  'volatile',
  'pinned',
  'persistent',
  'revisionCount',
  'archivedAt',
  'archivedReason',
  'body',
  'history',
]

function pick(entry) {
  const out = {}
  for (const key of ENTRY_FIELDS) {
    if (entry[key] !== undefined) out[key] = entry[key]
  }
  return out
}

/** 把记忆库序列化成可 JSON 化的对象（不落盘）。 */
export function packToJson(root, { includeArchived = true, includeState = true, now = Date.now() } = {}) {
  const entries = listEntries(root, { includeArchived })
  return {
    format: PACK_FORMAT,
    formatVersion: PACK_VERSION,
    exportedAt: new Date(now).toISOString(),
    entries: entries.map(pick),
    ...(includeState ? { state: loadState(root) } : {}),
  }
}

/** 导出到文件。 */
export function packToFile(root, outPath, options = {}) {
  const pack = packToJson(root, options)
  const text = JSON.stringify(pack, null, 2)
  writeFileSync(outPath, text, 'utf8')
  return {
    path: outPath,
    entries: pack.entries.length,
    archived: pack.entries.filter((entry) => entry.archivedAt).length,
    bytes: Buffer.byteLength(text, 'utf8'),
  }
}

/** 读并校验一个 pack 文件。格式不对时抛错，而不是静默导入一半。 */
export function readPack(file) {
  let raw
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`不是合法的 JSON：${file}（${error.message}）`)
  }
  if (!raw || raw.format !== PACK_FORMAT) {
    throw new Error(`不是 dsh-memo-kit 的打包文件（format=${raw?.format ?? '缺失'}）`)
  }
  if (Number(raw.formatVersion) > PACK_VERSION) {
    throw new Error(`打包文件版本 ${raw.formatVersion} 高于当前支持的 ${PACK_VERSION}`)
  }
  if (!Array.isArray(raw.entries)) {
    throw new Error('打包文件缺少 entries 数组')
  }
  return raw
}

/** usage 合并：召回次数取大、最后召回时间取晚——两边都别丢。 */
function mergeState(current, incoming) {
  const base = { ...(current || {}) }
  const usage = { ...(base.usage || {}) }
  for (const [id, value] of Object.entries(incoming?.usage || {})) {
    const old = usage[id] || {}
    usage[id] = {
      ...old,
      ...value,
      recalls: Math.max(Number(old.recalls) || 0, Number(value.recalls) || 0),
      lastRecalledAt: Math.max(Number(old.lastRecalledAt) || 0, Number(value.lastRecalledAt) || 0) || undefined,
    }
  }
  base.usage = usage
  return base
}

/**
 * 从 pack 文件恢复。
 *
 * @param {string} root 目标记忆库
 * @param {string} file pack 文件
 * @param {object} options
 * @param {'skip'|'overwrite'|'newer'} [options.mode=skip]
 *   skip=已存在就跳过；overwrite=总是覆盖；newer=导入的更新才覆盖
 * @param {boolean} [options.dryRun=false] 只报告，不写盘
 */
export function unpackFromFile(root, file, { mode = 'skip', dryRun = false } = {}) {
  if (!['skip', 'overwrite', 'newer'].includes(mode)) {
    throw new Error(`未知的 mode：${mode}（可选 skip / overwrite / newer）`)
  }

  const pack = readPack(file)
  const existing = new Map(listEntries(root, { includeArchived: true }).map((entry) => [entryId(entry), entry]))

  const result = { added: 0, overwritten: 0, skipped: 0, invalid: 0, dryRun, mode, entries: [] }

  for (const item of pack.entries) {
    let entry
    try {
      entry = normalizeEntry(item)
    } catch {
      result.invalid += 1
      continue
    }

    const id = entryId(entry)
    const current = existing.get(id)
    let action = 'added'

    if (current) {
      if (mode === 'skip') action = 'skipped'
      else if (mode === 'overwrite') action = 'overwritten'
      else action = entry.updatedAt > current.updatedAt ? 'overwritten' : 'skipped'
    }

    if (action === 'skipped') {
      result.skipped += 1
      result.entries.push({ id, action })
      continue
    }

    if (!dryRun) {
      // 归档条目要落回 archive/，与 store 的布局一致；否则它会躺在 projects/ 里
      // 虽然仍被 archivedAt 标为失效，但目录语义就乱了。
      const target = entry.archivedAt
        ? join(root, 'archive', sanitizeSegment(entry.project), `${sanitizeSegment(entry.name)}.${entry.archivedAt}.md`)
        : entryPath(root, entry.project, entry.name)
      atomicWriteText(target, serializeFile(entry))
    }
    result[action] += 1
    result.entries.push({ id, action })
  }

  if (!dryRun && pack.state) {
    ensureStore(root)
    saveState(root, mergeState(loadState(root), pack.state))
  }

  return result
}
