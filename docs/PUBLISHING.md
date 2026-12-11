# 发布清单

按顺序执行。每一步标注了**谁来执行**。

## 当前状态

| 项 | 状态 |
|---|---|
| 文档 `docs/COMPARISON.md` | ✅ 已发布 |
| 脱敏检查 | ✅ 通过 |
| npm 打包自检 | ✅ 根包 14 个文件 / 27.7 kB |
| 市场投稿文件 | ✅ `contrib/awesome-dsh-plugin.yml` |
| **打包方案 A** | ✅ 已完成改造（见下） |
| 规则级候选沉淀 | ✅ 已实现（`memokit candidates`） |
| **Trusted Publishing 自动发布** | ✅ 已配好并验证（`v0.2.3` 由 CI 发布成功） |
| 仓库创建满 1 天 | ⏳ 2026-12-11 建仓 → 最早 **2026-12-12** 投稿 |

---

## 包结构（方案 A）

两个包，避免循环依赖：

| 包 | 角色 | 依赖 |
|---|---|---|
| `dsh-memo-kit` | 内核 + bundle 入口（根包） | `dsh-memo-kit-plugin@^0.1.0` |
| `dsh-memo-kit-plugin` | DSH 插件外壳 | **peer**: `dsh-memo-kit@^0.1.0` |

- 根包 `package.json` 声明 `dsh.bundle` → `./cordis.patch.yml`
- 根 `cordis.patch.yml` 插入 `dsh-memo-kit-plugin`
- 插件包用 `peerDependencies` 反向指向内核，**不是** `dependencies`，所以两个包不会成环
- 本地开发：`plugin/node_modules/dsh-memo-kit` 用 junction 指回仓库根（已在 `.gitignore` 覆盖范围外，仅本机有效）

**发布顺序**：先发内核，再发插件（插件 peer 依赖内核，但 peer 不阻塞发布）。

---

## 自动发布（Trusted Publishing，推荐）

配好之后**不需要任何 token**：打 tag 就发布，也无需创建或撤销密钥。

### 一次性配置（每个包各做一次）

打开包的设置页：

- https://www.npmjs.com/package/dsh-memo-kit/access
- https://www.npmjs.com/package/dsh-memo-kit-plugin/access

找到 **Trusted Publisher** → **Add** → 选 **GitHub**，填：

| 字段 | 值 |
|---|---|
| Organization or user | `superbuger` |
| Repository | `dsh-memo-kit` |
| Workflow filename | `release.yml` |
| Environment | 留空 |

⚠️ **最容易漏的一步**：配好之后还要在同一个表单底部勾选 **Allowed actions → Allow npm publish**。

默认情况下 `npm stage publish` 是强制开启的，而**直接发布必须额外勾选**；不勾的话 CI 只会把包放进暂存区，永远不上线（页面顶部会显示 `Permissions: npm stage publish`）。建议同时勾上 **Allow npm dist-tag**，以便必要时修正 `latest`。

配置完成后状态是 `Pending validation`，需要在提示的期限内成功发布一次才会转为已验证。

### 之后的发版流程

```bash
# 1. 两个 package.json 版本号改成同一个
# 2. 提交
git commit -am "chore: release v0.2.2"
git push
# 3. 打 tag 并推送 —— 触发发布
git tag v0.2.2
git push origin v0.2.2
```

流水线 `.github/workflows/release.yml` 会依次执行：

1. 版本一致性检查（根包 / 插件包 / tag 三者必须一致，依赖范围必须覆盖插件版本）
2. 脱敏检查 + 测试
3. 发布插件包 → **等待它真正上线**（`scripts/wait-for-publish.mjs`）
4. 发布内核包 → 等待上线

第 3 步的「等待」是为了绕开 npm 的传播延迟（实测约 80 秒，见 npm/cli#9889）：不等的话，内核包可能先上线，而它依赖的插件包还查不到。

发布成功后会带 **provenance 证明**（可验证来源），这是 Trusted Publishing 的附带好处。

> 本地手动发布仍然可用（需要一次性 token），但不是必须的。

---

## 第 1 步：npm 登录（需要你操作一次）

登录是**交互式**的，必须在终端里由你完成；登录态写入用户级 `~/.npmrc`，之后我可以直接用。

在**你自己的终端**（不是我这个）里执行：

```powershell
npm login
```

- 会依次提示：Username、Password、Email（邮箱是**一次性验证码**，不是密码）
- 如果浏览器自动打开授权页，点「Allow」即可；没打开就复制终端里给的 URL
- 有 2FA 的账号，发布时还会再要一次一次性验证码

确认登录成功：

```powershell
npm whoami
```

> 安全提醒：不要把密码或验证码发给我。我只需要你登录完成后运行一次 `npm whoami`，把**用户名**告诉我即可。

登录完成后告诉我，我来执行：

```powershell
npm publish --access public      # 内核
cd plugin; npm publish --access public   # 插件
```

并做产物校验（不能只看 `npm publish` 的提示）：

```powershell
curl -s https://registry.npmjs.org/dsh-memo-kit | Select-String dist-tags
```

---

## 第 2 步：提交插件市场（需要你的 GitHub 账号）

前置条件：

- [ ] 仓库创建满 1 天（最早 **2026-12-12**）
- [ ] 仓库有 `dsh-plugin` topic
- [x] 根 `package.json` 声明 `dsh.bundle`
- [ ] npm 已发布（推荐，安装免构建授权）

操作：fork [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)，把 `contrib/awesome-dsh-plugin.yml` 的内容放到：

```
data/plugins/superbuger__dsh-memo-kit.yml
```

文件名必须与 `url` 推出的 slug 一致。PR 只加这一个文件，不要动生成的 README。

---

## 第 3 步：可选的真机安装验证

```bash
dsh plugin --profile memo-test add github:superbuger/dsh-memo-kit
```

或发 npm 之后：

```bash
dsh plugin --profile memo-test add dsh-memo-kit
```

> 注意：`dsh plugin add` **不会装 24 小时内发布的版本**（pnpm 静默回落到满 24 小时的最新版）。要立刻试，写明确版本号：`dsh-memo-kit@0.1.1`。

---

## 验证命令汇总

```bash
node --test                    # 全部用例
node scripts/check-leaks.mjs   # 脱敏检查
npm pack --dry-run             # 根包
cd plugin && npm pack --dry-run # 插件包
npx dsh-memo-kit index         # 模型实际看到的索引
npx dsh-memo-kit candidates 会话.txt --save 1,3   # 候选沉淀
```
