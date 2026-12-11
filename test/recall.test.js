import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEntry } from '../src/schema.js'
import { search, tokenize } from '../src/recall.js'

const make = (name, description, body, project = 'demo') =>
  normalizeEntry({ name, description, body, project, type: 'reference' })

const entries = [
  make('记忆插件选型', '在两个记忆插件之间做选型，倾向自研', '对比 dsh-plugin-memory 与 dsh-smart-memory。'),
  make('巡检报价', '设备巡检的报价口径', '按车型与检测项目计价。'),
  make('旅行照片备份', '照片存放在 E 盘，需要备份到 D 盘', '婚礼原片与精修在 E:\\Photos\\trips。'),
]

test('中文按 bigram 切词', () => {
  const tokens = tokenize('巡检报价')
  assert.ok(tokens.includes('巡检'))
  assert.ok(tokens.includes('检报'))
  assert.ok(tokens.includes('报价'))
})

test('相关问题能命中正确的那一条', () => {
  const hits = search(entries, '记忆插件 选型', { project: 'demo' })
  assert.ok(hits.length >= 1)
  assert.equal(hits[0].entry.name, '记忆插件选型')
})

test('同项目条目优先于跨项目条目', () => {
  const a = make('同名', '同样的描述内容', 'x', 'demo')
  const b = make('同名', '同样的描述内容', 'x', 'other')
  const hits = search([a, b], '同样的描述内容', { project: 'demo' })
  assert.equal(hits[0].entry.project, 'demo')
})

test('无关查询不返回结果', () => {
  const hits = search(entries, '火箭发动机 推力', { project: 'demo' })
  assert.equal(hits.length, 0)
})

test('归档条目不参与检索', () => {
  const archived = { ...make('已归档', '旧的东西', 'x'), archivedAt: Date.now() }
  const hits = search([archived], '旧的东西', { project: 'demo' })
  assert.equal(hits.length, 0)
})

test('召回次数会略微提升排序', () => {
  const a = make('甲', '同一个主题的内容', 'x')
  const b = make('乙', '同一个主题的内容', 'x')
  const state = { usage: { 'demo/甲': { recalls: 20, lastRecalledAt: Date.now() } } }
  const hits = search([a, b], '同一个主题', { project: 'demo', state })
  assert.equal(hits[0].entry.name, '甲')
})
