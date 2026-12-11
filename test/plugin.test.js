import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { memorySave } from '../src/index.js'
import { apply, projectOf, userTextOf } from '../plugin/index.js'

function freshRoot() {
  return mkdtempSync(join(tmpdir(), 'dsh-memo-plugin-'))
}

/** 最小可用的假 ctx：只实现插件真正用到的三个方法。 */
function fakeCtx() {
  const captured = { section: null, handlers: {}, effects: [] }
  const ctx = {
    get(name) {
      if (name === 'systemPrompt') {
        return { section: (definition) => { captured.section = definition } }
      }
      return undefined
    },
    on(event, handler) {
      captured.handlers[event] = handler
    },
    effect(factory) {
      captured.effects.push(factory())
    },
  }
  return { ctx, captured }
}

test('项目名从工作目录推导，取不到就归全局', () => {
  assert.equal(projectOf('D:\\Projects\\acme'), 'acme')
  assert.equal(projectOf('D:\\Projects\\acme\\'), 'acme')
  assert.equal(projectOf('/home/me/work/dsh-memo'), 'dsh-memo')
  assert.equal(projectOf(''), 'global')
  assert.equal(projectOf(undefined), 'global')
})

test('只从用户消息里取文本，跳过工具与系统消息', () => {
  const messages = [
    { source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] },
    { source: { kind: 'tool' }, content: [{ type: 'text', text: '不该出现' }] },
    { source: { kind: 'user' }, content: [{ type: 'text', text: '第二句' }] },
  ]
  assert.equal(userTextOf(messages), '你好\n第二句')
})

test('插件挂载后，索引按当前工作区渲染出来', () => {
  const root = freshRoot()
  memorySave(root, {
    project: 'acme',
    name: '装软件规矩',
    description: '软件默认装 D 盘，不许装 C 盘',
    type: 'feedback',
    body: '安装软件默认装 D 盘。',
  })

  const { ctx, captured } = fakeCtx()
  apply(ctx, { root })

  assert.ok(captured.section, '应该注册 systemPrompt 分区')
  assert.equal(captured.section.name, 'dsh-memo')

  const text = captured.section.text({
    agent: { session: { header: { cwd: 'D:\\Projects\\acme' } } },
  })
  assert.ok(text.includes('装软件规矩'))
  assert.ok(text.includes('软件默认装 D 盘'))

  // 换一个工作区，索引里不该出现别人的项目记忆
  const other = captured.section.text({
    agent: { session: { header: { cwd: 'D:\\Projects\\another' } } },
  })
  assert.ok(!other.includes('装软件规矩'))
})

test('没有 systemPrompt 服务时静默降级，不抛错', () => {
  const root = freshRoot()
  const ctx = { get: () => undefined, on: () => {}, effect: () => {} }
  assert.doesNotThrow(() => apply(ctx, { root }))
})

test('read 失败也不让整轮装配失败', () => {
  const { ctx, captured } = fakeCtx()
  apply(ctx, { root: join(tmpdir(), 'definitely-not-a-store-' + Date.now()) })
  const text = captured.section.text({ agent: { session: { header: { cwd: 'D:\\x' } } } })
  assert.equal(text, '')
})

test('注册了 agent/pre-step 监听器，且无记忆时原样返回 decision', async () => {
  const root = freshRoot()
  const { ctx, captured } = fakeCtx()
  apply(ctx, { root })

  const handler = captured.handlers['agent/pre-step']
  assert.equal(typeof handler, 'function')

  const decision = { kind: 'step', messages: [] }
  const payload = {
    agent: { session: { header: { cwd: 'D:\\Projects\\acme' } } },
    messages: [{ source: { kind: 'user' }, content: [{ type: 'text', text: '今天天气怎么样' }] }],
  }
  const result = await handler(payload, async () => decision)
  assert.deepEqual(result, decision, '没有命中时应原样返回')
})
