/**
 * dsh-memo-kit —— DeepSeek Harness 插件外壳。
 *
 * 只做三件事，逻辑全在 ../src 里：
 *   1. 把记忆索引挂到 systemPrompt 上（常驻、动态、按项目）；
 *   2. 在 agent/pre-step 里按用户这句话召回，注入一条 <memory-recall>；
 *   3. 注册 memory_save / memory_find / memory_get / memory_forget 四个工具。
 *
 * 刻意不做的事：不做设置页（无 Typert Remote）、不做定时整理、不做人格。
 * 少一层 UI 就少一层和宿主版本的耦合。
 */

import { basename, join } from 'node:path'
import { homedir } from 'node:os'
import { appendFileSync } from 'node:fs'

/**
 * 内核从哪来，分两种情况：
 *   - 发布后：插件被装在 node_modules 里，`dsh-memo-kit` 是 peer 依赖，能正常解析；
 *   - 仓库内：CI 与全新克隆没有 node_modules，解析失败就退回相对路径 ../src。
 *
 * 用动态 import + 回退，是为了让「仓库里跑测试」和「npm 装好之后运行」共用同一份代码。
 */
const kernel = await import('dsh-memo-kit').catch(() => import('../src/index.js'))
const {
  ensureStore,
  listEntries,
  loadState,
  renderIndex,
  renderRecall,
  saveState,
  search,
  memoryGet,
  memorySave,
  memoryForget,
  GLOBAL_PROJECT,
  entryId,
} = kernel

export const name = 'dsh-memo-kit'

/**
 * 声明依赖的两个服务，Cordis 会等它们都就绪再调用 apply。
 *
 * 这里踩过一次坑：把 tools 留到 apply 里 `ctx.get('tools')` 现取，
 * 拿到的是 undefined——服务是分层激活的，插件先于 tools 服务启动，
 * 结果索引能用、工具全丢。写进 inject 才是正确的时序。
 */
export const inject = ['systemPrompt', 'tools']

const INDEX_TTL_MS = 2000
const STATE_TTL_MS = 30_000
const FLUSH_DELAY_MS = 5000

/**
 * 把会话工作目录映射成项目名；拿不到就当全局。
 *
 * 先把反斜杠统一成正斜杠再取 basename。原因：POSIX 的 path.basename 不把
 * `\` 当分隔符，`D:\Projects\acme` 会整串返回；而 Windows 两种都认。
 * 不统一的话，同一份代码在 Windows 上对、在 Linux 上错。
 */
export function projectOf(cwd) {
  if (!cwd || typeof cwd !== 'string') return GLOBAL_PROJECT
  const normalized = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  const base = basename(normalized)
  if (!base) return GLOBAL_PROJECT
  return base
}

/** 从 pre-step 的消息数组里取出用户这句话。 */
export function userTextOf(messages) {
  const parts = []
  for (const message of messages || []) {
    if (message?.source?.kind !== 'user') continue
    for (const block of message.content || []) {
      if (block?.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    }
  }
  return parts.join('\n')
}

/** 工具返回值的 schema：宿主只认这一层。 */
const TEXT_SCHEMA = {
  type: 'object',
  properties: { text: { type: 'string' } },
  required: ['text'],
  additionalProperties: false,
}

export function apply(ctx, config = {}) {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  const root = typeof config.root === 'string' && config.root.trim() ? config.root.trim() : join(home, 'memo')
  const maxItems = Number(config.maxItems) || 24
  const maxChars = Number(config.maxChars) || 1600
  const recallTopK = Number(config.recallTopK) || 4
  const recallMaxChars = Number(config.recallMaxChars) || 700
  const minRelevance = Number(config.minRelevance) || 0.35

  // 激活时就把库建好：之后每轮只读不建，避免把 mkdir 混进请求热路径。
  try {
    ensureStore(root)
  } catch {
    /* 目录建不出来时仍允许插件运行，读写会在真正调用时报错 */
  }

  // 排障用：记忆不生效时，最先要回答的是"插件到底加载了没有、注册了什么"。
  const debug = config.debug === true
  const log = (message) => {
    if (!debug) return
    try {
      appendFileSync(join(root, '.meta', 'boot.log'), `${new Date().toISOString()} ${message}\n`, 'utf8')
    } catch {
      /* 诊断日志写不进去不该影响主流程 */
    }
  }
  log(`activated root=${root}`)

  // 每轮都要算索引，不能每次都扫盘：2 秒内复用，写入时主动失效。
  let cache = { at: 0, entries: [] }
  const entries = () => {
    const now = Date.now()
    if (now - cache.at > INDEX_TTL_MS) cache = { at: now, entries: listEntries(root) }
    return cache.entries
  }
  const invalidate = () => {
    cache = { at: 0, entries: [] }
  }

  // 召回次数要记，但不必每步都落盘：攒 5 秒再写一次。
  let state = null
  let stateAt = 0
  let dirty = false
  let flushTimer = null
  const stateNow = () => {
    if (!state || Date.now() - stateAt > STATE_TTL_MS) {
      state = loadState(root)
      stateAt = Date.now()
    }
    return state
  }
  const scheduleFlush = () => {
    if (flushTimer) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      if (!dirty) return
      dirty = false
      try {
        saveState(root, state || loadState(root))
      } catch {
        /* 状态写失败不该影响对话 */
      }
    }, FLUSH_DELAY_MS)
    if (typeof flushTimer.unref === 'function') flushTimer.unref()
  }

  /* ---------------- 1. 索引常驻 ---------------- */
  try {
    const systemPrompt = ctx.get('systemPrompt')
    if (systemPrompt && typeof systemPrompt.section === 'function') {
      systemPrompt.section({
        name: 'dsh-memo',
        order: 90,
        text: (context) => {
          try {
            const cwd = context?.agent?.session?.header?.cwd || ''
            return renderIndex(entries(), { project: projectOf(cwd), maxItems, maxChars }).text
          } catch {
            // 记忆读失败时宁可不注入，也不让整轮装配失败
            return ''
          }
        },
      })
      log('index section registered')
    }
  } catch {
    /* 宿主没有 systemPrompt 服务时静默降级 */
  }

  /* ---------------- 2. 每轮召回 ---------------- */
  const seen = new WeakMap()

  ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (!decision || decision.kind === 'reject') return decision
    try {
      const query = userTextOf(payload?.messages).trim().slice(0, 400)
      if (query.length < 2) return decision

      const agent = payload?.agent
      const project = projectOf(agent?.session?.header?.cwd)
      const hits = search(entries(), query, {
        limit: recallTopK + 2,
        project,
        state: stateNow(),
        minRelevance,
      })
      if (!hits.length) return decision

      let bag = seen.get(agent)
      if (!bag) {
        bag = new Set()
        seen.set(agent, bag)
      }
      // 同一会话里同一条记忆只提醒一次，否则每轮都在重复同样三行
      const fresh = hits.filter((hit) => !bag.has(entryId(hit.entry))).slice(0, recallTopK)
      if (!fresh.length) return decision

      const { text } = renderRecall(fresh, { maxChars: recallMaxChars })
      if (!text) return decision

      const { createUserMessage } = await import('@deepseek-ai/dsh-llm')
      const message = createUserMessage({
        content: [{ type: 'text', text }],
        source: { kind: 'memory-recall', form: 'instructions' },
      })

      if (bag.size > 400) bag.clear()
      const snapshot = stateNow()
      for (const hit of fresh) {
        bag.add(entryId(hit.entry))
        const key = entryId(hit.entry)
        const prev = snapshot.usage[key] || { recalls: 0 }
        snapshot.usage[key] = { recalls: prev.recalls + 1, lastRecalledAt: Date.now(), kind: 'injection' }
      }
      dirty = true
      scheduleFlush()

      return { ...decision, messages: [...decision.messages, message] }
    } catch {
      // 召回是增强，不是必需：任何异常都退回未经修改的 decision
      return decision
    }
  })
  log('pre-step listener registered')

  /* ---------------- 3. 工具 ---------------- */
  //
  // 这里刻意不 import('@deepseek-ai/dsh-tools')：插件装在 profile 的
  // node_modules 下（或 link 到仓库目录），从那个位置解析不到宿主内部的包，
  // 动态 import 会静默失败、工具一个都不出现（实测踩过）。
  // tools.register() 收的就是一个普通对象，自己拼出来，少一层对宿主内部
  // 模块布局的依赖。
  const projectOfExec = (exec, explicit) => {
    if (typeof explicit === 'string' && explicit.trim()) return explicit.trim()
    return projectOf(exec?.agent?.session?.header?.cwd)
  }

  const textTool = (toolName, description, properties, required, run) => ({
    name: toolName,
    description,
    parameters: { type: 'object', properties, required, additionalProperties: false },
    output: {
      schema: TEXT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }],
    },
    execute: run,
  })

  try {
    const tools = ctx.get('tools')
    if (!tools || typeof tools.register !== 'function') {
      log('tools unavailable: no tools service')
    } else {
      const register = (definition) => {
        const existing = typeof tools.get === 'function' ? tools.get(definition.name) : undefined
        if (existing) {
          log(`tool skipped (already registered): ${definition.name}`)
          return
        }
        tools.register(definition)
        log(`tool registered: ${definition.name}`)
      }

      register(
        textTool(
          'memory_save',
          '保存一条跨会话长期记忆（同项目同名即更新）。只在出现"以后还会用到"的事实时调用：用户偏好、纠正与反馈、可复用结论、项目约定、环境路径。一条只讲一件事，先结论后证据。不要保存临时进度、密码、以及当前对话里已有的事实。',
          {
            name: { type: 'string', description: '短标题，项目内唯一，≤80 字' },
            description: { type: 'string', description: '一句话摘要，会进常驻索引' },
            type: {
              type: 'string',
              enum: ['user', 'feedback', 'reference', 'project', 'other'],
              description: 'user=身份与偏好；feedback=纠正与反馈；reference=技术参考；project=项目约定；other=其他',
            },
            body: { type: 'string', description: '正文：先结论，再证据（路径/命令/报错原文）' },
            project: { type: 'string', description: '项目名；省略则用当前工作区目录名；global 表示全局' },
            tags: { type: 'string', description: '逗号分隔的标签' },
            pinned: { type: 'boolean', description: '置顶：永不自动归档，索引优先' },
            reason: { type: 'string', description: '本次修改的原因，会写进修订记录' },
          },
          ['name', 'description', 'type', 'body'],
          async (args, exec) => {
            const entry = memorySave(root, {
              project: projectOfExec(exec, args.project),
              name: args.name,
              description: args.description,
              type: args.type,
              body: args.body,
              tags: String(args.tags || '')
                .split(/[,，\s]+/)
                .filter(Boolean),
              pinned: Boolean(args.pinned),
              reason: args.reason || 'agent update',
            })
            invalidate()
            return { text: `已保存：${entry.project}/${entry.name}（第 ${entry.revisionCount} 次修订）` }
          },
        ),
      )

      register(
        textTool(
          'memory_find',
          '按关键词检索长期记忆（正文与摘要都搜）。需要回忆"以前说过的某件事"时用。',
          {
            query: { type: 'string', description: '关键词，中文可以直接写' },
            limit: { type: 'number', description: '返回条数，默认 8' },
            project: { type: 'string', description: '限定项目；省略则用当前工作区的项目' },
          },
          ['query'],
          async (args, exec) => {
            const hits = search(entries(), args.query, {
              limit: Math.min(Math.max(Number(args.limit) || 8, 1), 20),
              project: projectOfExec(exec, args.project),
              state: stateNow(),
              minRelevance: 0,
            })
            if (!hits.length) return { text: '没有匹配的记忆。' }
            return {
              text: hits
                .map((hit) => `${hit.entry.project}/${hit.entry.name} — ${hit.entry.description}`)
                .join('\n'),
            }
          },
        ),
      )

      register(
        textTool(
          'memory_get',
          '按名称取一条记忆的正文。索引里的摘要不够用时才调用。',
          {
            name: { type: 'string', description: '记忆名称' },
            project: { type: 'string', description: '所属项目；省略则用当前工作区的项目' },
          },
          ['name'],
          async (args, exec) => {
            const entry = memoryGet(root, args.name, { project: projectOfExec(exec, args.project) })
            if (!entry) return { text: `没有这条记忆：${args.name}` }
            return { text: `${entry.name}\n${entry.description}\n\n${entry.body}` }
          },
        ),
      )

      register(
        textTool(
          'memory_forget',
          '让一条记忆失效。默认归档（可恢复），只有用户明确说"彻底删掉"时才用 hard。',
          {
            name: { type: 'string', description: '记忆名称' },
            hard: { type: 'boolean', description: 'true 表示永久删除，不可恢复' },
            project: { type: 'string', description: '所属项目' },
          },
          ['name'],
          async (args, exec) => {
            const project = projectOfExec(exec, args.project)
            const done = memoryForget(root, args.name, { project, hard: Boolean(args.hard) })
            invalidate()
            return {
              text: done
                ? `已${args.hard ? '删除' : '归档'}：${project}/${args.name}`
                : `没有这条记忆：${args.name}`,
            }
          },
        ),
      )
    }
  } catch (error) {
    log(`tools failed: ${error && error.message ? error.message : error}`)
  }

  ctx.effect(() => () => {
    if (flushTimer) clearTimeout(flushTimer)
    if (dirty && state) {
      try {
        saveState(root, state)
      } catch {
        /* 卸载时的尽力而为 */
      }
    }
  })
}
