import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  listEntries,
  memoryForget,
  memorySave,
  packToFile,
  packToJson,
  readPack,
  unpackFromFile,
} from '../src/index.js'
import { loadState, recordRecall } from '../src/store.js'

function freshRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-memo-pack-'))
}

function seed(root) {
  memorySave(root, {
    project: 'demo',
    name: '装软件规矩',
    description: '软件默认装 D 盘',
    type: 'feedback',
    body: '安装软件默认装 D 盘。',
    tags: ['规矩'],
  })
  memorySave(root, {
    project: 'global',
    name: '用户身份',
    description: '负责人',
    type: 'user',
    body: '负责公司业务。',
  })
}

test('导出再导入，条目数、名称与正文一致', () => {
  const from = freshRoot()
  seed(from)
  const file = join(freshRoot(), 'pack.json')
  const packed = packToFile(from, file)
  assert.equal(packed.entries, 2)

  const to = freshRoot()
  const result = unpackFromFile(to, file)
  assert.equal(result.added, 2)

  const entries = listEntries(to)
  assert.equal(entries.length, 2)
  const rule = entries.find((entry) => entry.name === '装软件规矩')
  assert.equal(rule.body, '安装软件默认装 D 盘。')
  assert.equal(rule.description, '软件默认装 D 盘')
  assert.equal(rule.type, 'feedback')
  assert.deepEqual(rule.tags, ['规矩'])
})

test('导出的时间戳被保留，不会在导入时被刷新', () => {
  const from = freshRoot()
  seed(from)
  const file = join(freshRoot(), 'pack.json')
  packToFile(from, file)
  const json = readPack(file)
  const original = json.entries.find((entry) => entry.name === '装软件规矩')

  const to = freshRoot()
  unpackFromFile(to, file)
  const restored = listEntries(to).find((entry) => entry.name === '装软件规矩')
  assert.equal(restored.createdAt, original.createdAt)
  assert.equal(restored.updatedAt, original.updatedAt)
})

test('默认 skip：目标库已有同名条目时不覆盖', () => {
  const file = join(freshRoot(), 'pack.json')
  const from = freshRoot()
  seed(from)
  packToFile(from, file)

  const to = freshRoot()
  memorySave(to, { project: 'demo', name: '装软件规矩', description: '本机版本', type: 'feedback', body: '本机正文。' })

  const result = unpackFromFile(to, file)
  assert.equal(result.skipped, 1)
  assert.equal(result.added, 1)
  assert.equal(listEntries(to).find((entry) => entry.name === '装软件规矩').body, '本机正文。')
})

test('overwrite：覆盖同名条目', () => {
  const file = join(freshRoot(), 'pack.json')
  const from = freshRoot()
  seed(from)
  packToFile(from, file)

  const to = freshRoot()
  memorySave(to, { project: 'demo', name: '装软件规矩', description: '本机版本', type: 'feedback', body: '本机正文。' })

  const result = unpackFromFile(to, file, { mode: 'overwrite' })
  assert.equal(result.overwritten, 1)
  assert.equal(listEntries(to).find((entry) => entry.name === '装软件规矩').body, '安装软件默认装 D 盘。')
})

test('newer：只有导入的更新时间更晚才覆盖', () => {
  const from = freshRoot()
  seed(from)
  const file = join(freshRoot(), 'pack.json')
  packToFile(from, file)

  const to = freshRoot()
  memorySave(to, { project: 'demo', name: '装软件规矩', description: '本机版本', type: 'feedback', body: '本机正文。' })
  // 本机条目更新，导入的应当被跳过
  const skipped = unpackFromFile(to, file, { mode: 'newer' })
  assert.equal(skipped.skipped >= 1, true)
  assert.equal(listEntries(to).find((entry) => entry.name === '装软件规矩').body, '本机正文。')
})

test('dry-run 只报告，不写任何文件', () => {
  const file = join(freshRoot(), 'pack.json')
  const from = freshRoot()
  seed(from)
  packToFile(from, file)

  const to = freshRoot()
  const result = unpackFromFile(to, file, { dryRun: true })
  assert.equal(result.dryRun, true)
  assert.equal(result.added, 2)
  assert.equal(listEntries(to).length, 0)
})

test('归档条目随包迁移，并保留归档状态', () => {
  const from = freshRoot()
  seed(from)
  memoryForget(from, '用户身份', { project: 'global' })
  const file = join(freshRoot(), 'pack.json')
  const packed = packToFile(from, file)
  assert.equal(packed.archived, 1)

  const to = freshRoot()
  unpackFromFile(to, file)
  const all = listEntries(to, { includeArchived: true })
  const archived = all.find((entry) => entry.name === '用户身份')
  assert.ok(archived)
  assert.ok(archived.archivedAt)
  assert.equal(listEntries(to).length, 1)
})

test('usage 状态合并：召回次数取大', () => {
  const from = freshRoot()
  seed(from)
  const entry = listEntries(from).find((item) => item.name === '装软件规矩')
  recordRecall(from, entry, 'find')
  recordRecall(from, entry, 'find')
  const file = join(freshRoot(), 'pack.json')
  packToFile(from, file)

  const to = freshRoot()
  unpackFromFile(to, file)
  const state = loadState(to)
  const key = 'demo/装软件规矩'
  assert.equal(state.usage[key].recalls, 2)
})

test('格式不对时明确报错，而不是导入一半', () => {
  const file = join(freshRoot(), 'bad.json')
  writeFileSync(file, JSON.stringify({ hello: 'world' }), 'utf8')
  assert.throws(() => readPack(file), /不是 dsh-memo-kit 的打包文件/)
  assert.throws(() => unpackFromFile(freshRoot(), file), /不是 dsh-memo-kit 的打包文件/)
})

test('packToJson 不落盘，只返回对象', () => {
  const root = freshRoot()
  seed(root)
  const json = packToJson(root)
  assert.equal(json.format, 'dsh-memo-kit-pack')
  assert.equal(json.entries.length, 2)
})
