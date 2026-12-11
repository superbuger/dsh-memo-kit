/**
 * 检索：中文 bigram + 拉丁词，IDF 加权，再乘时间衰减、重要度、使用频次。
 *
 * 为什么不用向量：几百条记忆的规模下，关键词 + IDF 的召回质量足够，
 * 而且结果可解释——你能问清"为什么这条被排第一"，调试成本低一个数量级。
 *
 * @module dsh-memo/recall
 */

import { TYPE_IMPORTANCE, GLOBAL_PROJECT, entryId } from './schema.js'

const EN_STOP = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'of', 'to', 'in', 'and', 'or',
  'for', 'on', 'with', 'this', 'that', 'it', 'as', 'at', 'by', 'be', 'from',
  'my', 'me', 'you', 'your', 'we', 'our', 'do', 'does', 'did', 'not',
])

const CJK_STOP = new Set([
  '的', '了', '是', '在', '我', '你', '他', '她', '它', '和', '与', '就',
  '不', '也', '都', '这', '那', '有', '会', '要', '把', '被', '着', '过',
  '一个', '我们', '你们', '他们', '什么', '怎么', '可以', '这个', '那个',
])

/**
 * 中文按 bigram 切：单字太泛（"车"），整段太长（"设备台账管理系统"），
 * 二字窗在中文检索里是性价比最高的折中。
 */
export function tokenize(text) {
  const source = String(text ?? '').toLowerCase()
  const tokens = []

  for (const match of source.matchAll(/[a-z0-9][a-z0-9_+#.-]*/g)) {
    const token = match[0].replace(/[.-]+$/, '')
    if (token.length >= 2 && !EN_STOP.has(token)) tokens.push(token)
  }

  for (const match of source.matchAll(/\p{Script=Han}+/gu)) {
    const run = match[0]
    if (run.length === 1) {
      if (!CJK_STOP.has(run)) tokens.push(run)
      continue
    }
    for (let i = 0; i < run.length - 1; i++) {
      const bigram = run.slice(i, i + 2)
      if (!CJK_STOP.has(bigram)) tokens.push(bigram)
    }
  }

  return [...new Set(tokens)]
}

/** 每条记忆按字段切成 token 集合，供打分时按字段加权。 */
function fields(entry) {
  return {
    name: new Set(tokenize(entry.name)),
    desc: new Set(tokenize(entry.description)),
    tags: new Set(tokenize(entry.tags.join(' '))),
    body: new Set(tokenize(entry.body)),
  }
}

export function buildIndex(entries) {
  const docs = entries.map((entry) => ({ entry, fields: fields(entry) }))
  const df = new Map()
  for (const doc of docs) {
    const seen = new Set([
      ...doc.fields.name,
      ...doc.fields.desc,
      ...doc.fields.tags,
      ...doc.fields.body,
    ])
    for (const token of seen) df.set(token, (df.get(token) || 0) + 1)
  }
  const total = docs.length || 1
  const idf = (token) => Math.log(1 + total / (1 + (df.get(token) || 0)))
  return { docs, idf, total }
}

function relevanceOf(doc, queryTokens, idf) {
  let sum = 0
  for (const token of queryTokens) {
    const weight =
      (doc.fields.name.has(token) ? 3 : 0) +
      (doc.fields.desc.has(token) ? 2 : 0) +
      (doc.fields.tags.has(token) ? 1.5 : 0) +
      (doc.fields.body.has(token) ? 1 : 0)
    if (weight > 0) sum += idf(token) * weight
  }
  return queryTokens.length ? sum / Math.sqrt(queryTokens.length) : 0
}

/**
 * 检索。
 *
 * @param {Array} entries 全部记忆（已排除归档，或显式包含）
 * @param {string} query 用户这句话
 * @param {object} options
 * @returns {Array<{entry: object, score: number, relevance: number}>}
 */
export function search(entries, query, options = {}) {
  const {
    limit = 8,
    project = GLOBAL_PROJECT,
    state = { usage: {} },
    now = Date.now(),
    minRelevance = 0.35,
  } = options

  const queryTokens = tokenize(query)
  if (!queryTokens.length) return []

  const index = buildIndex(entries.filter((entry) => !entry.archivedAt))
  const hits = []

  for (const doc of index.docs) {
    const relevance = relevanceOf(doc, queryTokens, index.idf)
    if (relevance < minRelevance) continue

    const entry = doc.entry
    const usage = state.usage?.[entryId(entry)] || {}
    const idleDays = Math.max(0, (now - (usage.lastRecalledAt || entry.updatedAt)) / 86_400_000)

    const recency = 0.55 + 0.45 * Math.exp(-idleDays / 180)
    const importance =
      (TYPE_IMPORTANCE[entry.type] ?? 1) *
      (entry.pinned ? 1.3 : 1) *
      (entry.persistent ? 1.15 : 1) *
      (entry.volatile ? 0.9 : 1)
    const usageBoost = 1 + 0.06 * Math.log(1 + (usage.recalls || 0))
    const projectBoost =
      entry.project === project ? 1.18 : entry.project === GLOBAL_PROJECT ? 1.05 : 0.9

    hits.push({
      entry,
      relevance,
      score: Math.pow(relevance, 1.4) * recency * importance * usageBoost * projectBoost,
    })
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}
