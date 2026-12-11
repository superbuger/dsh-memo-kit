/**
 * 记忆条目的格式定义与序列化。
 *
 * 设计取舍：
 *   - frontmatter 只允许 YAML 的一个**子集**（标量 + 行内数组），因为我们要能
 *     不依赖任何 YAML 库也能逐字节读回来。字符串一律用 JSON 双引号转义，
 *     JSON 是 YAML 的子集，两边都合法。
 *   - 正文与「修订记录」之间用一个显式的 HTML 注释分隔，不用 `---`——
 *     正文里完全可能出现分隔线，用 `---` 会把一条记忆切成两半。
 *   - 检索、摘要、注入永远只看 `body`，不看 history。修订单调增长，
 *     但不稀释相关度。
 *
 * @module dsh-memo/schema
 */

/** 一条记忆的类型。类型决定注入时的排序权重。 */
export const MEMORY_TYPES = ['user', 'feedback', 'reference', 'project', 'other']

/** 跨项目可见的记忆放在这个伪项目下。 */
export const GLOBAL_PROJECT = 'global'

/**
 * 正文与修订记录的分界。
 *
 * 标记里带项目名，但解析时同时认旧标记 `<!-- dsh-memo:history -->`——
 * 改名（dsh-memo → dsh-memo-kit）不该让已经写好的记忆读不出来。
 */
export const HISTORY_MARKER = '<!-- dsh-memo-kit:history -->'

/** 改名前的旧标记，只读兼容。 */
const LEGACY_HISTORY_MARKER = '<!-- dsh-memo:history -->'

/** 类型重要度：user/feedback 是"关于人"的，比参考资料更该被优先注入。 */
export const TYPE_IMPORTANCE = {
  user: 1.45,
  feedback: 1.35,
  project: 1.15,
  reference: 1.0,
  other: 0.9,
}

/** frontmatter 的固定字段顺序，保证同一份记忆每次序列化结果一致（利于 git diff）。 */
const FIELD_ORDER = [
  'name',
  'description',
  'type',
  'project',
  'tags',
  'createdAt',
  'updatedAt',
  'volatile',
  'pinned',
  'persistent',
  'revisionCount',
  'archivedAt',
  'archivedReason',
]

const BOOLEANISH = /^(true|false|null|yes|no|on|off)$/i

/**
 * 可以直接裸写的标量：不含 YAML 的语法字符，也不会被误读成数字/布尔。
 * 中文、路径、版本号都能裸写；带冒号、井号、引号的必须加引号。
 */
const SAFE_BARE = /^[^\s:#[\]{}&*!|>'"%@`,][^:#[\]{}&*!|>'"%@`,]*$/

/** 序列化一个标量或字符串数组。 */
function encodeValue(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null'
  if (Array.isArray(value)) return `[${value.map((v) => JSON.stringify(String(v))).join(', ')}]`
  const text = String(value ?? '')
  if (text === '') return '""'
  const bare =
    SAFE_BARE.test(text) &&
    !BOOLEANISH.test(text) &&
    !/^-?\d+(\.\d+)?$/.test(text) &&
    text === text.trim()
  return bare ? text : JSON.stringify(text)
}

/** 解析一个标量或字符串数组。 */
function decodeValue(raw) {
  const text = raw.trim()
  if (text === '') return ''
  if (text === 'true') return true
  if (text === 'false') return false
  if (text === 'null' || text === '~') return null
  if (/^-?\d+$/.test(text)) return Number(text)
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text)
      return Array.isArray(parsed) ? parsed.map((v) => String(v)) : text
    } catch {
      return text
    }
  }
  if (text.startsWith('"')) {
    try {
      return JSON.parse(text)
    } catch {
      return text.replace(/^"|"$/g, '')
    }
  }
  if (text.startsWith("'") && text.endsWith("'")) return text.slice(1, -1)
  return text
}

/** 解析 frontmatter 文本（不含首尾的 `---`）。 */
export function parseFrontmatter(text) {
  const meta = {}
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const at = line.indexOf(':')
    if (at <= 0) continue
    const key = line.slice(0, at).trim()
    if (!key) continue
    meta[key] = decodeValue(line.slice(at + 1))
  }
  return meta
}

/** 把 meta 渲染成 frontmatter 行。 */
export function serializeFrontmatter(meta) {
  const lines = ['---']
  for (const key of FIELD_ORDER) {
    if (meta[key] === undefined || meta[key] === null) continue
    if (Array.isArray(meta[key]) && meta[key].length === 0) continue
    lines.push(`${key}: ${encodeValue(meta[key])}`)
  }
  lines.push('---')
  return lines.join('\n')
}

/**
 * 解析一个记忆文件。
 * @returns {{meta: object, body: string, history: Array<{at: string, reason: string, body: string}>}}
 */
export function parseFile(text) {
  const raw = String(text ?? '').replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (!match) return { meta: {}, body: raw.trim(), history: [] }
  const meta = parseFrontmatter(match[1])
  const rest = raw.slice(match[0].length)

  const candidates = [rest.indexOf(HISTORY_MARKER), rest.indexOf(LEGACY_HISTORY_MARKER)].filter((i) => i >= 0)
  if (!candidates.length) return { meta, body: rest.trim(), history: [] }

  const at = Math.min(...candidates)
  const markerLength = rest.startsWith(HISTORY_MARKER, at)
    ? HISTORY_MARKER.length
    : LEGACY_HISTORY_MARKER.length
  return {
    meta,
    body: rest.slice(0, at).trim(),
    history: parseHistory(rest.slice(at + markerLength)),
  }
}

/** 修订记录按 `### 2026-12-09 21:50 · 原因` 切块。 */
export function parseHistory(text) {
  const blocks = String(text).split(/^### /m).slice(1)
  const out = []
  for (const block of blocks) {
    const nl = block.indexOf('\n')
    const head = (nl === -1 ? block : block.slice(0, nl)).trim()
    const body = (nl === -1 ? '' : block.slice(nl + 1)).trim()
    const [at, reason] = head.split('·').map((s) => s.trim())
    if (!at) continue
    out.push({ at, reason: reason || '修订', body })
  }
  return out
}

/** 本地时间 `YYYY-MM-DD HH:mm`，用于修订记录表头。 */
export function stamp(ms = Date.now()) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 会过期的记忆：含百分比、容量、端口、版本号这类"过几天就变了"的值。
 * 这类条目在注入时会被标记，提醒模型实测后再复述，而不是照抄旧值。
 */
const VOLATILE_RE =
  /(\d+(?:\.\d+)?\s*(?:%|GB|MB|TB|ms|秒|分钟|小时|天))|(?:端口|port)\s*[:：]?\s*\d+|\bv?\d+\.\d+\.\d+\b/i

export function detectVolatile(text) {
  return VOLATILE_RE.test(String(text ?? ''))
}

/** 把任意输入归一化成一条合法记忆；非法类型降级为 other，非法名称直接报错。 */
export function normalizeEntry(input = {}) {
  const name = String(input.name ?? '').trim()
  if (!name) throw new TypeError('记忆必须有 name')
  const type = MEMORY_TYPES.includes(input.type) ? input.type : 'other'
  const description = String(input.description ?? '').replace(/\s+/g, ' ').trim()
  const project = String(input.project ?? GLOBAL_PROJECT).trim() || GLOBAL_PROJECT
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((t) => String(t).trim()).filter(Boolean))]
    : []
  const now = Date.now()
  const body = String(input.body ?? '').trim()
  return {
    name,
    description,
    type,
    project,
    tags,
    createdAt: Number(input.createdAt) || now,
    updatedAt: Number(input.updatedAt) || now,
    volatile: input.volatile === undefined ? detectVolatile(`${description}\n${body}`) : !!input.volatile,
    pinned: !!input.pinned,
    persistent: !!input.persistent,
    revisionCount: Number(input.revisionCount) || 0,
    archivedAt: input.archivedAt ? Number(input.archivedAt) : undefined,
    archivedReason: input.archivedReason ? String(input.archivedReason) : undefined,
    body,
    history: Array.isArray(input.history) ? input.history : [],
  }
}

/** 唯一的记忆标识：`项目/名称`。 */
export function entryId(entry) {
  return `${entry.project}/${entry.name}`
}

/** 序列化整条记忆（含正文与修订记录）。 */
export function serializeFile(entry) {
  const meta = { ...entry }
  const head = serializeFrontmatter(meta)
  let out = `${head}\n\n${entry.body ?? ''}`.replace(/\s+$/, '')
  if (entry.history && entry.history.length) {
    out += `\n\n${HISTORY_MARKER}\n`
    for (const item of entry.history) {
      out += `\n### ${item.at} · ${item.reason || '修订'}\n\n${item.body}\n`
    }
  }
  return `${out}\n`
}

/** 人类可读的一行摘要：`[type] 名称 #标签 — 描述`。 */
export function oneLine(entry) {
  const tags = entry.tags.length ? ` ${entry.tags.map((t) => `#${t}`).join(' ')}` : ''
  const desc = entry.description ? ` — ${entry.description}` : ''
  return `[${entry.type}] ${entry.name}${tags}${desc}`
}
