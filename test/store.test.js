import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  memorySave,
  memoryGet,
  memoryForget,
  listEntries,
} from '../src/index.js'
import { loadState } from '../src/store.js'

function freshRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-memo-'))
}

test('写入后能按项目读回，正文里的特殊字符原样保留', () => {
  const root = freshRoot()
  const body = '地址：D:\\Apps\\MyApp\n参数 {"a": 1} —— 注意引号"和冒号: 都在'
  memorySave(root, {
    project: 'demo',
    name: '路径与参数',
    description: 'MyApp 的位置与启动参数',
    type: 'reference',
    body,
  })

  const entry = memoryGet(root, '路径与参数', { project: 'demo' })
  assert.ok(entry)
  assert.equal(entry.body, body)
  assert.equal(entry.type, 'reference')
  assert.equal(entry.description, 'MyApp 的位置与启动参数')
})

test('正文变化才产生修订，改标签不产生', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: '规则', body: '第一版' })
  memorySave(root, { project: 'demo', name: '规则', body: '第一版', tags: ['x'] })
  let entry = memoryGet(root, '规则', { project: 'demo' })
  assert.equal(entry.history.length, 0)

  memorySave(root, { project: 'demo', name: '规则', body: '第二版', reason: '改主意了' })
  entry = memoryGet(root, '规则', { project: 'demo' })
  assert.equal(entry.history.length, 1)
  assert.equal(entry.history[0].body, '第一版')
  assert.equal(entry.history[0].reason, '改主意了')
  assert.equal(entry.revisionCount, 1)
})

test('写入不留临时文件', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: 'A', body: 'x' })
  memorySave(root, { project: 'demo', name: 'A', body: 'y' })
  const dir = join(root, 'projects', 'demo')
  const leftovers = readdirSync(dir).filter((f) => f.includes('.tmp-'))
  assert.deepEqual(leftovers, [])
})

test('中文名与 Windows 保留名都能安全落盘', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: 'CON', body: 'x' })
  memorySave(root, { project: 'demo', name: '巡检/台账', body: 'y' })
  const entries = listEntries(root)
  assert.equal(entries.length, 2)
  assert.ok(entries.some((e) => e.name === 'CON'))
  assert.ok(entries.some((e) => e.name === '巡检/台账'))
})

test('归档后可恢复读取，且从活跃列表消失', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: '旧事', body: '内容' })
  assert.equal(memoryForget(root, '旧事', { project: 'demo' }), true)
  assert.equal(listEntries(root).length, 0)
  const archived = listEntries(root, { includeArchived: true })
  assert.equal(archived.length, 1)
  assert.ok(archived[0].archivedAt)
})

test('召回会写进状态文件', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: '常用', description: '被反复查的东西', body: 'x' })
  memoryGet(root, '常用', { project: 'demo' })
  const state = loadState(root)
  const key = Object.keys(state.usage)[0]
  assert.equal(key, 'demo/常用')
  assert.equal(state.usage[key].recalls, 1)
})

test('文件里的 frontmatter 是人类可读的', () => {
  const root = freshRoot()
  memorySave(root, { project: 'demo', name: '可读性', description: '带冒号的描述: 测试', body: '正文' })
  const dir = join(root, 'projects', 'demo')
  const file = readdirSync(dir).find((f) => f.endsWith('.md'))
  const text = readFileSync(join(dir, file), 'utf8')
  assert.ok(text.startsWith('---\n'))
  assert.ok(text.includes('name: 可读性'))
  assert.ok(text.includes('"带冒号的描述: 测试"'))
})

test('按名称取记忆时，当前项目找不到会回退到全局', () => {
  const root = freshRoot()
  memorySave(root, { project: 'global', name: '全局规矩', description: '全局可见', body: '内容' })
  const entry = memoryGet(root, '全局规矩', { project: 'some-workspace' })
  assert.ok(entry, '应该能在 global 里找到')
  assert.equal(entry.project, 'global')
})

test('遗忘会按条目真正所属的项目去归档', () => {
  const root = freshRoot()
  memorySave(root, { project: 'global', name: '要忘的', description: '全局可见', body: 'x' })
  assert.equal(memoryForget(root, '要忘的', { project: 'some-workspace' }), true)
  assert.equal(listEntries(root).length, 0)
  assert.equal(listEntries(root, { includeArchived: true }).length, 1)
})
