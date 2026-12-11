import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  extractCandidates,
  suggestName,
  toMemoryInput,
  uniqueName,
} from '../src/candidates.js'

const CONVERSATION = [
  '你好，帮我看看这个脚本。',
  '以后装软件都默认装 D 盘，不许装 C 盘。',
  '这个功能怎么实现比较好？',
  '价格定 800 元，别改。',
  '我们决定用 BladeX 框架来做内部系统。',
  '```bash',
  'npm install foo',
  '```',
].join('\n')

test('能从一段对话里挑出长期指令', () => {
  const { candidates } = extractCandidates(CONVERSATION)
  const texts = candidates.map((c) => c.text)
  assert.ok(
    texts.some((t) => t.includes('装 D 盘')),
    `应当挑出「装 D 盘」那条，实际：${texts.join(' | ')}`,
  )
})

test('提问的句子不会被当成记忆', () => {
  const { candidates, skipped } = extractCandidates(CONVERSATION)
  assert.ok(!candidates.some((c) => c.text.includes('怎么实现')))
  assert.ok(skipped.question > 0)
})

test('代码块与命令行被当成噪声跳过', () => {
  const { candidates, skipped } = extractCandidates(CONVERSATION)
  assert.ok(!candidates.some((c) => c.text.includes('npm install')))
  assert.ok(skipped.noise > 0)
})

test('过短的句子不算候选', () => {
  const { candidates } = extractCandidates('好的。收到。可以。')
  assert.equal(candidates.length, 0)
})

test('决策类句子被识别为 project 类型', () => {
  const { candidates } = extractCandidates(CONVERSATION)
  const decision = candidates.find((c) => c.text.includes('BladeX'))
  assert.ok(decision, '应当挑出框架决策那条')
  assert.equal(decision.type, 'project')
})

test('禁止类句子被识别为 feedback 类型', () => {
  const { candidates } = extractCandidates(CONVERSATION)
  const rule = candidates.find((c) => c.text.includes('不许装 C 盘'))
  assert.ok(rule)
  assert.equal(rule.type, 'feedback')
  assert.ok(rule.reasons.includes('禁止'))
})

test('已经记过的内容会被跳过', () => {
  const entries = [{ name: '装软件规矩', description: '软件默认装 D 盘，不许装 C 盘', body: '安装软件默认装 D 盘；不许默认装 C 盘。' }]
  const { candidates, skipped } = extractCandidates(CONVERSATION, { entries })
  assert.ok(!candidates.some((c) => c.text.includes('装 D 盘')))
  assert.ok(skipped.duplicate > 0)
})

test('候选之间近似的只保留一条', () => {
  const text = [
    '以后装软件都默认装 D 盘，不许装 C 盘。',
    '以后装软件都默认装 D 盘，不许装 C 盘！',
  ].join('\n')
  const { candidates } = extractCandidates(text)
  assert.equal(candidates.length, 1)
})

test('结果受 limit 限制', () => {
  const text = [
    '以后装软件都装 D 盘。',
    '价格定 800 元。',
    '我的电话是 123。',
    '我们决定用新框架。',
    '每次都要先备份。',
  ].join('\n')
  const { candidates } = extractCandidates(text, { limit: 2 })
  assert.equal(candidates.length, 2)
})

test('suggestName 去掉标点并截断', () => {
  const name = suggestName('以后装软件都默认装 D 盘，不许装 C 盘。')
  assert.ok(name.length <= 17)
  assert.ok(!name.includes('，'))
})

test('toMemoryInput 产出可直接落库的字段', () => {
  const input = toMemoryInput(
    { text: '以后装软件都默认装 D 盘，不许装 C 盘。', type: 'feedback' },
    { project: 'acme' },
  )
  assert.equal(input.project, 'acme')
  assert.equal(input.type, 'feedback')
  assert.ok(input.name.length > 0)
  assert.ok(input.body.includes('D 盘'))
  assert.deepEqual(input.tags, ['candidate'])
})

test('uniqueName 遇到重名时补序号', () => {
  const existing = new Set(['装软件规矩'])
  assert.equal(uniqueName('装软件规矩', existing), '装软件规矩 (2)')
  assert.equal(uniqueName('新名字', existing), '新名字')
})
