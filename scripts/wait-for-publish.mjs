#!/usr/bin/env node
/**
 * 等待某个版本真正出现在 npm registry 上。
 *
 * 为什么需要它：`npm publish` 打印成功后，版本可能还在 registry 的传播过程中
 * （实测约 80 秒，参见 npm/cli#9889）。此时立刻发布「依赖它的下一个包」，
 * 用户装到的就会是一个依赖还不存在的包。
 *
 * 用法：node scripts/wait-for-publish.mjs <package> <version>
 * 退出码：0 已上线 / 1 超时 / 2 参数错误
 *
 * 注意：这里刻意不用 process.exit()——在 Windows 上边关闭 fetch 句柄边强退，
 * 会触发 libuv 的 async.c 断言（0xC0000409）。改为设置 exitCode 后自然退出。
 */

const [pkg, version] = process.argv.slice(2)

if (!pkg || !version) {
  console.error('用法：node scripts/wait-for-publish.mjs <package> <version>')
  process.exitCode = 2
} else {
  await main(pkg, version)
}

async function main(name, want) {
  const registry = 'https://registry.npmjs.org'
  const deadline = Date.now() + 300_000
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const started = Date.now()

  async function isListed() {
    try {
      const res = await fetch(`${registry}/${name}`, {
        headers: { accept: 'application/vnd.npm.install-v1+json', connection: 'close' },
      })
      if (!res.ok) {
        await res.body?.cancel()
        return false
      }
      const body = await res.json()
      return Boolean(body.versions && body.versions[want])
    } catch {
      return false
    }
  }

  for (let attempt = 1; ; attempt += 1) {
    if (await isListed()) {
      console.log(`✔ ${name}@${want} 已上线（等待 ${Math.round((Date.now() - started) / 1000)}s）`)
      process.exitCode = 0
      return
    }
    if (Date.now() > deadline) {
      console.error(`✖ 超时：${name}@${want} 在 5 分钟内没有出现在 registry 上`)
      process.exitCode = 1
      return
    }
    console.log(`… ${name}@${want} 尚未上线（第 ${attempt} 次），等 15s`)
    await sleep(15_000)
  }
}
