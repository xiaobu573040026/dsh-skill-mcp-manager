# 技能 MCP 管理（pstack-triad）

DSH（DeepSeekRuntime）的 **技能 / MCP / 规则** 统一管理器。0.5.0 起由「三域治理台」改名并重做整套界面。

> 只读优先的清单器 + 受控写入器。不造第四个注册表：**MCP 和 skill 都是 loader 行**，
> 管理器只做「发现 → 分类 → 校验 → 受控写入 → 回读证明」。

![界面预览](preview/ui-light.png)

## 功能

入口两个：「会话页签 → 技能 MCP 管理」与「设置 → 技能 MCP 管理」，共用同一个全宽面板。四个页签：

| 页签 | 内容 | 能做的动作 |
| --- | --- | --- |
| 技能 | profile 扫描 + 宿主内置 + 用户/项目扫描根 | 搜索、来源（全部/内置/第三方）与分类筛选、平铺卡片、详情、卸载 |
| MCP | `dsh-mcp-client` 行解析出的服务器 | 搜索、分类筛选、详情（transport / command / args / env 键名）、停用标签 |
| 规则 | `rules.json` 的当前条目 | **只读**：`<details>` 展开全文，无任何写入口 |
| 发现 | 市场搜索结果 | 搜索、类型切换、在线源开关、安装（plan → 缺参输入 → do）、已装标记、卸载 |

每张卡片有 48×48 图标、名称、描述（最多两行）、内置/第三方标签、分类标签。
面板每 15 秒静默刷新（页面隐藏时跳过），窗口重新聚焦时也会刷新。
更多设计细节与数据契约见 [DESIGN.md](DESIGN.md)。

在 DSH「插件」页作为组合包（bundle）显示：包的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，locale 里提供中文标题「技能 MCP 管理」。安装后无需手工编辑 profile（install.mjs 会写入依赖并处理组合包/补丁）。

## 安装 / 卸载

在仓库根目录执行（`install.mjs` 默认 **dry-run**，只有 `--apply` 才落盘）：

```bash
node install.mjs --profile desktop --apply
node verify.mjs --profile desktop
node uninstall.mjs --profile desktop --apply
```

落盘前先写 WAL（预登记全部动作），备份命名 `cordis.patch.yml.bak-pstack-triad-<ISO>`，写后回读校验「行数 === 1」。
若 profile 的 `node_modules` 里没有自动出现链接：

```bat
cmd /c mklink /J %USERPROFILE%\.dsh\profiles\desktop\node_modules\pstack-triad <本仓库路径>
```

## 命令行

```bash
pstack-triad scan [--json]        # 全景：profiles / plugins / skills / mcp / rules
pstack-triad list skills|mcp|rules|plugins|profiles
pstack-triad conflicts            # 冲突与异常（带 severity）
pstack-triad doctor               # 体检；broken>0 时退出码 1
pstack-triad where <name>         # 反查：source / owner / writeState / path
pstack-triad export out.json

pstack-triad audit [--json]       # 上下文成本：常驻与按需分开算
pstack-triad drift                # 与基线比；--snapshot 写基线
pstack-triad prune --keep 10      # 规划（不删）；--yes 才删自家 .bak-pstack-triad*

pstack-triad market sources --probe
pstack-triad market search filesystem
pstack-triad market info mcp/filesystem
pstack-triad market install skill/file-safety --yes
pstack-triad market install mcp/filesystem --var allowDir=C:/proj --yes
pstack-triad market list
pstack-triad market check
pstack-triad market update --all --yes
pstack-triad market uninstall mcp:filesystem --yes
```

## 数据契约（清单四件套）

| 字段 | 取值 | 为什么必须有 |
| --- | --- | --- |
| `source` | `plugin` / `host-bundle` / `cordis.patch.yml` / `plugin-prompt` / `user` | 溯源；不同来源的「可写性」不同 |
| `owner` | 包名或行 id | 责任主体；冲突时知道找谁 |
| `writeState` | `editable` / `provider-file` / `virtual` | **有但不可写**不能被伪装成可删 |
| `complete` | `boolean` | 扫描失败不许被读成「没有」 |

体检状态用五态而非布尔：`broken > pending > unknown > inferred > ok`。`unknown` 不折叠成 `ok`，`pending ≠ broken`。

## 四条加载器语义

1. **`config` 整体替换**：patch 命中同一 `id` 时该行 `config` 被整块替换，只写自家键 = 静默丢别人配置。
2. **行 id 进程全局**：同 id 二次 `insert` 不报错，下次启动双挂载。自家行一律 `pstack-triad-*`。
3. **patch 顶层必须是 Seq**，允许 `!!js` 内联表达式；写入器只做文本保真，不求值。
4. **文件里有 ≠ 生效**：`disabled: true` 的行仍在文件里；加载顺序 bundle → `cordis.yml` → `cordis.patch.yml` → 插件自带 patch。

## 验证

- `node tools/verify-ui.mjs` → **pass=27 fail=0**
- `node verify.mjs --profile desktop` → ok=11 / manual=1 / broken=1（historical evidence 缺 zstdPath 的既有失败，与 UI 改造无关）
- `node --test test/*.test.mjs` → 111/112（同一既有失败）
- 实机闭环：发现页安装 Filesystem MCP → 宿主即时注册 `mcp__filesystem__*` 工具 → 卸载 → `cordis.patch.yml` 逐字节恢复、ledger 清空

## 兼容性

- DSH（DeepSeekRuntime）**0.3.0-rc.2**，Windows 11 实测
- Node.js 20+，零运行时依赖

## 目录结构

```
bin/        CLI 入口（pstack-triad）
lib/        清单 / patch / 市场 / 写入器核心
plugin/     宿主 half（index.js, api.js）+ 浏览器 half（client.js）
skills/     随包技能
registry/   内置市场目录（bundled.json）
tools/      验证脚本
test/       单测
preview/    UI 预览（html + 截图）
install.mjs uninstall.mjs verify.mjs mcp.mjs rule.mjs skill.mjs
cordis.patch.yml   profile patch 行模板
```

## 许可

MIT，见 [LICENSE](LICENSE)。