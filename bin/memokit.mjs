#!/usr/bin/env node
/**
 * memokit 命令行。只读为主：写入交给插件/agent，命令行负责查看与体检。
 *
 *   memokit stats [--root DIR]
 *   memokit list  [--project NAME]
 *   memokit find  <关键词>
 *   memokit get   <名称>
 *   memokit check [--project NAME]
 *   memokit archive <名称> [--project NAME]
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  memoryFind,
  memoryForget,
  memoryGet,
  memoryReport,
  listEntries,
  loadState,
  oneLine,
  renderIndex,
} from '../src/index.js'

const argv = process.argv.slice(2)
const command = argv[0] || 'stats'

function option(name, fallback) {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? fallback : argv[at + 1]
}

const root = option('root', process.env.DSH_MEMO_ROOT || join(homedir(), '.dsh-memo'))
const explicitProject = option('project', null)

/**
 * 不给 --project 时，以"最近更新过的那条记忆所在的项目"为视角。
 * 比默认 global 好：直接跑 `memokit stats` 不会看到一片零。
 */
function resolveProject() {
  if (explicitProject) return explicitProject
  const entries = listEntries(root)
  if (!entries.length) return 'global'
  return entries.sort((a, b) => b.updatedAt - a.updatedAt)[0].project
}

const project = resolveProject()
const positional = argv.slice(1).filter((arg, i, all) => {
  if (arg.startsWith('--')) return false
  if (i > 0 && all[i - 1].startsWith('--')) return false
  return true
})

function print(text) {
  process.stdout.write(`${text}\n`)
}

try {
  switch (command) {
    case 'stats': {
      const report = memoryReport(root, { project })
      print(`记忆库：${root}`)
      print(report.line)
      break
    }
    case 'list': {
      const entries = listEntries(root)
      const scoped = project === 'global' ? entries : entries.filter((e) => e.project === project)
      if (!scoped.length) {
        print('（空）')
        break
      }
      for (const entry of scoped.sort((a, b) => b.updatedAt - a.updatedAt)) {
        print(`${entry.project.padEnd(12)} ${oneLine(entry)}`)
      }
      break
    }
    case 'find': {
      const query = positional.join(' ')
      if (!query) {
        print('用法：memokit find <关键词>')
        process.exitCode = 1
        break
      }
      const hits = memoryFind(root, query, { project, limit: 10 })
      if (!hits.length) {
        print('没有匹配的记忆')
        break
      }
      for (const hit of hits) {
        print(`${hit.score.toFixed(2)}  ${hit.entry.project}/${hit.entry.name} — ${hit.entry.description}`)
      }
      break
    }
    case 'get': {
      const name = positional.join(' ')
      const entry = memoryGet(root, name, { project })
      if (!entry) {
        print(`找不到：${name}`)
        process.exitCode = 1
        break
      }
      print(`# ${entry.name}`)
      print(`类型：${entry.type} · 项目：${entry.project} · 更新：${new Date(entry.updatedAt).toLocaleString()}`)
      if (entry.tags.length) print(`标签：${entry.tags.join(', ')}`)
      print('')
      print(entry.body)
      break
    }
    case 'check': {
      const report = memoryReport(root, { project })
      print(report.line)
      if (report.conflicts.length) {
        print('\n待裁决冲突：')
        for (const item of report.conflicts) {
          print(`  [${item.kind}] ${item.a.project}/${item.a.name} ↔ ${item.b.project}/${item.b.name}  (${item.detail})`)
        }
      }
      if (report.duplicates.length) {
        print('\n重复候选：')
        for (const item of report.duplicates) {
          print(`  ${item.a.name} ↔ ${item.b.name}  ${(item.similarity * 100).toFixed(0)}%`)
        }
      }
      if (report.cold.length) {
        print('\n最冷条目：')
        for (const item of report.cold.slice(0, 5)) {
          print(`  ${item.entry.project}/${item.entry.name}  ${item.idleDays} 天未召回`)
        }
      }
      break
    }
    case 'archive': {
      const name = positional.join(' ')
      if (!name) {
        print('用法：memokit archive <名称>')
        process.exitCode = 1
        break
      }
      print(memoryForget(root, name, { project }) ? `已归档：${name}` : `找不到：${name}`)
      break
    }
    case 'index': {
      const entries = listEntries(root)
      const budget = renderIndex(entries, { project })
      print(budget.text)
      print('')
      print(`— ${budget.chars} 字符 ≈ ${budget.estTokens} token，共 ${budget.items} 条`)
      break
    }
    default:
      print('用法：memokit <stats|list|find|get|check|index|archive> [参数] [--root DIR] [--project NAME]')
      process.exitCode = 1
  }
} catch (error) {
  print(`出错：${error.message}`)
  process.exitCode = 1
}
