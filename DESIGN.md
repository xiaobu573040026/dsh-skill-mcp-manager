# 技能 MCP 管理 — 设计说明（pstack-triad 0.5.0）

## 定位

DSH 扩展的统一管理器：把 profile 里实际生效的 技能 / MCP / 规则 拉平成一张带来源的清单，
能分类、能搜索、能看详情、能按需安装/卸载，规则永远只读。

改名只动品牌层：入口名、页标题、文案。包名 `pstack-triad`、prefix `/pstack-triad/api`、
行 id（`pstack-triad-*`）、slot id、client module id、市场 ledger key 等契约一律未改（见调研 04 审计）。

## 信息架构

| 入口 | slot | id/key | 说明 |
| --- | --- | --- | --- |
| 左侧边栏 | `sidebar.panellist` + `main` | `pt-triad-view` | 唯一入口：侧栏图标 → main 面板（2026-12-16 按要求删掉会话页签与设置入口） |

面板内四个页签：

| 页签 | 数据 | 可做的动作 |
| --- | --- | --- |
| 技能 | `state.skills`（profile 扫描 + 宿主内置 + 用户/项目扫描根） | 搜索、来源/分类筛选、看详情、卸载（市场台账可卸条目） |
| MCP | `state.mcp`（profile 的 `dsh-mcp-client` 行） | 搜索、分类、看详情（transport/command/args/env 键名）、停用标记 |
| 规则 | `state.rules.items` | 只读：`<details>` 展开全文，无任何写入口 |
| 发现 | `/pstack-triad/api/market` | 搜索、类型切换、在线开关、安装（plan → 参数输入 → do）、已装标记 |

## 数据契约（0.5.0 新增字段）

`GET /pstack-triad/api/state` 在原有字段上追加：

- `skills[]`: `description`（宿主技能来自内置 SKILL.md 映射）、`origin`（`builtin`/`third-party`）、`icon`（emoji）、`category`（中文分类）
- `mcp[]`: `owner`（有则给）、`origin`、`icon`、`category`
- `rules.items[]`: `text`（规则全文，供只读展开）
- `installed[]`: 市场台账（`listInstalled({stateDir}).items`），用于「已装」标记与卸载 key

额外技能来源（不重复计数，按 name 去重）：

| source | 根 |
| --- | --- |
| `host-bundle` / `host-default-root` | DSH 宿主自带 6 条（`ALL_HOST_SKILLS`） |
| `user-dsh` | `<dshHome>/skills` |
| `user-agents` | `~/.agents/skills` |
| `project-dsh` | `<cwd>/.dsh/skills` |
| `project-agents` | `<cwd>/.agents/skills` |

## 来源判定

- 技能：`source` 以 `host-` 开头，或 `owner` 以 `@deepseek-ai/` 开头 → `builtin`，其余 `third-party`。
- MCP：`owner` 以 `@deepseek-ai/` 开头 → `builtin`，其余 `third-party`。
- 分类与图标是纯数据映射（`lib/ui-meta.mjs`），未命中的名字走兜底（🧩 其他技能 / 🔌 其他 MCP），永不抛错。

分类表（技能）：逆向分析 ig5-* · 办公文档 office* · 视觉 modlens · 记忆 hindsight · 诊断 diagnose-* · DSH 官方 official-plugins/personalized-pages · 管理 pstack-triad · 其他技能。
MCP：桌面 · 编辑器 · 文件 · 代码 · 浏览器 · 数据库 · 搜索 · 记忆 · 其他 MCP。

## 视觉规格

- 卡片网格：`repeat(auto-fill, minmax(min(288px, 100%), 1fr))`，gap 16px（WorkBuddy 同款）。
- 卡片：radius 16、padding 18–20、hover 只换背景不抬升、无渐变。
- 图标 tile：48×48、radius 14；徽标：内置 / 第三方、分类、停用。
- 颜色全部走 DSH 主题变量 `--dsw-alias-*` / `--dsh-font-family-*`，并带 fallback；深色浅色自适应。
- 类名前缀 `scm-`，样式只注入一次（id `pstack-triad-style`）；Esc 关模态、mask 点击关闭。

## 只读边界

- 规则页没有任何写按钮；`/action` 也从不提供规则写操作（规则只由 CLI / rules.json 维护）。
- 卸载只在发现页针对「市场台账装进来的条目」出现；匹配用 `installedKey(state, kind, item)`，
  走 `POST /pstack-triad/api/market/do` `{action: 'uninstall', key}`，弹确认模态。

## 安装 / 验证 / 回滚

```powershell
cd 'C:\Users\SGY666\Desktop\2026人工智能理论题库\pstack-triad'
node install.mjs --profile desktop --apply     # 追加 pstack-triad-skill-filesystem 行 + link 依赖（需项目根 cordis.patch.yml 模板）
node --input-type=module -e "import {applyInstall} from './lib/rules-plugin.mjs'; console.log(applyInstall('desktop').fails)"  # 规则插件块 + junction
# node_modules\pstack-triad → 项目根 的 junction（无 pnpm 时手动建）
node verify.mjs --profile desktop
node tools/verify-ui.mjs                        # 27 条 UI 冒烟
node --test test/*.test.mjs                     # 112 测试，1 条既有 evidence 失败
```

回滚：`node uninstall.mjs --profile desktop --apply`；安装前备份在
`%USERPROFILE%\.dsh\profiles\desktop\*.bak-pstack-triad-*` 与 `*.bak-pstack-triad-rules-*`。

## 端到端验证（2026-12-15 18:50–19:00，真实 DSH 桌面窗口）

| 路径 | 动作 | 结果 |
| --- | --- | --- |
| 发现页 → 安装 Filesystem（官方，mcp） | 缺 allowDir → 填值 → 重新预览 → 确认安装 | toast「已安装: Filesystem（官方）」；profile `cordis.patch.yml` 增加 `pstack-triad-mcp-filesystem` @L211；`installed.json` 写入 `mcp:filesystem`；DSH 当场注册 `mcp__filesystem__*` 工具 |
| MCP 页（MCP 2）→ 卸载 filesystem | 确认卸载 | toast「已卸载 filesystem」；patch 与安装前逐字节一致（6249 字节）；ledger 回 0 条；`mcp__filesystem__*` 工具从宿主消失 |
| 后端 `lib/market.mjs` | `mcp:filesystem` 安装 → 卸载 | `install ok=true`；`uninstall removed=[\"mcp:filesystem\"]`；patch 字节恢复 |
| 后端 `lib/market.mjs` | `skill:file-safety` 安装 → 卸载 | `install ok=true`；`SKILL.md` 落在 `profiles/desktop/node_modules/pstack-market-skills/skills/file-safety/`；`uninstall removed=[\"files:file-safety\",\"skill-root\"]`；目录消失；patch 字节恢复 |

说明：本轮安装/卸载的按钮点击通过 DevTools Console 的 `HTMLElement.click()` 触发（桌面自动化 SendInput 在 Electron 窗口上偶尔不触发 button 的 onClick，`.click()` 可稳定触发，属自动化焦点问题）；用户真实鼠标点击即可。
## 已知限制

- `dsh-mcp-client` 的 config 没有 `disabled` 字段，旧「停用」开关写入无效；新 UI 只把 `disabled` 当展示标签。
- MCP 的新增/删除仍走 CLI（`mcp.mjs`），UI 的发现页只做市场的安装/卸载。
- `verify.mjs` 的 `instruction-followed` 因 6 条行为证据的 zstdPath 缺失而 broken（既有数据问题，与本次改造无关）。
