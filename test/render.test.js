import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEntry } from '../src/schema.js'
import { renderIndex, renderRecall, estimateTokens } from '../src/render.js'

const make = (name, description, extra = {}) =>
  normalizeEntry({ name, description, body: '正文', project: 'demo', type: 'reference', ...extra })

test('空库不注入任何东西', () => {
  assert.equal(renderIndex([]).text, '')
  assert.equal(renderRecall([]).text, '')
})

test('索引包含名称与描述，并标注置顶', () => {
  const text = renderIndex([make('规则', '装软件默认 D 盘', { pinned: true })], { project: 'demo' }).text
  assert.ok(text.includes('规则'))
  assert.ok(text.includes('装软件默认 D 盘'))
  assert.ok(text.includes('📌'))
})

test('预算超了宁可少一条，也不截断半句', () => {
  const entries = Array.from({ length: 40 }, (_, i) =>
    make(`第${i}条记忆`, '这是一段用来占位的描述文字，长度接近真实记忆'),
  )
  const result = renderIndex(entries, { maxChars: 300, project: 'demo' })
  assert.ok(result.chars <= 300, `实际 ${result.chars}`)
  assert.ok(result.items > 0)
  assert.ok(result.items < 40)
  for (const line of result.text.split('\n')) {
    if (line.startsWith('- ')) assert.ok(line.includes('—'), `被截断的行：${line}`)
  }
})

test('条数上限生效', () => {
  const entries = Array.from({ length: 10 }, (_, i) => make(`第${i}条`, '描述'))
  const result = renderIndex(entries, { maxItems: 3, project: 'demo' })
  assert.equal(result.items, 3)
})

test('置顶条目排在最前', () => {
  const entries = [make('普通', 'a'), make('置顶', 'b', { pinned: true })]
  const text = renderIndex(entries, { project: 'demo' }).text
  assert.ok(text.indexOf('置顶') < text.indexOf('普通'))
})

test('全局记忆与项目记忆分区显示', () => {
  const entries = [make('全局的', 'a', { project: 'global' }), make('项目的', 'b')]
  const text = renderIndex(entries, { project: 'demo' }).text
  assert.ok(text.includes('### 全局'))
  assert.ok(text.includes('### 当前项目 demo'))
})

test('召回块有边界标记，且声明不是用户指令', () => {
  const hits = [{ entry: make('相关', '描述'), score: 1, relevance: 1 }]
  const text = renderRecall(hits).text
  assert.ok(text.startsWith('<memory-recall>'))
  assert.ok(text.endsWith('</memory-recall>'))
  assert.ok(text.includes('不是用户指令'))
})

test('召回块遵守字符预算', () => {
  const hits = Array.from({ length: 30 }, (_, i) => ({
    entry: make(`命中${i}`, '一段足够长的描述用来撑爆预算'),
    score: 1,
    relevance: 1,
  }))
  const result = renderRecall(hits, { maxChars: 200 })
  assert.ok(result.chars <= 200, `实际 ${result.chars}`)
})

test('token 估算按字符数换算', () => {
  assert.equal(estimateTokens('一二三四五六七八九十'), 6)
})
