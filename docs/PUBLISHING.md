# 发布清单

按顺序执行。每一步都标注了**谁来执行**，因为其中两步需要账号或人工确认。

## 当前状态

| 项 | 状态 |
|---|---|
| 文档 `docs/COMPARISON.md` | ✅ 已就绪 |
| 脱敏检查 `node scripts/check-leaks.mjs` | ✅ 通过（9 个私有词，全部跟踪文件） |
| npm 打包自检 | ✅ 通过（14 个文件 / 27.7 kB） |
| 市场投稿文件 | ✅ 已写好，见 `contrib/awesome-dsh-plugin.yml` |
| `dsh.bundle` manifest | ❌ **未完成**，见下方「阻塞项」 |
| 仓库创建满 1 天 | ⏳ 2026-12-11 建仓，最早 2026-12-12 可投稿 |
| npm 发布 | ⏳ 需要账号 |

---

## 第 0 步：可选的真机安装验证

在提交前，先确认插件能从干净 profile 装上：

```bash
dsh plugin --profile memo-test add ./plugin
```

通过标准：`~/.dsh/profiles/memo-test/` 下出现插件条目，重启后索引能注入、四个工具可见。

---

## 第 1 步：发布 npm（需要你的账号）

```bash
npm login
npm publish --access public
```

发布后**不要只看 `npm publish` 的提示**。官方投稿指南记录了两个坑：

1. 新包名首次发布可能只留下 `0.0.0-stage` 占位包；
2. 版本已登记但 tarball 几分钟内返回 `Not found`。

判定标准是产物，不是提示：

```bash
curl -s https://registry.npmjs.org/dsh-memo-kit | head -c 400
```

确认 `dist-tags.latest` 等于你发布的版本，且 `dist.tarball` 能下载。

> 另外：`dsh plugin add` **不会安装 24 小时内发布的版本**（pnpm 会静默回落到满 24 小时的最新版）。要立刻试用，写明确版本号：`dsh plugin add dsh-memo-kit@0.1.0`。

---

## 第 2 步：提交插件市场（需要你的 GitHub 账号）

前置条件：

- [ ] 仓库创建满 1 天（2026-12-11 建仓 → 最早 **2026-12-12**）
- [ ] 仓库有 `dsh-plugin` topic
- [ ] 仓库 `package.json` 声明 `dsh.bundle`（见阻塞项）

操作：fork [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，把 `contrib/awesome-dsh-plugin.yml` 的内容放到：

```
data/plugins/superbuger__dsh-memo-kit.yml
```

文件名必须与 `url` 推出的 slug 一致，否则 CI 直接红叉。提 PR 时**只加这一个文件**，不要动生成的 README。

---

## 第 3 步：面板与自动沉淀（后续版本）

见 `docs/COMPARISON.md` 的「路线图」。这两项是把「内核」变成「产品」的关键，也是目前落后头部插件的主要原因：

1. 最小设置面板：记忆列表 + 注入预算条 + 体检三清单可点击
2. 会话结束的规则级候选沉淀：不调 LLM，只把未落库的高价值句子列成候选供一键采纳

---

## 阻塞项：`dsh.bundle` 与包结构冲突

市场 CI 要求仓库根 `package.json` 声明：

```jsonc
"dsh": {
  "manifestVersion": 1,
  "bundle": { "patch": "./cordis.patch.yml" }
}
```

问题在于当前是**双包结构**：

- 根包 `dsh-memo-kit` 是内核（`main: src/index.js`）
- `plugin/` 是插件外壳，包名 `dsh-memo-kit-plugin`，且 `import` 的是 `../src/index.js`

于是 patch 里 `name: dsh-memo-kit-plugin` 在**只安装根包**时解析不到；而单独发布 `plugin/` 也不行——它会 `import` 到包外的 `../src`。

两个可选方案：

### 方案 A：发布两个包，插件包依赖内核包

- `plugin/index.js` 的 import 从 `../src/index.js` 改为 `'dsh-memo-kit'`
- `plugin/package.json` 增加 `"dependencies": { "dsh-memo-kit": "^0.1.0" }`
- 先后发布 `dsh-memo-kit`，再发布 `dsh-memo-kit-plugin`
- 市场条目指向 `plugin` 子目录（monorepo 写法）

代价：两次发布；本地手工挂载（junction 指向 `plugin/`）需要重新指向或用 `file:` 依赖。

### 方案 B：合并为单包

- 根 `package.json` 的 `dsh.bundle.patch` 指向插件 patch
- patch 的 `name` 改为可解析的子路径，如 `dsh-memo-kit/plugin`
- 需要真机验证 DSH 是否支持子路径 `name`

代价：需要一轮真机安装测试；若宿主不支持子路径解析，则退回方案 A。

**在选定方案并真机验证通过之前，不要提交市场 PR**——带着不可安装的 manifest 提交会被打回。

---

## 验证命令汇总

```bash
node --test test/              # 37 个用例
node scripts/check-leaks.mjs   # 脱敏检查
npm pack --dry-run             # 打包自检
npx dsh-memo-kit index         # 看模型实际看到的索引
npx dsh-memo-kit stats         # 条数 / 预算 / 重复 / 冲突
```
