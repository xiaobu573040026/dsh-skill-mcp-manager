# 🛠️ 技能 MCP 管理（pstack-triad）· dsh-skill-mcp-manager

[![release](https://img.shields.io/github/v/release/xiaobu573040026/dsh-skill-mcp-manager)](https://github.com/xiaobu573040026/dsh-skill-mcp-manager/releases) [![license](https://img.shields.io/badge/license-MIT-green)](LICENSE) [![DSH](https://img.shields.io/badge/DSH-0.3.0--rc.2-6cf)](https://github.com/deepseek-ai/deepseek-harness) [![Node](https://img.shields.io/badge/node-%3E%3D20-3c873a)](package.json)

> 🎯 让 DSH 的技能 / MCP / 规则 一眼看清、点一下就能装与卸。
> 📦 DSH 组合包（bundle）+ 四个页签：技能 / MCP / 规则（只读）/ 发现。
> 🔗 安装：`node install.mjs --profile desktop --apply`；重启 DSH 后在「插件」页看到「技能 MCP 管理」，或点左侧边栏「技能 MCP 管理」图标进入面板。

## 📏 实测客户端版本

| 🧪 客户端 | 📏 版本 | ✅ 实测程度 |
| --- | --- | --- |
| DeepSeekRuntime（DSH） | 0.3.0-rc.2 | 本机 desktop profile 装载成功；四页签、市场安装/卸载、`verify-ui` 27 条断言全过 |
| Windows 11 | 23H2（22631） | 本机实测 |
| Node.js | ≥20（engines 允许范围，非实测矩阵） | — |

「实测」= 真装载跑过并能说出测了什么；未测的组合一律写「未实测」，不写「兼容」。

## 📖 这是什么

DSH（DeepSeekRuntime）的 **技能 / MCP / 规则** 统一管理器。0.5.0 起由「三域治理台」改名并重做了整套界面。

只读优先的清单器 + 受控写入器：MCP 和 skill 都是 loader 行，管理器只做「发现 → 分类 → 校验 → 受控写入 → 回读证明」。

## ⚡ 30 秒看懂

1. `node install.mjs --profile desktop --apply`（默认 dry-run，`--apply` 才落盘）
2. 重启 DSH：插件页「已安装插件」出现 **技能 MCP 管理** 组合包；左侧边栏出现「技能 MCP 管理」入口
3. 在「发现」页安装 MCP / 技能，在「技能」「MCP」「规则」页查看与卸载

## 🧰 能力面

| 📑 页签 | 📦 内容 | ⚙️ 可做的动作 |
| --- | --- | --- |
| 技能 | 全局/项目/会话层级筛选（只读视图） · profile 扫描 + 宿主内置 + 用户/项目扫描根 + 13 个 Agent 目录（claude/codex/cursor/... 默认存在即扫） | 搜索、来源（全部/内置/第三方）与分类筛选、平铺卡片、详情、启停（写 frontmatter `disable-model-invocation`，可逆）、新建/编辑/重命名/删除（用户级 `~/.dsh/skills`，写前备份）、模型视角核对、卸载 |
| MCP | `dsh-mcp-client` 行解析出的服务器 | 搜索、分类筛选、详情、停用标签、启停（仅自家 `pstack-triad-mcp-*` 行）、从其他 Agent 的 MCP 配置导入（14 来源，仅 stdio）、工具清单、连接状态推断、重连（自家行 disable→enable） |
| 规则 | `rules.json` 的当前条目 | **只读**：展开全文，无任何写入口 |
| 发现 | 市场搜索结果 | 搜索、类型切换、安装（plan → 缺参输入 → do）、已装标记、卸载 |

卡片含 48×48 图标、名称、描述（≤2 行）、内置/第三方标签、分类标签；面板每 15 秒静默刷新（页面隐藏时跳过）并在窗口聚焦时刷新。

## 🛡 风险与可观测性

- 写入前先备份 `cordis.patch.yml.bak-pstack-triad-<ISO>`、写 WAL，落盘后回读校验行数。
- 只改自家行 id（`pstack-triad-*`）；别人的行拒绝。
- 规则页只读，无写入入口。
- 卸载时回退备份（逐字节一致）。
- 头部「冲突 N」按钮：列出 state.conflicts（跨 profile 同名技能 / 同名 MCP / 重复 loader id）与扫描错误（只读）。
- 头部「备份」按钮：列出 profile 的 .bak 备份 + 用户技能目录的 `SKILL.md.bak-*`（kind=skill），可一键还原（还原前对现有文件先生成 safety 快照）。

## 🖥 控制面板 / 使用

下面两张图只保留「技能 MCP 管理」面板与详情弹窗，已裁掉 DSH 左侧会话列表、中间会话内容与输入框。

![技能 MCP 管理面板（技能页签）](docs/screenshots/skill-mcp-manager.png)

![详情弹窗（示例：diagnose-windows-sandbox-acl）](docs/screenshots/skill-mcp-manager-modal.png)

## 📥 安装

```bash
node install.mjs --profile desktop --apply
node verify.mjs --profile desktop
```

`install.mjs` 默认 dry-run；落盘前写 WAL、备份 `cordis.patch.yml.bak-pstack-triad-<ISO>`、写后回读校验。
组合包模式：`install.mjs` 会确保 profile 的 `dsh.profile.bundles` 含 `pstack-triad`（行由包内 `cordis.patch.yml` 提供）；若之前是旧式 profile patch 行，需删除该行以免重复。

## ⚙️ 配置

- 环境变量：`PSTACK_DSH_HOME`（默认 `~/.dsh`）、`PSTACK_PROFILE`（默认 desktop）
- 状态目录：项目下 `.pstack-triad/`（不随包发布）

## 🔁 迁移

v0.5.0 → v0.5.1+（组合包模式）：

- 根 `package.json` 新增 `dsh.bundle.patch: cordis.patch.yml`、`locale/zh.json` 标题「技能 MCP 管理」
- profile `dsh.profile.bundles` 追加 `pstack-triad`；profile `cordis.patch.yml` 删除旧的 `pstack-triad-skill-filesystem` 行（改由 bundle 提供）
- 备份：`cordis.patch.yml.bak-pstack-triad-bundle-*`、`package.json.bak-pstack-triad-bundle-*`

## 🛠 开发 / 🧪 测试现状

```bash
node tools/verify-ui.mjs              # 27 条 UI 断言
node verify.mjs --profile desktop     # ok=11 / manual=1 / broken=1（既有 evidence 缺口）/ pending=0
node --test test/*.test.mjs           # 111/112（同一既有失败）
```

## ⚠️ 诚实缺口

| ⚠️ 缺口 | 状态 |
| --- | --- |
| v0.5.1 曾上传含隐私的整屏截图；v0.5.2 已替换成裁剪图，但旧 blob 仍留在 git 历史 → 未做历史清理（需 `git filter-repo` + force push） | ⚠️ 未处理 |
| 组合包在「插件」页的显示：改动后尚未经用户重启 DSH 确认 | ⚠️ 未实测 |
| DSH 0.3.0-rc.2 以外的客户端版本 | ⚠️ 未实测 |
| npm 未发布：回退只能走 release 附件 / 源码 checkout tag | ⚠️ 未提供 |
| 无 CI 自动门禁，只有本地 verify / test 脚本 | ⚠️ 未提供 |

## 📄 许可

MIT，见 [LICENSE](LICENSE)。

## 📅 版本与变更

见 [CHANGELOG.md](CHANGELOG.md)。