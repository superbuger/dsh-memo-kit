#!/usr/bin/env node
/**
 * memokit 命令行。只读为主：写入交给插件/agent，命令行负责查看与体检。
 *
 *   memokit stats [--root DIR]
 *   memokit list  [--project NAME]
 *   memokit find  <关键词>
 *   memokit get   <名称>
 *   memokit check [--project NAME]
 *   memokit candidates [文件|-] [--save 1,3]   ← 规则级候选沉淀（不调模型）
 *   memokit pack [--out 文件]                 ← 导出整个记忆库
 *   memokit unpack <文件> [--mode ...]         ← 从导出文件恢复
 *   memokit archive <名称> [--project NAME]
 */

import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  extractCandidates,
  memoryFind,
  memoryForget,
  memoryGet,
  memoryReport,
  memorySave,
  packToFile,
  toMemoryInput,
  uniqueName,
  unpackFromFile,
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

/**
 * 默认根目录必须和插件一致：插件写 <DSH_HOME>/memo，
 * 这里若退回 ~/.dsh-memo，默认跑 stats 会看到一片空。
 */
const dshHome = process.env.DSH_HOME || join(homedir(), '.dsh')
const root = option('root', process.env.DSH_MEMO_ROOT || join(dshHome, 'memo'))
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
    case 'candidates': {
      const source = positional[0]
      let text = ''
      if (source && source !== '-') {
        if (!existsSync(source)) {
          print(`找不到文件：${source}`)
          process.exitCode = 1
          break
        }
        text = readFileSync(source, 'utf8')
      } else if (!process.stdin.isTTY) {
        text = readFileSync(0, 'utf8')
      } else {
        print('用法：memokit candidates <文件|-> [--limit N] [--save 1,3] [--min-score N]')
        print('  例：memokit candidates chat.txt --save 1,3')
        print('      Get-Content chat.txt | memokit candidates -')
        process.exitCode = 1
        break
      }

      const entries = listEntries(root)
      const { candidates, skipped } = extractCandidates(text, {
        entries,
        limit: Number(option('limit', 12)),
        minScore: Number(option('min-score', 3)),
      })
      if (!candidates.length) {
        print('没有值得沉淀的句子。')
        print(`（跳过：噪声 ${skipped.noise} · 太短 ${skipped.short} · 提问 ${skipped.question} · 已记过 ${skipped.duplicate} · 无信号 ${skipped.lowScore}）`)
        break
      }

      print(`候选 ${candidates.length} 条（项目：${project}）：`)
      candidates.forEach((item, index) => {
        print('')
        print(`${index + 1}. [${item.type}] ${item.text}`)
        print(`   ${item.score} 分 · ${item.reasons.join(' / ')}`)
      })
      print('')
      print(`（跳过：噪声 ${skipped.noise} · 太短 ${skipped.short} · 提问 ${skipped.question} · 已记过 ${skipped.duplicate} · 无信号 ${skipped.lowScore}）`)

      const save = option('save', null)
      if (save) {
        const picked = String(save)
          .split(',')
          .map((n) => Number(String(n).trim()))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= candidates.length)
        if (!picked.length) {
          print('--save 没有选中任何候选（编号从 1 开始）')
          process.exitCode = 1
          break
        }
        const scoped = entries.filter((e) => e.project === project)
        const names = new Set(scoped.map((e) => e.name))
        for (const index of picked) {
          const item = candidates[index - 1]
          const name = uniqueName(toMemoryInput(item, { project }).name, names)
          names.add(name)
          memorySave(root, toMemoryInput(item, { project, name }))
          print(`✔ 已保存：${project}/${name}`)
        }
      } else {
        print('')
        print('采纳：加 --save 1,3 保存对应编号（不保存则什么都不写）')
      }
      break
    }
    case 'pack': {
      const out = option('out', join(process.cwd(), `memo-pack-${new Date().toISOString().slice(0, 10)}.json`))
      const r = packToFile(root, out)
      print(`已导出 ${r.entries} 条记忆（其中归档 ${r.archived} 条）`)
      print(`→ ${r.path}`)
      print(`大小 ${(r.bytes / 1024).toFixed(1)} KB`)
      break
    }
    case 'unpack': {
      const file = positional[0]
      if (!file) {
        print('用法：memokit unpack <pack文件> [--mode skip|overwrite|newer] [--dry-run]')
        process.exitCode = 1
        break
      }
      if (!existsSync(file)) {
        print(`找不到文件：${file}`)
        process.exitCode = 1
        break
      }
      const dry = argv.includes('--dry-run')
      const r = unpackFromFile(root, file, { mode: option('mode', 'skip'), dryRun: dry })
      print(`${dry ? '[预演，未写盘] ' : ''}新增 ${r.added} · 覆盖 ${r.overwritten} · 跳过 ${r.skipped} · 无效 ${r.invalid}（mode=${r.mode}）`)
      if (r.skipped && !dry) print('提示：跳过的条目目标库中已存在，需要覆盖请加 --mode overwrite')
      break
    }
    default:
      print('用法：memokit <stats|list|find|get|check|index|candidates|pack|unpack|archive> [参数] [--root DIR] [--project NAME]')
      process.exitCode = 1
  }
} catch (error) {
  print(`出错：${error.message}`)
  process.exitCode = 1
}
