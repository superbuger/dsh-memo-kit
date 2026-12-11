# 参与

感谢你有兴趣。这个项目很小，改动门槛也低——没有构建步骤，没有运行时依赖。

## 本地开发

```bash
git clone <repo>
cd dsh-memo-kit
node --test          # Node >= 22.19，不需要 npm install
```

## 目录

| 路径 | 职责 |
|---|---|
| `src/schema.js` | 记忆格式：frontmatter 子集、正文与修订记录的分离 |
| `src/store.js` | 原子写、项目锁、归档、状态 |
| `src/recall.js` | 中文 bigram + IDF + 时间衰减的打分 |
| `src/curate.js` | 重复 / 冲突 / 冷条目判定（只判定，不改写） |
| `src/render.js` | 索引与召回的注入渲染，按行裁预算 |
| `src/paths.js` | 跨平台路径、Windows 保留名、NFC |
| `plugin/` | DSH 插件外壳 |
| `bin/memokit.mjs` | 命令行 |

## 两条硬规矩

改动前请先读这两条，它们都是踩过坑之后写下来的：

1. **`inject` 必须同时声明 `systemPrompt` 和 `tools`。** Cordis 的服务分层激活，插件先于 tools 服务启动；在 `apply` 里现取 `ctx.get('tools')` 拿到的是 `undefined`，表现是索引正常、工具全丢。
2. **不要 `import('@deepseek-ai/dsh-tools')`。** 插件装在 profile 的 `node_modules` 下或 link 到仓库目录，从那里解析不到宿主内部的包，动态 import 会静默失败。`tools.register()` 收的是普通对象，直接拼。

还有一条开发期的：改 `src/` 之后**必须完全重启 DSH**。HMR 只重载插件入口，插件 import 的 `../src/*.js` 走 ESM 缓存。

## 在真机上试

```powershell
cmd /c mklink /J "%USERPROFILE%\.dsh\profiles\<profile>\node_modules\dsh-memo-kit-plugin" "<repo>\plugin"
```

然后在 profile 的 `cordis.patch.yml` 加：

```yaml
- insert:
    - id: dsh-memo-kit
      name: dsh-memo-kit-plugin
      config:
        debug: true
```

`debug: true` 会把加载过程写进 `<记忆库>/.meta/boot.log`，能直接看到"插件到底加载了没有、注册了几个工具"。

## 发布纪律：不要把你的电脑也提交上去

这是本项目真实踩过的坑：测试夹具一开始用的是开发者本机的真实场景——真实业务名、真实目录、真实照片文件夹。测试跑得好好的，推到公开仓库等于把内部信息一起公开了。

**规矩只有一条：仓库里的一切都必须是合成数据。**

| 不要写 | 改成 |
|---|---|
| 真实公司名 / 业务名 | `acme`、`demo`、`示例公司` |
| `C:\Users\你的名字\...` | `C:\Users\me\...` 或 `D:\Apps\MyApp` |
| 真实的项目目录 | `D:\Projects\acme` |
| 真实的价格、客户名、地址 | 随便编一个 |

### 三道闸

1. **本地预检**：`node scripts/check-leaks.mjs`

   通用规则查家目录绝对路径、邮箱、私钥、常见 token 前缀；另外读 `.leakwords`（**不提交**，一行一个词，大小写不敏感）查你自己的私有词。

2. **提交前钩子**（可选，一次配置长期有效）：

   ```bash
   git config core.hooksPath .githooks
   ```

   之后每次 `git commit` 都会先跑暂存区检查。

3. **CI**：每次 push 和 PR 都会跑一遍，不过就红。

### 私有词表怎么用

在仓库根目录建 `.leakwords`：

```
acme科技
my-internal-project
张三
```

它在 `.gitignore` 里，不会跟着仓库走——**它保护你，但它自己也不能被提交**。

## 提交

- 一个提交做一件事，信息用中文或英文都行，但要说清"为什么"。
- 改动行为请带上测试；测试用 `node:test`，不引第三方断言库。
- 涉及格式的改动（frontmatter、修订记录标记）要考虑向后兼容：已有的记忆文件不能被读坏。

## 报问题

带上这几样会省很多来回：

- 操作系统 + Node 版本
- `memokit stats` 的输出
- `<记忆库>/.meta/boot.log` 的最后 20 行（`debug: true` 时才有）
