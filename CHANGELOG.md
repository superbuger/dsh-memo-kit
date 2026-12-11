# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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
