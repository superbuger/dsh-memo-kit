# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [0.3.1] - 2026-12-13

### 修复

- **依赖成环**：插件包的 `peerDependencies` 里内核版本范围没有随版本升级同步（停在 `^0.2.0`），
  导致 npm 为满足旧 peer 额外安装一份 `dsh-memo-kit@0.2.3`，插件被嵌进子目录，
  顶层 `import 'dsh-memo-kit-plugin'` 解析失败。现在两处范围同步为 `^0.3.1`。

### 新增

- `scripts/bump-version.mjs`：一条命令同步版本号与两处依赖范围
- 发布流水线新增校验：插件 peer 范围必须覆盖内核版本，否则拒绝发布

> 0.3.0 的 pack/unpack 功能本身正常，仅安装结构有问题，建议使用 0.3.1。

## [0.3.0] - 2026-12-13

### 新增

- **`memokit pack`**：把整个记忆库导出成单个 JSON（含归档条目与召回统计），零依赖、可读可 diff
- **`memokit unpack`**：从导出文件恢复，支持 `--mode skip|overwrite|newer` 与 `--dry-run` 预演
- 库 API：`packToFile` / `packToJson` / `readPack` / `unpackFromFile`
- 恢复时保留原始时间戳与修订历史；归档条目落回 `archive/`，保持目录语义一致

### 说明

- 迁移走直接写文件，不触发修订逻辑——迁移要的是「原样搬过去」，不是在目标机上再改一次

## [0.2.3] - 2026-12-11

### 变更

- 发布改由 GitHub Actions + Trusted Publishing（OIDC）完成：打 tag 即发布，不再需要长期 npm token
- 插件加载内核时增加相对路径回退，修复没有 `node_modules` 的环境（CI、全新克隆）下解析失败

> 0.2.2 曾打 tag 但未发布成功，tag 已删除；0.2.2 与 0.2.3 代码内容相同（仅版本号不同）。

## [0.2.1] - 2026-12-11

> npm 上同时存在 0.2.0 与 0.2.1，两者内容相同。0.2.0 发布时 registry 返回 `PUT 202` 后延迟约 80 秒才生效（[npm/cli#9889](https://github.com/npm/cli/issues/9889) 的同款现象），期间重发同版本会得到 409，因此以 0.2.1 作为正式版本。

### 新增

- **规则级候选沉淀**：`memokit candidates <文件|->`，纯规则从对话里挑出值得记的句子，`--save 1,3` 一键采纳。不调模型、不联网、不直接写入
- **库 API**：`extractCandidates` / `toMemoryInput` / `suggestName` / `uniqueName`
- **发布结构（方案 A）**：根包 `dsh-memo-kit` 声明 `dsh.bundle` 并依赖 `dsh-memo-kit-plugin`；插件包用 `peerDependencies` 反向指向内核，避免循环依赖
- `docs/COMPARISON.md`：与 9 个同类插件的对比及数据口径
- `docs/PUBLISHING.md`：发布与投稿清单

### 修复

- `memokit` 默认记忆根目录改为 `<DSH_HOME>/memo`，与插件实际写入位置一致（此前退回 `~/.dsh-memo`，默认跑 `stats` 会看到空库）
- `npm test` 改为 `node --test`：Node 24 不再接受裸目录参数，旧写法会 `MODULE_NOT_FOUND`

### 变更

- 12 个候选沉淀用例，测试总数 49

## [0.1.0] - 2026-12-10

首个可用版本。

### 新增

- **存储**：一条事实一个 markdown，frontmatter 为 YAML 子集；正文与修订记录用显式注释分隔，检索只认正文
- **写入**：原子写（临时文件 + rename 重试）、项目级文件锁、正文变化才记修订
- **检索**：中文 bigram + 拉丁词分词，IDF 加权，再乘时间衰减、类型重要度、召回频次、项目加成
- **注入**：有界索引（默认 24 条 / 1600 字符）+ 每轮召回块（默认 4 条 / 700 字符），按整行裁剪，绝不截断半句
- **整理**：重复候选、待裁决冲突（路径 / 数字 / 极性）、冷条目；只判定，不改写
- **DSH 插件**：`systemPrompt` 常驻索引、`agent/pre-step` 召回、`memory_save / find / get / forget` 四个工具
- **CLI**：`memokit stats|list|find|get|check|index|archive`
- 37 个测试，零运行时依赖

### 已知边界

- 冲突检测为规则级，不理解语义
- 项目名默认取工作目录名，跨目录的同一件事需显式写 `global`
- 记忆上千条后索引渲染为全量扫描，尚未做增量缓存
