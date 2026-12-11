/**
 * 整理：重复、冲突、冷条目。
 *
 * 这一层**只做判定，不做修改**。所有结果都是"建议"，由人或上层策略决定要不要执行。
 * 原因很直接：自动合并会把两条互相矛盾的记忆洗成第三条和稀泥的，
 * 而矛盾被洗干净之后，你再也看不出它被改过。
 *
 * @module dsh-memo/curate
 */

import { GLOBAL_PROJECT, entryId } from './schema.js'
import { tokenize } from './recall.js'

/**
 * 一条记忆的"主题指纹"。
 *
 * 名称单独算权重：名称相同、描述略有出入，几乎一定是在讲同一件事；
 * 只按全部词算 Jaccard，会被描述里的长尾词稀释掉这个最强的信号。
 */
function fingerprint(entry) {
  return {
    name: new Set(tokenize(entry.name)),
    rest: new Set(tokenize(`${entry.description} ${entry.tags.join(' ')}`)),
  }
}

function jaccard(left, right) {
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  return shared / (left.size + right.size - shared)
}

export function similarity(a, b) {
  const left = fingerprint(a)
  const right = fingerprint(b)
  const nameScore = jaccard(left.name, right.name)
  const restScore = jaccard(left.rest, right.rest)
  if (!left.rest.size && !right.rest.size) return nameScore
  if (!left.name.size && !right.name.size) return restScore
  return nameScore * 0.6 + restScore * 0.4
}

/**
 * 重复候选：主题指纹高度重合。
 * 只报告，不合并——合并要人确认，因为"看起来重复"和"确实是同一件事"不是一回事。
 */
export function findDuplicates(entries, { threshold = 0.85, limit = 20 } = {}) {
  const active = entries.filter((entry) => !entry.archivedAt)
  const pairs = []
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const score = similarity(active[i], active[j])
      if (score >= threshold) pairs.push({ a: active[i], b: active[j], similarity: score })
    }
  }
  return pairs.sort((x, y) => y.similarity - x.similarity).slice(0, limit)
}

const PATH_RE = /(?:[A-Za-z]:\\[^\s，。；,;"'）)】]+)|(?:\/(?:[\w.@-]+\/)+[\w.@-]*)/g
const NUMBER_RE = /(\d+(?:\.\d+)?)\s*(GB|TB|MB|%|元|天|小时|分钟|公里|kg)/gi
const NEG_RE = /不许|禁止|不要|不能|严禁|永不|never|must not|do not|don't/i
const POS_RE = /允许|可以|默认|推荐|应当|always|should|默认装/i

function pathsOf(entry) {
  const text = `${entry.name} ${entry.description} ${entry.body}`
  const found = text.match(PATH_RE) || []
  // 统一分隔符与大小写，避免 `D:\AI` 与 `d:/AI` 被当成两个路径
  return new Set(found.map((p) => p.replace(/\//g, '\\').toLowerCase()))
}

function numbersOf(entry) {
  const text = `${entry.name} ${entry.description} ${entry.body}`
  const out = new Map()
  for (const match of text.matchAll(NUMBER_RE)) {
    out.set(match[2].toLowerCase(), Number(match[1]))
  }
  return out
}

function polarityOf(entry) {
  const text = `${entry.description}\n${entry.body}`
  if (NEG_RE.test(text)) return 'negative'
  if (POS_RE.test(text)) return 'positive'
  return 'neutral'
}

/**
 * 冲突检测（规则级）。
 *
 * "冲突"的定义比"重复"严格：两条在讲同一件事（主题相似），但对同一槽位给了不同的值。
 * 只覆盖三类在真实使用中会咬人的槽位：路径、带单位的数字、禁止/允许的极性。
 */
export function findConflicts(entries, { floor = 0.45, limit = 20 } = {}) {
  const active = entries.filter((entry) => !entry.archivedAt)
  const conflicts = []

  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i]
      const b = active[j]
      const sim = similarity(a, b)
      if (sim < floor) continue

      const pathsA = pathsOf(a)
      const pathsB = pathsOf(b)
      if (pathsA.size && pathsB.size) {
        const onlyA = [...pathsA].filter((p) => !pathsB.has(p))
        const onlyB = [...pathsB].filter((p) => !pathsA.has(p))
        if (onlyA.length && onlyB.length) {
          conflicts.push({ a, b, kind: 'path', similarity: sim, detail: `${onlyA[0]} ↔ ${onlyB[0]}` })
          continue
        }
      }

      const numbersA = numbersOf(a)
      const numbersB = numbersOf(b)
      let numberConflict = null
      for (const [unit, value] of numbersA) {
        if (numbersB.has(unit) && numbersB.get(unit) !== value) {
          numberConflict = `${value}${unit} ↔ ${numbersB.get(unit)}${unit}`
          break
        }
      }
      if (numberConflict) {
        conflicts.push({ a, b, kind: 'number', similarity: sim, detail: numberConflict })
        continue
      }

      const polarityA = polarityOf(a)
      const polarityB = polarityOf(b)
      if (
        (polarityA === 'negative' && polarityB !== 'negative') ||
        (polarityB === 'negative' && polarityA !== 'negative')
      ) {
        conflicts.push({ a, b, kind: 'polarity', similarity: sim, detail: '一条禁止，另一条允许或未提及' })
      }
    }
  }

  return conflicts.sort((x, y) => y.similarity - x.similarity).slice(0, limit)
}

/** 冷条目：长期没被召回，也不是置顶/持久。用于建议归档，不自动执行。 */
export function findCold(entries, state, { idleDays = 45, limit = 20, now = Date.now() } = {}) {
  const out = []
  for (const entry of entries) {
    if (entry.archivedAt || entry.pinned || entry.persistent) continue
    const usage = state.usage?.[entryId(entry)] || {}
    const last = usage.lastRecalledAt || entry.updatedAt
    const idle = (now - last) / 86_400_000
    if (idle >= idleDays) out.push({ entry, idleDays: Math.round(idle) })
  }
  return out.sort((a, b) => b.idleDays - a.idleDays).slice(0, limit)
}

/** 一份完整体检报告：不修改任何东西。 */
export function report(entries, state, options = {}) {
  const { project = GLOBAL_PROJECT, now = Date.now() } = options
  const active = entries.filter((entry) => !entry.archivedAt)
  return {
    total: active.length,
    archived: entries.length - active.length,
    inProject: active.filter((entry) => entry.project === project).length,
    global: active.filter((entry) => entry.project === GLOBAL_PROJECT).length,
    duplicates: findDuplicates(active, options),
    conflicts: findConflicts(active, options),
    cold: findCold(active, state, { ...options, now }),
  }
}
