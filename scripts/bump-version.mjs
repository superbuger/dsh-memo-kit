#!/usr/bin/env node
/**
 * 统一升版本：把根包、插件包、以及两处互相引用的版本范围一次性改对。
 *
 * 为什么需要它：0.3.0 发布时只改了根包依赖，忘了同步插件的 peer 范围，
 * 结果 npm 为满足旧 peer 又装了一份旧内核，插件被嵌进子目录、顶层解析不到。
 * 这四个字段必须同时改，靠人记迟早再错一次。
 *
 * 用法：node scripts/bump-version.mjs 0.3.1
 */

import { readFileSync, writeFileSync } from 'node:fs'

const version = process.argv[2]
if (!version || !/^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(version)) {
  console.error('用法：node scripts/bump-version.mjs <x.y.z>')
  process.exit(2)
}

const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
const write = (file, json) => writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`)

const root = read('package.json')
const plug = read('plugin/package.json')

const before = {
  rootVersion: root.version,
  rootDep: root.dependencies?.['dsh-memo-kit-plugin'],
  plugVersion: plug.version,
  plugPeer: plug.peerDependencies?.['dsh-memo-kit'],
}

const range = `^${version}`
root.version = version
root.dependencies = { ...(root.dependencies || {}), 'dsh-memo-kit-plugin': range }
plug.version = version
plug.peerDependencies = { ...(plug.peerDependencies || {}), 'dsh-memo-kit': range }

write('package.json', root)
write('plugin/package.json', plug)

console.log('已更新：')
console.log(`  内核版本      ${before.rootVersion} -> ${root.version}`)
console.log(`  依赖插件      ${before.rootDep} -> ${root.dependencies['dsh-memo-kit-plugin']}`)
console.log(`  插件版本      ${before.plugVersion} -> ${plug.version}`)
console.log(`  插件 peer     ${before.plugPeer} -> ${plug.peerDependencies['dsh-memo-kit']}`)
console.log('')
console.log('下一步：git commit && git tag v' + version + ' && git push origin main v' + version)
