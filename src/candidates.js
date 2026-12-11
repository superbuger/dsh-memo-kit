/**
 * 规则级候选沉淀：从一段对话文本里挑出「值得记」的句子，交给人裁决。
 *
 * 刻意不做的事：
 *   - 不调模型（零 token、零联网、结果可复现）
 *   - 不直接写入（只产出候选，写不写由人决定）
 *   - 不改写已有记忆（去重只做「跳过」，不做「合并」）
 *
 * 它是「库长不大」这个短板的最小解：会话结束时把候选摆出来，
 * 用户点一下采纳，而不是指望模型每一轮都记得调 memory_save。
 *
 * @module candidates
 */

import { similarity } from './curate.js'
import { GLOBAL_PROJECT } from './schema.js'

/** 触发信号：权重越高，越像「值得长期记住」。 */
export const SIGNALS = [
  { id: 'directive', weight: 3, label: '长期指令', pattern: /(以后|下次|每次|今后|一律|统一|默认(都|就)?|都要|都需要)/ },
  { id: 'prohibition', weight: 3, label: '禁止', pattern: /(不许|不准|禁止|不要|别再|千万别|不能)/ },
  { id: 'preference', weight: 3, label: '偏好', pattern: /(我(更)?(喜欢|习惯|倾向|偏好|愿意)|我更想|我用不着)/ },
  { id: 'correction', weight: 3, label: '纠正', pattern: /(不是.+而是|错了|纠正|说反了|应该是)/ },
  { id: 'decision', weight: 2, label: '决策', pattern: /(决定|就用|改用|改成|换成|定了|否决)/ },
  { id: 'rule', weight: 2, label: '规则', pattern: /(规矩|规则|约定|口径|标准|流程|必须|务必|记得)/ },
  { id: 'ownership', weight: 2, label: '身份/所属', pattern: /(我的|我们公司|我们这|本人|我这台)/ },
  { id: 'path', weight: 2, label: '路径', pattern: /([A-Za-z]:\\[^\s，。；、]+|~\/[^\s，。；、]+)/ },
  { id: 'money', weight: 2, label: '金额', pattern: /\d+(\.\d+)?\s*(元|块|万元|万|美元)/ },
  { id: 'quantity', weight: 1, label: '数量', pattern: /\d+(\.\d+)?\s*(天|小时|分钟|个月|年|次|吨|米|升)/ },
]

const QUESTION_MARK = /[？?]\s*$/
const QUESTION_WORD = /(吗|呢|如何|怎么|为什么|能不能|可不可以|是否|哪几种)/

const SENTENCE_SPLIT = /(?<=[。！？!?；;])|\n+/

/**
 * similarity() 吃的是记忆对象（name + description + tags）。
 * 这里把纯文本包成一个"只有名字"的条目，比较的就是整句的词面重合度。
 */
function asEntry(text) {
  return { name: String(text ?? ''), description: '', tags: [] }
}

function textSimilarity(left, right) {
  return similarity(asEntry(left), asEntry(right))
}

/** 文本里一眼就知道不该记的东西：代码块、命令行、引用块。 */
function isNoise(line) {
  const s = line.trim()
  if (!s) return true
  if (/^```/.test(s)) return true
  if (/^(\$|>|#|\/\/|\|\s)/.test(s)) return true
  if (/^(npm|node|npx|git|cd|curl|pwsh|powershell)\s/.test(s)) return true
  return false
}

function countChars(text) {
  return [...text.replace(/\s/g, '')].length
}

/**
 * 从一段文本里提取候选。
 *
 * @param {string} text 会话原文（通常是这一轮的问答或整段会话）
 * @param {object} options
 * @param {Array} [options.entries] 已有记忆，用于去重（跳过已记过的）
 * @param {number} [options.limit=12] 最多返回几条
 * @param {number} [options.minScore=3] 低于它的直接丢弃
 * @param {number} [options.minChars=8] 过短的句子不看
 * @returns {{candidates: Array, skipped: object}}
 */
export function extractCandidates(text, {
  entries = [],
  limit = 12,
  minScore = 3,
  minChars = 8,
} = {}) {
  const skipped = { noise: 0, short: 0, question: 0, duplicate: 0, lowScore: 0 }
  const raw = String(text ?? '')
    .split(SENTENCE_SPLIT)
    .map((s) => s.trim())
    .filter(Boolean)

  const scored = []
  for (const sentence of raw) {
    if (isNoise(sentence)) { skipped.noise += 1; continue }
    if (countChars(sentence) < minChars) { skipped.short += 1; continue }
    if (QUESTION_MARK.test(sentence) || QUESTION_WORD.test(sentence)) { skipped.question += 1; continue }

    const hits = SIGNALS.filter((s) => s.pattern.test(sentence))
    if (!hits.length) { skipped.lowScore += 1; continue }

    let score = hits.reduce((sum, h) => sum + h.weight, 0)
    if (countChars(sentence) >= 20) score += 1
    if (countChars(sentence) > 120) score -= 1
    if (score < minScore) { skipped.lowScore += 1; continue }

    scored.push({
      text: sentence,
      score,
      reasons: hits.map((h) => h.label),
      type: suggestType(hits.map((h) => h.id)),
    })
  }

  // 与已有记忆去重：已经记过的就不再提。
  // 只比正文与摘要，不掺名称——名称是压缩过的，会稀释词面重合度。
  const fresh = []
  for (const item of scored) {
    const duplicate = entries.find((entry) => {
      const known = `${entry.description ?? ''} ${entry.body ?? ''}`.trim() || String(entry.name ?? '')
      return textSimilarity(item.text, known) >= 0.45
    })
    if (duplicate) { skipped.duplicate += 1; continue }
    fresh.push(item)
  }

  // 候选之间去重：同一句话的近似变体只留分高的。
  fresh.sort((a, b) => b.score - a.score || countChars(b.text) - countChars(a.text))
  const picked = []
  for (const item of fresh) {
    if (picked.some((p) => textSimilarity(p.text, item.text) >= 0.75)) { skipped.duplicate += 1; continue }
    picked.push(item)
    if (picked.length >= limit) break
  }

  return { candidates: picked, skipped }
}

function suggestType(ids) {
  if (ids.some((id) => ['directive', 'prohibition', 'rule', 'correction'].includes(id))) return 'feedback'
  if (ids.some((id) => ['preference', 'ownership'].includes(id))) return 'user'
  if (ids.includes('decision')) return 'project'
  return 'reference'
}

/** 从句子生成一个短名字：去掉标点，取前 16 个字符。 */
export function suggestName(text, limit = 16) {
  const cleaned = String(text ?? '')
    .replace(/^[（(【\[]?\d+[)）】\]]?[.、]\s*/, '')
    .replace(/[，。！？；：、,.!?;:"'“”‘’（）()【】\[\]\s]+/g, ' ')
    .trim()
  if (!cleaned) return '未命名片段'
  const chars = [...cleaned]
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : cleaned
}

/**
 * 把候选转成 memorySave 能直接吃的输入。
 * 强调：这只做「转换」，不落盘。
 */
export function toMemoryInput(candidate, {
  project = GLOBAL_PROJECT,
  name,
  tags = [],
} = {}) {
  const text = String(candidate?.text ?? '').trim()
  return {
    project,
    name: name || suggestName(text),
    description: [...text].length > 60 ? `${[...text].slice(0, 60).join('')}…` : text,
    type: candidate?.type || 'other',
    tags: [...new Set([...tags, 'candidate'])],
    body: text,
  }
}

/** 名字在同一项目里重名时，补一个序号，避免覆盖已有记忆。 */
export function uniqueName(base, existingNames = new Set()) {
  if (!existingNames.has(base)) return base
  for (let i = 2; i < 100; i += 1) {
    const next = `${base} (${i})`
    if (!existingNames.has(next)) return next
  }
  return `${base} (${Date.now()})`
}
