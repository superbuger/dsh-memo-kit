/**
 * dsh-memo —— 长期记忆内核（无 UI、无宿主依赖）。
 *
 * 对外只有五个动作：save / get / find / forget / stats。
 * 宿主（DSH 插件、CLI、别的 agent）负责决定"什么时候调"，
 * 内核负责"调了之后一定对"。
 *
 * @module dsh-memo
 */

import { GLOBAL_PROJECT, entryId, normalizeEntry } from './schema.js'
import {
  archiveEntry,
  deleteEntry,
  ensureStore,
  findEntryAnywhere,
  listEntries,
  loadState,
  recordRecall,
  withLock,
  writeEntry,
} from './store.js'
import { search } from './recall.js'
import { report as buildReport } from './curate.js'
import { renderIndex, renderRecall, statsLine } from './render.js'

export { tokenize, search } from './recall.js'
export { findConflicts, findDuplicates, findCold, similarity } from './curate.js'
export { renderIndex, renderRecall, estimateTokens } from './render.js'
export { listEntries, loadState, saveState } from './store.js'
export { PACK_FORMAT, PACK_VERSION, packToFile, packToJson, readPack, unpackFromFile } from './pack.js'
export {
  SIGNALS,
  extractCandidates,
  suggestName,
  toMemoryInput,
  uniqueName,
} from './candidates.js'
export * from './schema.js'

/**
 * 写入一条记忆。
 *
 * 加锁的原因不是"怕并发写坏文件"（原子写已经保证了文件完整），
 * 而是"怕两次写的修订历史互相覆盖"——A 读到旧正文、B 也读到旧正文，
 * 后写的那个会让先写的修订记录消失。
 */
export function memorySave(root, input) {
  const entry = normalizeEntry(input)
  return withLock(root, entry.project, () => writeEntry(root, input))
}

export function memoryGet(root, name, { project } = {}) {
  const entry = findEntryAnywhere(root, name, { project })
  if (!entry) return null
  recordRecall(root, entry, 'get')
  return entry
}

/**
 * 检索并记录召回。
 * 记录是"常用记忆自动升级"的依据，也是遗忘曲线的输入——不记，系统就学不会。
 */
export function memoryFind(root, query, options = {}) {
  const entries = listEntries(root)
  const state = loadState(root)
  const hits = search(entries, query, { ...options, state })
  for (const hit of hits.slice(0, 3)) recordRecall(root, hit.entry, 'find')
  return hits
}

/**
 * 遗忘：默认归档（可恢复），hard=true 才是真删。
 * 先按名字找到它真正所属的项目，再动手——否则会把 global 的条目
 * 当成当前项目的去归档，静默什么都没发生。
 */
export function memoryForget(root, name, { project, hard = false, reason = 'manual' } = {}) {
  const entry = findEntryAnywhere(root, name, { project })
  if (!entry) return false
  if (hard) return deleteEntry(root, entry.project, entry.name)
  return Boolean(archiveEntry(root, entry.project, entry.name, reason))
}

/** 体检：重复、冲突、冷条目，外加当前注入预算。 */
export function memoryReport(root, options = {}) {
  const entries = listEntries(root, { includeArchived: true })
  const state = loadState(root)
  const report = buildReport(entries, state, options)
  const budget = renderIndex(entries, { project: options.project ?? GLOBAL_PROJECT })
  return { ...report, budget, line: statsLine(report, budget) }
}

/** 组装这一轮要注入的两段文本（索引常驻 + 召回按需）。 */
export function buildInjection(root, { query = '', project = GLOBAL_PROJECT, indexOptions = {}, recallOptions = {} } = {}) {
  const entries = listEntries(root)
  const state = loadState(root)
  const index = renderIndex(entries, { project, ...indexOptions })
  const hits = query ? search(entries, query, { state, project, ...recallOptions }) : []
  const recall = renderRecall(hits, recallOptions)
  return { index, recall, hits }
}

export { ensureStore, statsLine }
