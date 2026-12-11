import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeEntry } from '../src/schema.js'
import { findCold, findConflicts, findDuplicates, similarity } from '../src/curate.js'

const make = (name, description, body, extra = {}) =>
  normalizeEntry({ name, description, body, project: 'demo', type: 'reference', ...extra })

test('主题指纹相似的条目相似度高', () => {
  const a = make('MyApp 路径', 'MyApp 的安装位置')
  const b = make('MyApp 路径', 'MyApp 的安装位置说明')
  assert.ok(similarity(a, b) > 0.8)
})

test('路径冲突：同一主题下两个不同的路径', () => {
  const a = make('MyApp 路径', 'MyApp 装在 D:\\Apps\\MyApp')
  const b = make('MyApp 路径', 'MyApp 装在 D:\\Tools\\MyApp')
  const conflicts = findConflicts([a, b])
  assert.equal(conflicts.length, 1)
  assert.equal(conflicts[0].kind, 'path')
})

test('极性冲突：一条禁止，一条允许', () => {
  const a = make('装软件位置', '默认装 D 盘，不许装 C 盘')
  const b = make('装软件位置', '默认装 C 盘')
  const conflicts = findConflicts([a, b], { floor: 0.4 })
  assert.ok(conflicts.some((c) => c.kind === 'polarity'))
})

test('数字冲突：同一单位的两个不同取值', () => {
  const a = make('巡检单价', '设备巡检单价 800 元')
  const b = make('巡检单价', '设备巡检单价 900 元')
  const conflicts = findConflicts([a, b], { floor: 0.4 })
  assert.ok(conflicts.some((c) => c.kind === 'number'))
})

test('主题不同的两条不会被误判为冲突', () => {
  const a = make('MyApp 路径', 'MyApp 装在 D:\\Apps\\MyApp')
  const b = make('旅行照片备份', '照片在 E:\\Photos\\trips')
  assert.equal(findConflicts([a, b]).length, 0)
})

test('重复候选：描述几乎一样', () => {
  const a = make('安装路径', 'MyApp 安装在 D 盘 AI 目录下')
  const b = make('安装路径', 'MyApp 安装在 D 盘 AI 目录下面')
  const pairs = findDuplicates([a, b], { threshold: 0.7 })
  assert.ok(pairs.length >= 1)
})

test('冷条目：长期未召回且非置顶', () => {
  const old = Date.now() - 100 * 86_400_000
  const cold = make('旧笔记', '很久以前的事', 'x', { updatedAt: old })
  const hot = make('常用', '天天用', 'x', { updatedAt: old, pinned: true })
  const result = findCold([cold, hot], { usage: {} }, { idleDays: 45 })
  assert.equal(result.length, 1)
  assert.equal(result[0].entry.name, '旧笔记')
})
