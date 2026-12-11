# dsh-memo-kit 与同类长期记忆插件对比

> 本文对比 dsh-memo-kit 与 DeepSeek Harness（DSH）生态中主流长期记忆插件的设计取向与实际差异。
> 目标不是证明谁更好，而是说明**在什么场景下应该选谁**。

- 采集时间：2026-12-11
- 数据来源：[awesome-dsh-plugin 记忆分类](https://awesome-dsh-plugin.com/zh/memory/)（收录 644 个插件），各项目 README 与 npm 页面
- 口径说明：`装机量` 为近 30 天下载数，`Star` 为采集时快照；竞品的上下文预算以其 README 声明为准；dsh-memo-kit 的字符数由本仓库测试用例实测

---

## 一句话定位

**dsh-memo-kit 是一个「内核优先」的长期记忆实现：用最小的常驻上下文换确定性，把可视化、语义检索、自动沉淀这些「产品层」留给宿主或后续版本。**

它和目前市场上多数记忆插件不是同一种东西——大多数是**产品**（面板、图谱、自动写入、多云 Provider），dsh-memo-kit 目前是**内核 + 一个薄插件外壳**。

---

## 一、对比对象

选择依据：记忆分类中装机量靠前、且设计路线有代表性。

| 项目 | 装机量(30天) | Star | 一句话 |
|---|---:|---:|---|
| [dsh-mnemon](https://awesome-dsh-plugin.com/zh/p/omdsh-dev/dsh-mnemon/) | 231,018 | 1,234 | 三层记忆 + 9 种 Provider + 图谱 + 技能自进化 |
| [dsh-prime-memory](https://awesome-dsh-plugin.com/zh/p/drscrewdriver/dsh-prime-memory/) | 216,456 | 65 | L0–L3 蒸馏管线 + 反刍 + 图谱工具 |
| [hindsight](https://awesome-dsh-plugin.com/zh/memory/) | 138,655 | 68,544 | 自动召回/保存 + 反思 + 按仓库隔离 |
| [memsearch](https://awesome-dsh-plugin.com/zh/p/zilliztech/memsearch--plugins-dsh/) | 54,864 | 3,026 | Markdown 记忆 + 搜索召回 + memory-to-skill |
| [dsh-plugin-memory](https://awesome-dsh-plugin.com/zh/p/LittleBlackTong/dsh-plugin-memory/) | 40,414 | 51 | Markdown Wiki + SOUL + 3D 图谱面板 |
| [dsh-auto-memory](https://awesome-dsh-plugin.com/zh/p/AskTheWay/dsh-auto-memory/) | 31,381 | 146 | Claude Code 式类型化 Markdown，无服务无 embedding |
| [dsh-meow-memory](https://awesome-dsh-plugin.com/zh/p/Phant0Meow/dsh-meow-memory/) | 25,843 | 419 | SQLite 七层存储 + 空闲整理 |
| [mneme](https://awesome-dsh-plugin.com/zh/p/slow-stack/mneme--dsh-mneme/) | 16,584 | 275 | SQLite + Markdown 镜像 + 四路召回 + autoDream |

---

## 二、核心差异：每轮上下文成本

记忆插件最容易被忽视的成本不是安装体积，而是**每轮都要付的注入开销**。常驻内容会在一个会话里被重复发送几十次。

| 实现 | 常驻注入预算（默认） | 形态 |
|---|---|---|
| **dsh-memo-kit** | 索引 1600 字符 + 召回 700 字符（上限 2300） | 只放内容：名称 / 类型 / 一句描述 |
| dsh-auto-memory | 16,384 字节（索引 + 写入指导 + 协议壳） | 含使用说明 |
| dsh-mnemon | USER.md + MEMORY.md 紧凑注入（另有检索层） | 内容 + 策略 |
| 多数面板型插件 | 数千至数万字符（含协议说明） | 内容 + 说明书 + 工具调用指引 |

实测：dsh-memo-kit 注入 4 条记忆约 **290 字符 / 170 token**（见 `test/render.test.js`）。

**这条差异的意义**：如果每轮省 3000 token，一个 50 轮的会话就是 15 万 token。对高频、长会话用户，这是可观测的账单差异；对偶尔使用的用户，可以忽略。

代价同样明确：预算小意味着**必须更少、更准地记**，没有空间放协议、示例和工具说明。

---

## 三、逐项对比

| 维度 | dsh-memo-kit | 主流做法 |
|---|---|---|
| **存储** | 一条事实一个 Markdown 文件，YAML frontmatter + 正文 + 显式历史段 | Markdown 库 / SQLite / 混合（SQLite + MD 镜像） |
| **索引** | 派生渲染，无需人工维护 | 派生或模型维护 |
| **检索** | 词法打分：IDF × 时间衰减 × 重要度 × 使用频次 | 词法 + 向量 / BM25 / 知识图谱 |
| **写入** | 模型显式调用 `memory_save`，一次写完 | 显式调用 + 自动捕获 + 后台 LLM 固化 |
| **整理** | 规则判定：重复 / 冲突 / 冷条目，**不改写** | LLM 自动合并、蒸馏、做梦巩固 |
| **冲突处理** | 摆给人裁决，从不自动合并 | 多数自动 merge |
| **界面** | 无（配置文件 + CLI） | Web 面板、图谱、注入审计 |
| **跨端/跨 Agent** | 无（单机单库） | Git 同步、Provider 共享、MCP |
| **运行时依赖** | 0 | 数个到数十个 |
| **写入/整理是否调 LLM** | 否 | 多数是 |

---

## 四、优势

### 1. 上下文成本最低

2300 字符硬上限，实际使用远低于此。同类的默认预算普遍在 4–16 KiB 量级。

### 2. 零依赖

纯 ESM，无传递依赖。在「装插件等于给它全部权限」的生态里，可审计性本身就是安全属性。

### 3. 写入与整理不消耗模型调用

不花 token、不联网、结果确定可复现。自动合并类方案每次巩固都要一次模型调用，且可能把矛盾洗成模糊。

### 4. 冲突交人裁决

`装 C 盘` 与 `不许装 C 盘` 自动合并会得到「建议装 D 盘，也可以 C 盘」——矛盾被抹平，用户再也看不出被改过。dsh-memo-kit 检测到冲突只报告，不合并。

### 5. 索引派生，不会漂移

写入是一次调用，索引由代码从文件渲染。不存在「模型忘了更新索引」导致索引与正文不一致的问题。

### 6. 数据可带走

纯 Markdown + 标准 frontmatter，可 grep、可 diff、可进 Git，不绑定任何服务。

---

## 五、劣势

诚实列出，按影响排序。

### 1. 没有界面

只能改 `cordis.patch.yml` 和用 CLI。普通用户无法安装，更无法管理。头部产品全部提供面板、图谱与注入审计。

### 2. 没有自动沉淀

依赖模型主动调用 `memory_save`。长任务中模型最容易忘记的正是这一步，导致记忆库增长慢——**再省上下文，没内容可省也是零**。

### 3. 纯词法检索

「装软件去哪儿」与「安装路径偏好」无法互相命中。中文同义改写场景召回率明显低于向量方案。

### 4. 无遗忘与巩固的自动化

只输出「冷条目」清单，需人工处理。同类产品有衰减、晋级、后台巩固。

### 5. 无法跨 Agent / 跨设备

单机单库。若同时使用多个 Agent 或多台机器，需要自行同步。

### 6. 规模限制

索引每轮全量扫描渲染，数千条后会变慢（无增量缓存）。

### 7. 发行状态

v0.1.0，尚未发布到 npm，未进入插件市场索引。缺少真实装机验证与社区反馈。

---

## 六、与 dsh-auto-memory 的直接对比

两者哲学最接近：Claude Code 式类型化 Markdown、纯文件、无服务、无 embedding、分层作用域。

| | dsh-memo-kit | dsh-auto-memory |
|---|---|---|
| 注入预算 | 2.3 KB 上限 | 16 KiB 默认 |
| 自动固化 | 无 | 可选（LLM，默认关闭） |
| 信任状态机 | 无 | candidate / verified / disputed / superseded |
| 注入审计 | 无 | 有（audit.jsonl + 面板） |
| 面板 | 无 | 有 |
| 冲突处理 | 检测并报告 | 争议记忆停止注入 |
| 版本与装机 | 0.1.0 / 未发布 | 1.8.x / 31k |
| 依赖 | 0 | 少量 |

**结论**：如果要「开箱可用 + 可管理」，现阶段选 dsh-auto-memory。
如果要「最小上下文 + 零依赖 + 可读内核，并愿意自己接 UI」，dsh-memo-kit 更纯粹。

---

## 七、适合与不适合

**适合**

- 长会话、高频使用，token 成本敏感
- 重视数据可读、可迁移、可审计
- 愿意用 CLI 和配置文件
- 只需要「记住少量关键事实」，不需要知识库

**不适合**

- 需要开箱即用的图形界面
- 希望 Agent 自动积累大量记忆
- 需要语义检索、跨设备共享、多 Agent 协同
- 记忆规模预期上万条

---

## 八、路线图

- [x] 存储 / 检索 / 渲染 / 整理判定 / 冲突检测
- [x] DSH 插件外壳（索引 + 召回 + 4 个工具）
- [x] 命令行（stats / list / index / find / check）
- [ ] 发布 npm
- [ ] 提交插件市场索引
- [ ] 最小设置面板（列表 + 注入预算 + 体检三清单）
- [ ] 会话结束的规则级候选沉淀（不调 LLM）
- [ ] 索引增量缓存（千条以上）
- [ ] `pack` / `unpack` 迁移
- [ ] 可选语义检索

---

## 九、如何自行验证

所有结论都可用仓库自带命令复现：

```bash
node --test test/                     # 37 个用例
npx dsh-memo-kit index                # 查看模型实际看到的索引
npx dsh-memo-kit stats                # 条数 / 预算 / 重复 / 冲突
npx dsh-memo-kit check                # 冲突与冷条目
```

竞品数据请以其 README 与 [插件市场](https://awesome-dsh-plugin.com/zh/memory/)为准——该市场数据随时间变化，本文只反映 2026-12-11 的快照。

---

## 许可

本文档与 dsh-memo-kit 项目同为 MIT。
