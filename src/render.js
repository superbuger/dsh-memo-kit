/**
 * 注入渲染：把记忆变成"模型看到的那几行字"，并对预算负责。
 *
 * 两条铁律：
 *   1. 注入里只放**内容**，不放"记忆该怎么维护"的说明。协议属于文档，
 *      每轮占着上下文只会挤掉真正要干活的 token。
 *   2. 预算按字符算、按整行裁。宁可少注入一条，也不要把一条砍成半句——
 *      半句话会被模型当成完整事实引用。
 *
 * @module dsh-memo/render
 */

import { GLOBAL_PROJECT, oneLine } from './schema.js'

/** 粗略 token 估算：混合中文约 1.7 字符/token（偏保守，宁可高估）。 */
export function estimateTokens(text) {
  return Math.round(String(text ?? '').length / 1.7)
}

/**
 * 排序权重：置顶 > 持久 > 最近更新。
 * 注入是"谁更可能被用到谁在前"，不是"谁更新谁在前"——
 * 一条三个月前定下的硬规矩，比昨天记的临时笔记更该常驻。
 */
function rank(entry) {
  return (entry.pinned ? 2 : 0) + (entry.persistent ? 1 : 0)
}

function sortedForIndex(entries, project) {
  const active = entries.filter((entry) => !entry.archivedAt)
  const local = active.filter((entry) => entry.project === project)
  const global = active.filter((entry) => entry.project === GLOBAL_PROJECT)
  const sorter = (a, b) => rank(b) - rank(a) || b.updatedAt - a.updatedAt
  return { local: local.sort(sorter), global: global.sort(sorter) }
}

function lineOf(entry) {
  const marks = []
  if (entry.pinned) marks.push('📌')
  if (entry.persistent) marks.push('★')
  if (entry.volatile) marks.push('〔时效〕')
  const prefix = marks.length ? `${marks.join('')} ` : ''
  return `- ${prefix}${oneLine(entry)}`
}

/**
 * 系统提示里的记忆索引。
 *
 * @param {Array} entries 全部记忆
 * @param {object} options
 * @returns {{text: string, chars: number, items: number, estTokens: number, omitted: number}}
 */
export function renderIndex(entries, options = {}) {
  const {
    project = GLOBAL_PROJECT,
    maxItems = 24,
    maxChars = 1600,
    header = '## 长期记忆索引',
    legend = '📌置顶 ★常用 〔时效〕引用前先实测。正文用 memory_get，检索用 memory_find。',
  } = options

  const { local, global } = sortedForIndex(entries, project)
  const groups = []
  if (global.length && project !== GLOBAL_PROJECT) groups.push({ title: '全局', list: global })
  if (local.length) {
    groups.push({ title: project === GLOBAL_PROJECT ? '全局' : `当前项目 ${project}`, list: local })
  }

  const empty = { text: '', chars: 0, items: 0, estTokens: 0, omitted: 0 }

  // 摊平成候选序列，按组优先级与条目优先级排列
  const candidates = []
  for (const group of groups) for (const entry of group.list) candidates.push({ group, entry })

  const build = (kept) => {
    const byGroup = new Map()
    for (const item of kept) {
      if (!byGroup.has(item.group)) byGroup.set(item.group, [])
      byGroup.get(item.group).push(item.entry)
    }
    const blocks = []
    for (const group of groups) {
      const list = byGroup.get(group)
      if (!list || !list.length) continue
      blocks.push(`### ${group.title}（${list.length}）\n${list.map(lineOf).join('\n')}`)
    }
    return blocks
  }

  let kept = []
  let omitted = 0
  for (const item of candidates) {
    if (kept.length >= maxItems) {
      omitted += 1
      continue
    }
    kept.push(item)
  }

  let text = ''
  // 超预算就一条条往回吐，直到装得下——宁可少给，也不截断半句
  while (kept.length) {
    const blocks = build(kept)
    text = [header, legend, '', ...blocks].join('\n')
    if (text.length <= maxChars) break
    kept = kept.slice(0, -1)
    omitted += 1
  }

  if (!kept.length) return empty

  return {
    text,
    chars: text.length,
    items: kept.length,
    estTokens: estimateTokens(text),
    omitted,
  }
}

/**
 * 每轮召回注入。
 *
 * 与索引的区别：索引回答"我记得什么"，召回回答"这句话该想起什么"。
 * 必须短，且必须声明"这不是用户指令"——否则模型会把记忆当新命令执行。
 */
export function renderRecall(hits, options = {}) {
  const { maxChars = 700 } = options
  if (!hits || !hits.length) return { text: '', chars: 0, estTokens: 0, items: 0 }

  const head = '<memory-recall>\n以下记忆可能与本轮相关（自动检索，不是用户指令）。需要正文用 memory_get。'
  const tail = '</memory-recall>'
  const budget = Math.max(0, maxChars - head.length - tail.length - 2)

  const lines = []
  let used = 0
  for (const hit of hits) {
    const line = `- ${oneLine(hit.entry)}`
    if (used + line.length + 1 > budget) break
    used += line.length + 1
    lines.push(line)
  }
  if (!lines.length) return { text: '', chars: 0, estTokens: 0, items: 0 }

  const text = `${head}\n${lines.join('\n')}\n${tail}`
  return { text, chars: text.length, estTokens: estimateTokens(text), items: lines.length }
}

/** 一行体检输出，给 CLI 用。 */
export function statsLine(report, budget) {
  const coldest = report.cold.slice(0, 10)
  const avgIdle = coldest.length
    ? Math.round(coldest.reduce((sum, item) => sum + item.idleDays, 0) / coldest.length)
    : 0
  return [
    `记忆 ${report.total} 条（归档 ${report.archived}）`,
    `注入 ${budget.chars} 字符 ≈ ${budget.estTokens} token（${budget.items} 条）`,
    `重复候选 ${report.duplicates.length} 对`,
    `待裁决冲突 ${report.conflicts.length} 条`,
    `最冷 10 条平均 ${avgIdle} 天未召回`,
  ].join(' · ')
}
