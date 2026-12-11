/**
 * 跨平台路径处理。
 *
 * 三个必须自己处理、不能交给 `path` 的地方：
 *   1. 用户在配置里写 `~`、`%USERPROFILE%`、`$HOME`，Node 不会展开；
 *   2. Windows 上非法字符 + 保留名（CON/NUL/COM1）会让 mkdir 直接失败；
 *   3. macOS 的 APFS 会把中文文件名拆成 NFD，同一份记忆会变成两个文件。
 *
 * @module dsh-memo/paths
 */

import { homedir } from 'node:os'
import { join, resolve, relative, isAbsolute } from 'node:path'

/** Windows 保留设备名，作为文件名会直接失败。 */
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/** 文件名/目录名里不允许出现的字符（含控制字符）。 */
const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g

/**
 * 展开配置里的路径写法。
 * 未知变量原样保留，避免把 `%FOO%` 误删成空串。
 */
export function expandPath(value, { home = homedir(), env = process.env } = {}) {
  if (typeof value !== 'string') return undefined
  let text = value.trim()
  if (!text) return undefined
  text = text.replace(/%([A-Za-z0-9_]+)%/g, (match, name) =>
    typeof env[name] === 'string' ? env[name] : match,
  )
  text = text.replace(/\$\{([A-Za-z0-9_]+)\}|\$([A-Za-z0-9_]+)/g, (match, braced, plain) => {
    const name = braced ?? plain
    return typeof env[name] === 'string' ? env[name] : match
  })
  if (text === '~') return home
  if (text.startsWith('~/') || text.startsWith('~\\')) return join(home, text.slice(2))
  return text
}

/**
 * 把任意字符串变成安全的单层文件名。
 *
 * 规则顺序有讲究：先 NFC 归一（否则 macOS 上同一个中文名会生成两个文件），
 * 再替换非法字符，最后削掉首尾的点和空格——Windows 不允许以点或空格结尾。
 */
export function sanitizeSegment(input, fallback = 'untitled') {
  let text = String(input ?? '').normalize('NFC').trim()
  if (!text) return fallback
  text = text.replace(ILLEGAL, '-')
  text = text.replace(/\s+/g, ' ')
  text = text.replace(/^[. ]+/, '').replace(/[. ]+$/, '')
  if (!text) return fallback
  if (RESERVED.test(text)) text = `_${text}`
  if (text.length > 80) text = text.slice(0, 80)
  return text
}

/** 判断 target 是否落在 dir 内（防止 `../..` 逃逸）。 */
export function isInside(dir, target) {
  const rel = relative(resolve(dir), resolve(target))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}
