---
name: pstack-triad
description: 技能 MCP 管理（DSH 规则 / skill / MCP 统一管理器）。问「装了哪些 skill/MCP」「skill 从哪来」「MCP 冲突吗」「规则怎么查看」时用：scan / list / conflicts / where / doctor；UI 是「技能 MCP 管理」页签。
---

# pstack-triad — 技能 MCP 管理（DSH 扩展）

## 何时用
- 「我到底装了哪些 skill / MCP / 插件 / 规则」→ `scan`
- 「X 从哪来的」→ `where X`
- 「有没有冲突/重复/坏 patch」→ `conflicts` + `doctor`
- 「增删一个 MCP server」→ `mcp list|add|remove`（只动自家 `pstack-triad-mcp-*` 行）
- 「增删一个 skill 根」→ `skill list|add|remove`（只动自家 `pstack-triad-sk-*` 行）
- 「规则该怎么写才真生效」→ `rule channels`（先看通道真相，再决定写不写）
- 「给这台机器加一条规则」→ `rule apply --text "..." --title "..."`：写 `rules.json` + 装 `pstack-triad-rules` 插件，
  宿主会尝试热重载并调 `systemPrompt.section()` —— 规则真的进 system prompt，**不需要改任何人的源码**。
  **但热重载不是契约**：本机实测有过「约 5 秒生效」，也见过「等 150 秒无任何新 section」。判据只有一个 —— `events.jsonl` 出现新的 `section` 且 `bytes` 等于当前规则文本字节数（就是 `node verify.mjs` 的 `rules-section-registered`）；它不 ok 就重启宿主，别按秒数猜（`docs/verification.md` §19）
- 「把那条规则撤掉」→ `rule unapply`（反注册插件，`rules.json` 内容保留）；看现状 `rule status`
- 「想装一个新的 MCP / skill / 规则」→ `market search` 找条目，`market install` 先出计划（写入内容 + 缺哪些参数），核对后再 `--yes`
- 「装的这些东西还健康吗 / 有没有新版」→ `market list`（ok / missing / broken）+ `market check`；升级用 `market update`

## 命令
```bash
node <pkg>/bin/pstack-triad.mjs scan            # 全景摘要
node <pkg>/bin/pstack-triad.mjs scan --json     # 机器可读
node <pkg>/bin/pstack-triad.mjs list skills|mcp|rules|plugins|profiles
node <pkg>/bin/pstack-triad.mjs conflicts       # 冲突 + 异常
node <pkg>/bin/pstack-triad.mjs doctor          # 体检（broken 时退出码 1）
node <pkg>/bin/pstack-triad.mjs where <name>    # 反查来源
node <pkg>/bin/pstack-triad.mjs export out.json

# 成本 / 漂移 / 回收（v0.5 新增，前两个只读，prune 默认只规划）
node <pkg>/bin/pstack-triad.mjs audit              # 上下文成本：常驻 vs 按需分开算
node <pkg>/bin/pstack-triad.mjs audit --json
node <pkg>/bin/pstack-triad.mjs drift              # 与基线比：谁改了 patch / 增删了 skill
node <pkg>/bin/pstack-triad.mjs drift --snapshot   # 写基线（写 .pstack-triad/baseline.json）
node <pkg>/bin/pstack-triad.mjs prune --keep 10    # 只规划，不删
node <pkg>/bin/pstack-triad.mjs prune --keep 10 --yes   # 真删（只删自家 .bak-pstack-triad*)

# 写域（只动自家前缀，遇别人的行一律 REFUSE）
node <pkg>/bin/pstack-triad.mjs mcp   list|add|remove
node <pkg>/bin/pstack-triad.mjs skill list|add|remove
node <pkg>/bin/pstack-triad.mjs rule  list|channels|status|apply|unapply|suggest

# 市场（国内外 17 个源；默认只打印计划，--yes 才落盘）
node <pkg>/bin/pstack-triad.mjs market sources [--probe]   # 源清单；--probe 真打网络看哪几个活着
node <pkg>/bin/pstack-triad.mjs market search [关键词] [--offline] [--kind mcp|skill|rule] [--source npm,github] [--region cn|intl] [--slow]
node <pkg>/bin/pstack-triad.mjs market info  mcp/filesystem      # 参数、必填项、主页；--offline 只查内置
node <pkg>/bin/pstack-triad.mjs market install skill/file-safety --yes
node <pkg>/bin/pstack-triad.mjs market install mcp/github --env GITHUB_PERSONAL_ACCESS_TOKEN=xxx --yes
node <pkg>/bin/pstack-triad.mjs market list | check | update --all
node <pkg>/bin/pstack-triad.mjs market uninstall mcp:filesystem --yes
```

## 三条硬约束（踩过才知道）
1. **`config` 是整体替换**：patch 命中同一 `id` 时整块 config 被替换，只写自家键 = 静默删掉别人的配置。改任何行都要把该行 config 完整重述。
2. **行 id 进程全局**：同 id 二次 `insert` 不报错，下次启动**双挂载**。自家行一律 `pstack-triad-*` 前缀。
3. **文件里有 ≠ 生效**：`disabled: true` 的行仍在文件里。判断生效看 `disabled`，不要只看存在。

## 规则注入（v0.4，已验证）
链路：`rule apply --text` → `.pstack-triad/rules.json` → `plugin/`（`pstack-triad-rules`，独立可安装包）
→ `systemPrompt.section({ name: 'pstack-triad:rules', order: 10000, text })` → 宿主 system prompt。

- **fail-open**：读不到规则 / 注册被拒 / ctx 形状不对 → 退化成「什么都不做」，绝不抛到宿主。
- **order 逐级退让**：10000 → 11000 → 11500 → 12000；全被拒才放弃并记账 `section-error`。
- **自证**：每次注册往 `.pstack-triad/events.jsonl` 写 `{kind:'section', order, bytes, rules, at}`。
  `verify` 的 `rules-section-registered` 断言这条 `bytes` **等于当前** `rules.json` 渲染结果 ——
  不相等就说明「改了规则没重载」，这是最容易漏的假成功。**判据就这一条，别用秒数或日志猜。**
- **行为证据**：`node verify.mjs` 默认只校验 `.pstack-triad/behavior-evidence.json` 的结构；
  `node verify.mjs --evidence` 会真解压 6 个会话库、现场数哨兵（6 条 ON/OFF 样本见 `docs/verification.md` §18）。
  只写文档不改索引 → `instruction-followed` 仍判 `broken`。
- **回滚**：`rule unapply` 反注册插件（`rules.json` 保留）；profile 里每次改动都留 `.bak-pstack-triad-rules-<ISO>`。

## 清单字段含义
- `source`: `plugin`（包内 skills/）| `host-bundle`（宿主内置，不可枚举）| `cordis.patch.yml`（行配置）| `plugin-prompt`（包内 prompt 模板）
- `owner`: 包名或行 id —— 责任主体
- `writeState`: `editable` | `provider-file`（有但不要手改）| `virtual`（运行时才有）
- `complete`: `false` = **扫描不完整**，不得读成「没有」

## 已知边界（都是实测，不是推测）
- 宿主 `app.asar` 不可读（本机连安装目录都不存在）→ 内置 skill 只登记 catalog 可见的两条，标 `virtual / complete=false`。
- **规则域没有文件 loader**：`@deepseek-ai` 下 12 个内置包里没有任何 prompt / rule / instructions loader ⇒ 写 `AGENTS.md` / `MEMORY.md` / patch 规则行**都不会被读取**。唯一的注入通道是插件里的 `ctx.inject(["systemPrompt"], sctx => sctx.systemPrompt.section({ name, order, text }))` —— 本机 `order=1000000` 在 sunder 的 28 次注册里全部被接受，`order` 升序（数字小的排在 system prompt 更前面）。要判断本机哪条通道可用，跑 `rule channels`。
- **改注释不会触发重载**：宿主比较的是 patch **解析后的结构**。改块内注释行 → 不重载（`section` 还是旧 text）。改 config 里的一个值（`rule apply` 写一个插件自己不读的 `stamp` 键）→ **可能**重载：本机既有 4 分钟内的成功记录（748 → 471 字节），也有同一宿主上 150 秒无反应、以及语义键 `order` 变更 15 秒无响应的记录。所以「等一会儿就好」不是可用判据。
- 想验证「一条规则是否**真的被遵循**」（不只是「注册成功」）：做 ON/OFF 对照 —— 写一条可机器判定的哨兵（如「回复最后单独一行写 `PSOK-OK`」），起**全新上下文**的 subagent 问一个与规则无关的固定问题，然后关掉规则再问一次，两臂提问逐字相同。每次切换用 `events.jsonl` 的 `bytes` 做独立观测（证明规则真注册了/真没注册）。实测 ON 3/3 遵守 / OFF 0/3，详见 `docs/verification.md` §18。只在开着的臂上测一次不算证据。
- mnemon 的 `MEMORY.md` / `USER.md` 是运行时投影，磁盘不可直读 → 规则域列为 runtime-only。
- `!!js` 表达式只做文本保真，不求值。
- **热重载不是契约**：`events.jsonl` 出现新 `section` 且 `bytes` 等于当前规则文本字节数，才算规则进去了（`verify.mjs` 的 `rules-section-registered`）。本机既有 4 分钟内成功的记录，也有 150 秒无反应、语义键 `order` 变更 15 秒无响应的记录。不 ok 就重启宿主，别按秒数猜。
- **`lib/rules-plugin.mjs` 的 `addRule` / `removeRuleById` 不落盘**（纯函数）：它们返回改后的 doc，写文件要另调 `writeRulesDoc(doc)`。漏调时返回值看着成功、磁盘没变 —— `verify.mjs` 的字节数比对能抓出来。
- **行为断言要能证伪**：`instruction-followed` 除 `docs/verification.md` §18 外，还要 `.pstack-triad/behavior-evidence.json` 结构成立；`node verify.mjs --evidence` 会真解压 6 个会话库现场数哨兵。只写文档不改索引 → 仍判 broken。
- **存在性断言 ≠ 可用性**：`backup-present` 现在看两件事 —— 文件名是否是插件写出的时间戳形状、内容是否 >0 字节（`lib/backup-audit.mjs:classifyBackups`）。`count=N` 只说明有几个文件，`min=` 才说明有能回滚的内容；0 字节备份会让 `verify` FAIL 而不是绿着。
- **`catalog-injected` 是 manual，不是 ok**：宿主不把 skill catalog 落盘（`~/.dsh/profiles/desktop` 全量 170 条目无快照，`events.jsonl` 只记规则 `section`）→ 这条断言无法自动判定，`verify` 汇总里它单列 `manual=N`，不计入 `ok`。改 skill 名/description、升级宿主后要人眼重核。
- **`doctor` 有 `rules-drift`**：`rules-present` 只数条数，看不出「改了规则没重载」；`rules-drift` 比对最后一条成功 `section` 的 `bytes` 与当前 `renderRules()` 字节数（中文按 UTF-8 字节），两工具对同一状态必须给同一结论（都 broken 或都 ok）
- **skill 正文断言判结构，不判字数**：`skill-body-readable` 要求三章节齐（`## 何时用`/`## 命令`/`## 已知边界`）、正文提到 `bin/pstack-triad.mjs` 与 `verify.mjs`、长度 ≥3000（`lib/skill-body.mjs:judgeSkillBody`）。第一版用「代码块围栏 ≥4」当阈值，被真实 SKILL（只有 2 个围栏）判成假失败 —— **判据应是「该出现的出现了」，不是「数量落在某个我猜的区间」**。
- **patch 装载行要验「指向」**：宿主只读 patch 里的 `bundledSkillDir` 这一行（`resolve('pstack-triad/package.json')`）—— 把它改成别的包名，skill 就从 catalog 消失，而磁盘上的 `SKILL.md` 一个字节没动。`verify` 的 `patch-row-present` / `dependency-declared` / `node-modules-linked` 只验「有一行 / 依赖声明了 / 链接建了」，都拦不住；新增的 `patch-row-declares-package`（`lib/patch-row.mjs:judgePatchRow`）判三件事：`bundledSkillDir` 含 `resolve('pstack-triad/package.json')`、`providerName` 等于 `pstack-triad`、加载器是 `@deepseek-ai/dsh-skill-filesystem`。凡是指向别处的字段（路径 / 包名 / 会话 id / URL），判据里都要有一条 `includes(自己)`。
- **装载行还要验「是否生效」**：同一块加 `disabled: true`，行还在、包名也对，宿主就是不装载 —— 旧的 `judgePatchRow` 三条内容判据全过。现在第 4 条判据是 `!row.disabled`（`disabled: false` 与不写等价、仍 ok）。凡是「内容对不对」之外还有「此刻是否起作用」的开关（`disabled` / `enabled` / 被后续同名块覆盖 / profile 级 config），判据都要顺手判一次状态位。
- **清单列的是「磁盘有什么」，不是「宿主装了什么」**：`list skills` 的 `patch` 列只表示 profile 的 `cordis.patch.yml` 有没有提到那个包，不表示装载成功。实测两个方向都有反例——`modlens` 的 `SKILL.md` 完整可写、patch 无行、catalog 里也没有它（文件存在但不生效）；`archify` 与 8 条 `ig5-*` 同样 patch 无行，catalog 里却生效（走插件自带 bundle layer / `includeDefaultRoots`）。所以这一列只作信息，`source` / `complete` 不因它改变；问「到底装没装」只能看会话 catalog。
- **`list rules` 覆盖两源，第三源无法枚举**：静态源是配置文件里的声明键（`prompt` / `promptFile` / `promptText` / `promptPath` / `rules` / `instructions`，白名单匹配——原来用 `prompt[A-Za-z]*` 通配会把 dsh-free-search 的 UI 状态键当成规则）；运行时源是 `pstack-triad/.pstack-triad/events.jsonl` 里的 `section` 事件（`summarizeSections()` 按 file 聚合、多次注册取最新 `bytes`、`count` 累计）。别的插件用 `ctx.inject(['systemPrompt'], …)` 注册的段没有任何 API 可查，本机已知的 sunder / dsh-autonomy / dsh-zh-thinking / mnemon 只能靠人记录——notice 里必须写成「已知来源」，不能写成「全部规则」。
