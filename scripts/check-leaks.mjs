#!/usr/bin/env node
/**
 * 发布前的泄漏检查。
 *
 * 起因很具体：测试夹具一开始用的是我本机的真实场景（真实业务名、真实目录、
 * 真实照片文件夹），跑测试是对的，推到公开仓库就是把内部信息一起公开了。
 *
 * 两类规则：
 *   1. 通用规则（写死在代码里）——家目录绝对路径、邮箱、私钥、常见 token 前缀；
 *   2. 私有词表（.leakwords，**不提交**）——一行一个词，大小写不敏感。
 *      把"公司名、业务名、私人项目名"放这里，它在本地拦你，但不会跟着仓库走。
 *
 * 用法：
 *   node scripts/check-leaks.mjs            # 检查所有已跟踪文件
 *   node scripts/check-leaks.mjs --staged   # 只查暂存区（pre-commit 用）
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()

/** 通用规则：这些出现了就是问题，不分项目。 */
const PLACEHOLDER_USER = /[/\\](me|user|users|dev|demo|example|test|someone|yourname|username)\b/i

const RULES = [
  {
    id: 'windows-home',
    re: /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+/i,
    hint: '本机用户目录绝对路径',
    allow: [PLACEHOLDER_USER],
  },
  {
    id: 'posix-home',
    re: /\/(home|Users)\/[A-Za-z0-9._-]+\//,
    hint: '本机用户目录绝对路径',
    allow: [PLACEHOLDER_USER],
  },
  { id: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, hint: '邮箱地址', allow: [/@users\.noreply\.github\.com$/, /@example\.(com|org)$/] },
  { id: 'private-key', re: /BEGIN (RSA|OPENSSH|EC|PGP) PRIVATE KEY/, hint: '私钥' },
  { id: 'github-token', re: /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/, hint: 'GitHub token' },
  { id: 'github-pat', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/, hint: 'GitHub PAT' },
  { id: 'openai-key', re: /\bsk-[A-Za-z0-9]{20,}\b/, hint: 'API key' },
  { id: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/, hint: 'AWS key' },
]

const TEXT_EXT = new Set(['.js', '.mjs', '.cjs', '.ts', '.json', '.md', '.yml', '.yaml', '.txt', '.ps1', '.sh', '.html', '.css'])

function trackedFiles(stagedOnly) {
  const args = stagedOnly ? ['diff', '--cached', '--name-only', '--diff-filter=ACM'] : ['ls-files']
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
}

function loadPrivateWords() {
  const file = join(root, '.leakwords')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

function main() {
  const stagedOnly = process.argv.includes('--staged')
  const words = loadPrivateWords()
  const problems = []

  for (const rel of trackedFiles(stagedOnly)) {
    const ext = rel.slice(rel.lastIndexOf('.'))
    if (!TEXT_EXT.has(ext)) continue

    let text
    try {
      text = readFileSync(join(root, rel), 'utf8')
    } catch {
      continue
    }

    const lines = text.split('\n')
    lines.forEach((line, index) => {
      for (const rule of RULES) {
        const match = rule.re.exec(line)
        if (!match) continue
        if (rule.allow && rule.allow.some((re) => re.test(match[0]))) continue
        problems.push(`${rel}:${index + 1}  [${rule.id}] ${rule.hint} — ${match[0]}`)
      }
      for (const word of words) {
        if (line.toLowerCase().includes(word.toLowerCase())) {
          problems.push(`${rel}:${index + 1}  [private-term] 命中私有词表 — ${word}`)
        }
      }
    })
  }

  if (!problems.length) {
    console.log(`✔ 泄漏检查通过（${words.length} 个私有词，${stagedOnly ? '暂存区' : '全部跟踪文件'}）`)
    return
  }

  console.error(`✖ 发现 ${problems.length} 处可能泄漏：\n`)
  for (const problem of problems.slice(0, 50)) console.error('  ' + problem)
  if (problems.length > 50) console.error(`  …还有 ${problems.length - 50} 处`)
  console.error('\n处理方式：改成合成数据（acme / D:\\Apps\\MyApp 这类），或把该词加进 .leakwords 后修正内容。')
  process.exit(1)
}

main()
