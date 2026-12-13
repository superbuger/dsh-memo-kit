<div align="center">

# dsh-memo-kit

**给 DeepSeek Harness 的长期记忆内核**

一条事实一个 markdown · 注入只放内容 · 整理有代码 · 冲突由人拍板

[![license](https://img.shields.io/badge/license-MIT-3da639?style=flat-square)](LICENSE)
[![node](https://img.shields.io/badge/node-%E2%89%A522.19-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![tests](https://img.shields.io/badge/tests-37%20passing-2ea44f?style=flat-square)](test/)
[![dependencies](https://img.shields.io/badge/dependencies-0-blue?style=flat-square)](package.json)
[![platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)](#)

</div>

---

> **English TL;DR** — A zero-dependency long-term memory kernel for DeepSeek Harness (DSH). One fact per markdown file, a bounded index injected into the system prompt, per-turn recall, rule-based curation that never rewrites your memory, and conflict detection that asks *you* instead of guessing. 37 tests, no runtime dependencies.

---

## 三十秒

**它解决什么**：会话结束就忘。下次打开，你又要从头解释"我是谁、我装软件装哪、上次那个方案为什么否掉"。

**它怎么解决**：把值得留的事写成 markdown，开场自动带上索引，说到相关的话时自动召回，写错了能改、过时了能归档。

**它有多重**：注入 4 条记忆 ≈ **290 字符 / 170 token**。同类方案实测 4300 字符，其中真正的"关于你"只有 156 字符。

**它不做什么**：不做人格、不做 3D 图谱、不做向量检索、不做自动合并。

---

## 为什么又造一个

不是没人做，是现有的都偏了半格。

| 常见做法 | 问题 |
|---|---|
| 每次会话注入一大段"记忆库维护手册" | 4000+ 字符里只有一两百是事实，其余是协议。模型每轮都在读说明书，真正要干活的空间被挤掉 |
| 让模型自己写页面、改索引、追加日志 | 三步文件操作，模型迟早漏一步。索引和正文对不上，从此没人相信它 |
| 用 LLM 自动合并相似记忆 | 重复能合，**矛盾不能合**。"装 C 盘"和"不许装 C 盘"合出来是"建议装 D 盘但也可以 C 盘"——矛盾被洗成模糊，你再也看不出它被改过 |
| 遗忘曲线参数拍脑袋 | 阈值设成"180 天且 R<0.12"，实际 460 天才触发，等于没有 |

这个项目的取舍就一句话：**注入只放内容，写入是一次调用，整理只判定不改写，冲突必须人拍板。**

---

## 和同类插件比，它站在哪

DSH 生态里记忆类插件有 600 多个。头部产品的共同点是**产品化**：面板、图谱、自动沉淀、多云 Provider。dsh-memo-kit 的选择相反——把内核做到最省上下文，其余留给你自己接。

| | dsh-memo-kit | 头部记忆插件 |
|---|---|---|
| 每轮常驻注入 | 索引 1600 字符上限（实测 4 条 ≈ 290 字符 / 170 token） | 4–16 KiB |
| 运行时依赖 | **0** | 数个到数十个 |
| 写入与整理是否调模型 | **否**（零 token、离线、可复现） | 多数是 |
| 冲突处理 | 只报告，由人裁决 | 多数自动合并 |
| 界面 | 无（配置文件 + CLI） | 面板 / 图谱 / 注入审计 |
| 自动沉淀 | 规则级候选（`memokit candidates`），一键采纳 | LLM 自动固化 |
| 语义检索 | 无（词法 IDF × 衰减） | 向量 / 知识图谱 |
| 跨设备 / 跨 Agent | 无（单机单库） | Git 同步、Provider 共享 |

**它更适合**：长会话、token 敏感、看重数据可读可迁移、只需要记住少量关键事实。

**它不适合**：要开箱即用的图形界面、要自动积累大量记忆、要跨设备共享。

完整对比（9 个对照产品、数据口径与自测方法）：[docs/COMPARISON.md](docs/COMPARISON.md)。

---

## 快速开始

### 装进 DSH

```bash
dsh plugin --profile <你的 profile> add link:<仓库路径>\plugin
```

或者手工挂载（插件管理器拒绝未发布包时用这个）：

```powershell
# 1. 挂到 profile 的 node_modules
cmd /c mklink /J "%USERPROFILE%\.dsh\profiles\<profile>\node_modules\dsh-memo-kit-plugin" `
    "<仓库路径>\plugin"

# 2. 在 profile 的 cordis.patch.yml 末尾加：
# - insert:
#     - id: dsh-memo-kit
#       name: dsh-memo-kit-plugin
```

装上之后，它做三件事：

| 动作 | 实现 | 时机 |
|---|---|---|
| 常驻索引 | `systemPrompt.section()` | 每次请求前，按当前工作区渲染 |
| 按需召回 | `agent/pre-step` 追加 `<memory-recall>` | 每轮，同会话同一条只提醒一次 |
| 四个工具 | `memory_save / memory_find / memory_get / memory_forget` | 模型主动调用 |

记忆库默认在 `<DSH_HOME>/memo`，纯 markdown，随时能看能改能带走。

### 命令行

```bash
npx dsh-memo-kit stats          # 一行体检：条数 / 注入预算 / 重复 / 冲突 / 最冷
npx dsh-memo-kit list
npx dsh-memo-kit index          # 看看模型到底会看到什么
npx dsh-memo-kit find 装软件
npx dsh-memo-kit check          # 重复 / 冲突 / 冷条目
npx dsh-memo-kit candidates 会话.txt            # 规则级候选沉淀（不调模型）
npx dsh-memo-kit candidates 会话.txt --save 1,3 # 采纳其中两条
npx dsh-memo-kit pack --out memo.json          # 导出整个记忆库
npx dsh-memo-kit unpack memo.json --dry-run    # 从导出文件恢复（先预演）
```

### 作为库

```js
import { memorySave, memoryFind, buildInjection } from 'dsh-memo-kit'

memorySave('/path/to/store', {
  project: 'acme',
  name: '装软件规矩',
  description: '软件默认装 D 盘，不许装 C 盘',
  type: 'feedback',
  tags: ['规矩'],
  body: '安装软件默认装 D 盘；不许默认装 C 盘。',
})

const { index, recall } = buildInjection('/path/to/store', {
  project: 'acme',
  query: '软件装哪',
})
// index 常驻系统提示，recall 每轮按需
```

---

## 它怎么工作

```
                 ┌───────────────────────────────┐
  每个请求 ─────►│ systemPrompt.section()        │──► 记忆索引（有界）
                 │ 当前项目 + 全局，24 条上限     │    ~290 字符
                 └───────────────────────────────┘
                          ▲
   ┌─────────────┐   ┌────┴───────┐   ┌──────────────┐
   │ projects/   │◄─►│   store    │◄─►│   .meta/     │
   │ <项目>/*.md │   │ 原子写 + 锁 │   │   使用计数    │
   └─────────────┘   └────┬───────┘   └──────────────┘
                          │
  用户这句话 ──► agent/pre-step ──► 检索打分 ──► <memory-recall>
                                 （IDF × 时间衰减 × 重要度 × 使用频次）
```

**三个设计决定：**

### 1. 注入只放内容，不放协议

说明书属于文档，不属于上下文。索引里只有名称、类型、一句描述和必要标记。

### 2. 写入必须是一次调用

`memory_save` 一次写清。索引是**派生**的，不需要人维护，也就不会漂移。

### 3. 整理只判定，不改写；冲突必须由人拍板

`check` 输出三张清单：重复候选、待裁决冲突、冷条目。改不改、合不合，人和上层策略决定。

冲突检测第一版只做规则级，覆盖三类真实会咬人的槽位：

| 类型 | 例子 |
|---|---|
| 路径 | `D:\Apps\MyApp` ↔ `D:\Apps\MyApp` |
| 数字 | `800 元` ↔ `900 元` |
| 极性 | 一条含"不许/禁止"，另一条含"默认/可以" |

```bash
$ memokit check
记忆 4 条（归档 0） · 注入 290 字符 ≈ 171 token（4 条）
待裁决冲突 1 条

  [polarity] acme/旧版装软件规矩 ↔ acme/装软件规矩
  （一条禁止，另一条允许或未提及）
```

**它没有自作主张合并，只是把矛盾摆在你面前。**

---

## 数据长什么样

`<root>/projects/<项目>/<名称>.md`：

```markdown
---
name: 装软件规矩
description: 软件默认装 D 盘，不许装 C 盘
type: feedback
project: acme
tags: ["规矩"]
createdAt: 1796700000000
updatedAt: 1796700000000
persistent: true
revisionCount: 1
---

安装软件默认装 D 盘；不许默认装 C 盘；装前先问目录。

<!-- dsh-memo-kit:history -->

### 2026-12-09 21:40 · 改主意了

以前的做法：软件默认装在 C 盘。
```

- **正文与修订记录用显式注释分隔**，不用 `---`——正文里完全可能出现分隔线。
- **检索、注入、摘要永远只看正文**，修订记录只做追溯。修订单调增长，但不稀释相关度。
- frontmatter 是 YAML 的一个子集，字符串按需加引号，所以人能直接手改。
- 改名前的旧标记 `<!-- dsh-memo:history -->` 仍然读得出来，不丢历史。

---

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖，全部可选：

```yaml
- id: dsh-memo-kit
  config:
    root: 'D:\memo'      # 默认 <DSH_HOME>/memo
    maxItems: 24         # 索引条数上限
    maxChars: 1600       # 索引字符上限（约 940 token）
    recallTopK: 4        # 每轮召回条数
    recallMaxChars: 700  # 召回块字符上限
    minRelevance: 0.35   # 低于它认为不相关
    debug: true          # 写 <root>/.meta/boot.log，排查加载问题
```

---

## API

| 函数 | 说明 |
|---|---|
| `memorySave(root, input)` | 写入或更新；正文变化才记修订 |
| `memoryGet(root, name, opts)` | 取正文；先当前项目，再全局，最后扫全部 |
| `memoryFind(root, query, opts)` | 检索并记录召回 |
| `memoryForget(root, name, opts)` | 默认归档（可恢复），`hard: true` 才真删 |
| `memoryReport(root, opts)` | 重复 / 冲突 / 冷条目 / 注入预算 |
| `buildInjection(root, opts)` | 一次拿到索引段与召回段 |
| `renderIndex / renderRecall` | 单独渲染，便于接到别的宿主 |

---

## 已验证 / 边界

**已验证**

- 37 个用例，Windows 本地全绿（`node --test`）
- 真机装进 DSH 桌面端跑通：索引随写入实时更新、四个工具可用
- 中文、Windows 保留名、带冒号 / 引号 / 换行的正文都能正确往返

**边界**

- 冲突检测是规则级，不做语义理解。措辞绕得远的两条矛盾，它看不出来。
- 项目名默认取工作目录名，跨目录的同一件事需要显式写 `global`。
- 记忆到几千条后，索引渲染是每轮全量扫描，会变慢（路线图里有增量缓存）。

---

## 路线图

- [x] 存储 / 检索 / 渲染 / 整理判定 / 冲突检测
- [x] DSH 插件外壳（索引 + 召回 + 4 个工具）
- [x] 规则级候选沉淀（`memokit candidates`，不调 LLM）
- [x] `pack` / `unpack` 迁移打包
- [ ] 语义级冲突判断（可选，需要 LLM）
- [ ] 索引增量缓存（上千条之后）
- [ ] 可选的设置面板（现在只能改配置文件）

---

## 参与

见 [CONTRIBUTING.md](CONTRIBUTING.md)。两个最容易踩的坑已经写在那里：`inject` 要等 `tools` 服务，以及不要 `import('@deepseek-ai/dsh-tools')`。

## License

[MIT](LICENSE)
