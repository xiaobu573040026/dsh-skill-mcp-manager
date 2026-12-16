# 📜 变更记录 · dsh-skill-mcp-manager（pstack-triad）

格式：Keep a Changelog 2.0.0；版本判据：SemVer 2.0.0。
每条变更按四要素记录：**一句话 → 证据 → 原因 → 影响**。

---

## v0.27.0 — 2026-12-16（用官方 restrict 隐藏 MCP 工具 schema，省 token）

### Added
- 竞品"省 token"卖点以**官方安全机制**实现：`tools.restrict({deny})` 让被过滤的 mcp__ 工具不进模型可见 schema（不同于 v0.25.0 的 pre-execute 只拦调用、不省 token）。
  证据：`lib/mcp-restrict.mjs`（denyTools + createRestrictManager，6 条单测覆盖应用/幂等/释放/规则变化/fail-open）；`plugin/index.js` 镜像本机生产运行的 dsh-windows-mcp 生命周期（agent/created 应用、agent/disposed 释放、tools/change 重算、agent/pre-step 兜底且必回 next、插件 dispose releaseAll），5 条集成测试覆盖。
  原因：能力审计里省 token 是竞品核心卖点中唯一未做的；找到 DSH 官方 restrict API（参照 dsh-windows-mcp/lib/index.js:804-1015），比 shadow monkeypatch 安全。
  影响：opt-in——只有 filter.json 存在 deny 规则时才隐藏工具，无规则时零影响（不重复 restrict，防前缀缓存失效）。

### 验证边界（诚实标注）
- 已验证：6 单元 + 5 集成测试（生命周期、幂等、残留、waterfall 交回）；全量 216 tests / 215 pass。
- 未验证：真实 DSH 运行时（本机 DSH 进程为 0）——机制镜像自本机生产运行的 dsh-windows-mcp 实现，但真实宿主加载后需再确认。若 restrict 行为异常，删掉 filter.json 的 deny 规则即失效。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.27.0）
- `node --test test/*.test.mjs` → tests 216 / pass 215 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=38 fail=0

### 时间线（v0.27.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 20:08 | 找到官方 tools.restrict 省 token 路径 | dsh-windows-mcp 生产实现 |
| 2026-12-16 20:20 | 封装+接入+11 条测试 | 全量 215 pass |

### 回退（v0.27.0）
- 回退到 v0.26.0：`git checkout v0.26.0`

---

## v0.26.0 — 2026-12-16（MCP 连接状态从推断升级为 DSH 真实值）

### Changed
- MCP 连接状态此前按工具名前缀推断（🟡），现优先读 DSH 官方 `ctx.mcpManager.list()` 的真实状态（name/configured/status/attempt/closeConfirmed），原样透传、不解读枚举。
  证据：`plugin/index.js` 加 readMcpManager 回调；`plugin/api.js` buildState 真实优先 + statusReal 标记 + statusSource；`plugin/client.js` 显示原始状态值 + 来源徽标（● 真实 / ◇ 推断）。依据 dsh-mcp-manager README.zh.md:150「list() 返回各服务器 name/configured/实时 status」。
  原因：能力审计里 MCP 状态一直是唯一 🟡推断项；官方文档证实有真实 API。也顺带验证 v0.23.1 修复——README:240 明言行级 disabled:true 的服务器不被列出，与我们的修复一致。
  影响：真实状态可读时显示 DSH 原值（含 connecting/attempt 等细节）；读不到时 fail-open 回退推断并明确标"（推断）"；管理器里没有的服务器标 not-listed（可能是行级 disabled 未加载）。

### Added
- `test/mcp-real-status.test.mjs`：3 条（真实优先 / not-listed / 推断 fallback）。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.26.0）
- `node --test test/*.test.mjs` → tests 205 / pass 204 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=38 fail=0

### 时间线（v0.26.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:58 | 从官方 README 找到 mcpManager.list 真实状态 | README.zh.md:150 |
| 2026-12-16 20:05 | 真实状态优先 + 3 条测试 | 全量 204 pass |

### 回退（v0.26.0）
- 回退到 v0.25.1：`git checkout v0.25.1`

---

## v0.25.1 — 2026-12-16（修复过滤钩子被"无系统规则"跳过）

### Fixed
- v0.25.0 的 tools/pre-execute 钩子注册被放在 apply() 的"无启用系统规则就 return"之后，导致**只配 MCP 过滤规则、没配系统规则时钩子根本没注册**——过滤完全不生效。
  证据：集成测试 `test/filter-hook-integration.test.mjs` 用模拟 ctx 走完整 apply()，断言无系统规则时钩子仍注册 + 能按 filter.json 拦截；修复前 pass=0/fail=2，修复后 2/2。
  原因：战略复检发现连发 9 轮全是单元级测试，端到端接线从未验证；补集成测试立刻抓到这个真 bug。
  影响：filter inject 移到与 webServer API 同级（规则 return 之前），与系统规则彻底解耦。

### Added
- `test/filter-hook-integration.test.mjs`：2 条集成测试（钩子注册与拦截链路）。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.25.1）
- `node --test test/*.test.mjs` → tests 202 / pass 201 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=38 fail=0

### 时间线（v0.25.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:45 | 战略复检：发现端到端接线未验证 | 补集成测试 |
| 2026-12-16 19:48 | 集成测试抓到钩子被 return 跳过 | 修复，2/2 pass |

### 回退（v0.25.1）
- 回退到 v0.25.0：`git checkout v0.25.0`

---

## v0.25.0 — 2026-12-16（MCP 工具过滤用官方机制真实生效）

### Changed（从"不生效的展示"升级为真实拦截）
- 此前 filter.json 的规则只保存、不生效（shadow 未注入，UI 已诚实提示）。现改用 DSH 官方 `tools/pre-execute` waterfall：命中 deny / 不在 allow 名单的 `mcp__` 工具在**调用时**被 cancel。
  证据：`lib/mcp-preexec.mjs` 的 makePreExecHandler（7 条单测：放行/deny/allow/非mcp/尊重上游/损坏fail-open/next只调一次）；`plugin/index.js` 通过 ctx.inject(['tools']) 注册 tctx.on('tools/pre-execute', handler, {prepend:true})；`plugin/api.js` diagnose 新增 preExecHook 真实状态（读 events.jsonl 的 filter-hook 事件）。
  原因：能力审计发现 shadow monkeypatch 风险高，而官方 pre-execute 是安全拦截点（A-DSH22）。竞品核心卖点由此以安全方式实现。
  影响：配了规则才生效（天然 opt-in），无规则/损坏时 fail-open，不破坏宿主。**诚实边界**：拦的是"调用"，工具 schema 仍在上下文，不减少 token 占用——UI 提示已明确写清，不夸大。
- shadow 注入（lib/mcp-shadow.mjs）仍不启用，diagnose 的 shadowReady 字段保留仅供历史对照。

### Added
- `test/mcp-preexec.test.mjs`：7 条过滤 handler 单测。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.25.0）
- `node --test test/*.test.mjs` → tests 200 / pass 199 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=38 fail=0

### 时间线（v0.25.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:40 | 发现官方 tools/pre-execute 可硬拦工具调用 | A-DSH22 锚点 + dsh-autonomy 源码 |
| 2026-12-16 19:50 | 用官方机制替代高风险 shadow | 7 条单测 + 全量 199 pass |

### 回退（v0.25.0）
- 回退到 v0.24.0：`git checkout v0.24.0`

---

## v0.24.0 — 2026-12-16（备份清理 UI，最后一个内部端点接UI）

### Added
- 备份弹窗新增「清理旧备份」两步确认：先调 /prune?keep=10 展示规划（各 profile 保留/可删数、预计释放字节），用户点「确认删除 N 个」后才调 backup.prune (confirm:true)。
  证据：`plugin/client.js` 的 openPrune/doPrune/pruneBox；字段与 `lib/audit.mjs` planBackupPrune 的 totalDrop/totalBytesFreed/plan 对齐；verify-ui 38/38（新增清理入口断言）。
  原因：能力审计里最后一个"已实现但 UI 未调用"端点；pruneBackups 有完整安全设计（只删自家 .bak-pstack-triad* 白名单、保留最近 k 个、confirm 才真删）。
  影响：真正删除旧备份文件（不可逆），但需用户显式确认；别人的 .bak 一律不碰。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.24.0）
- `node --test test/*.test.mjs` → tests 193 / pass 192 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=38 fail=0

### 时间线（v0.24.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:32 | 核实 backup.prune 安全设计后接 UI | 两步确认，verify-ui 38/38 |

### 回退（v0.24.0）
- 回退到 v0.23.4：`git checkout v0.23.4`

---

## v0.23.4 — 2026-12-16（patch 写入加读-写一致性校验）

### Fixed
- `writeAtomic` 新增可选 `expected` 参数：rename 前复核文件仍等于"读到的原文"，不一致则拒绝覆盖——避免与 DSH Settings/HMR 并发写时后写覆盖先写（triad/02:473 指出的风险）。
  证据：`lib/actions.mjs` 的 5 处 patch 写入（mcp add/remove/toggle、skill-root add/remove）传入读取时的原文；新增 `test/concurrent-write.test.mjs`。
  原因：能力审计对照 DSH 官方机制文档发现本插件无 baseRevision，只有写后回读。
  影响：正常写入行为不变（全量 192 pass）；冲突时拒绝并删 tmp，不留半截文件。

### 验证边界（诚实标注）
- 已验证：正常写入路径无回归；两次独立调用之间外部改动 patch 时第二调用读到最新并保留外部改动；无 tmp 残留。
- 未做：同一次调用内"读后→rename 前"精确注入外部写的冲突分支单测（writeAtomic 非导出，注入成本高）。该分支目前仅代码审查，标"已修复未完全验证"。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.23.4）
- `node --test test/*.test.mjs` → tests 193 / pass 192 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=37 fail=0

### 时间线（v0.23.4）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:20 | 对照 triad/02:473 发现无并发校验 | writeAtomic 无 expected |
| 2026-12-16 19:28 | 加 expected 校验 + 2 条回归 | 全量 192 pass；冲突分支标未完全验证 |

### 回退（v0.23.4）
- 回退到 v0.23.3：`git checkout v0.23.3`

---

## v0.23.3 — 2026-12-16（修正过时的重启提示）

### Fixed
- `market.mjs` 的 install/upgrade 提示此前说"宿主需要重启才会加载新条目/新版"，与实测行为矛盾：actions.mjs:11 已实测改 config 值 3~6 秒触发 HMR 热重载，round3 也实测规则改动后无需重启即刻注入系统提示。旧文案会让用户白白重启 DSH。
  证据：`lib/market.mjs` 两处 note 改为"已写入配置；宿主 HMR 开启时约 3~6 秒热重载，HMR 关闭或加载失败才需重启（可用注入证据面板核对）"；新增回归测试断言源码不再有旧文案。依据 triad/02 §"热重载期望落空"+ 本地实测。
  原因：能力审计对照 DSH 官方机制文档，发现口径不一致会让用户误判生效时机。
  影响：仅文案，不改变写入行为；把"必然重启"改为"条件性重启"并给出核对入口。

### Added
- `test/market-reload-note.test.mjs`：2 条回归（无过时重启文案 / 两处均有热重载口径）。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.23.3）
- `node --test test/*.test.mjs` → tests 191 / pass 190 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=37 fail=0

### 时间线（v0.23.3）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:25 | 对照 triad/02:479 发现重启文案过时 | 与实测 HMR 矛盾 |
| 2026-12-16 19:30 | 修正文案 + 2 条回归 | 全量 190 pass |

### 回退（v0.23.3）
- 回退到 v0.23.2：`git checkout v0.23.2`

---

## v0.23.2 — 2026-12-16（serverName 正则对齐 DSH，修复加载失败）

### Fixed
- `mcp.add` / 市场安装的 serverName 校验此前用 `[A-Za-z0-9_.-]+`（允许点、无长度上限），而 DSH `dsh-mcp-client` 的 config.ts:26 要求 `^[A-Za-z0-9_-]{1,32}$`。含点或超长的名字被写进 patch 后 DSH 加载失败——又一次"写进去了但没生效"。
  证据：`lib/actions.mjs` 与 `lib/market.mjs` 统一改为 DSH 官方正则；市场生成的 serverName 上限从 60 改为 32；实测 bad.name / 40 字符名在修复前均被 ACCEPTED，修复后被拒绝且不写 patch。依据 triad/02 §"serverName 过宽"。
  原因：能力审计对照 DSH 官方机制文档，逐个核对针对本插件的负面判断。
  影响：用户不能再创建 DSH 加载不了的 MCP 名；已有含点旧条目不受影响（只拦新增）。

### Added
- `test/servername-validation.test.mjs`：4 条回归（合法名通过 / 含点拒绝 / 超长拒绝 / 空名拒绝）。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.23.2）
- `node --test test/*.test.mjs` → tests 189 / pass 188 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=37 fail=0

### 时间线（v0.23.2）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:12 | 扫描 02 文档找到 serverName 过宽判断 | triad/02:470 |
| 2026-12-16 19:18 | 统一正则 + 4 条回归测试 | 实测拒绝非法名，全量 188 pass |

### 回退（v0.23.2）
- 回退到 v0.23.1：`git checkout v0.23.1`

---

## v0.23.1 — 2026-12-16（修复 MCP 启停是无效开关）

### Fixed
- `mcp.toggle` 此前把 `disabled: true` 写在 config 内部（command 前，8 空格缩进），但 dsh-mcp-client 的 config schema 没有该字段、无代码读取——等于没关；parsePatch 却读成已禁用，列表显示"停用"但实际仍启用。竞品都有真实 MCP 启停，我们声称有（v0.5.5）却是假的。
  证据：`lib/actions.mjs` 的 renderMcpBlock/actMcp.toggle 改为把 disabled 写在行级（与 id/name 同级，config 之前）；实测生成的块为 `    - id: ...\n      name: ...\n      disabled: true\n      config:`；parsePatch 回读 disabled=true。依据 work/refs/triad/02_skill_mcp_mechanisms.md §3.7（行级 disabled 才有效、config.disabled 无代码读取）。
  原因：能力审计对照竞品 + DSH 官方机制文档时发现这个长期潜伏的假功能。
  影响：MCP 启停现在真实生效（重载后 DSH 跳过该行）；新增回归测试断言 disabled 必须行级。

### Added
- `test/mcp-toggle.test.mjs` 新增断言：disabled 必须在 id/name 之后、config 之前，且缩进同级——让这类"缩进位置错误"永远可被测试发现。

### Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.23.1）
- `node --test test/*.test.mjs` → tests 185 / pass 184 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=37 fail=0
- mcp-toggle 专项 4/4

### 时间线（v0.23.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 19:00 | 对照 02 文档发现 mcp.toggle 是无效开关 | §3.7 明证 |
| 2026-12-16 19:08 | 改为行级 disabled + 回归测试 | 实测块结构正确，parsePatch 读回 true |

### 回退（v0.23.1）
- 回退到 v0.23.0：`git checkout v0.23.0`

---

## v0.23.0 — 2026-12-16（规则页从只读改为可编辑）

### Changed（行为反转，按模板标 MAJOR 级变更但版本按 minor 递增）
- 规则页原为只读（注释明确"本页不提供任何写入入口"），现补全编辑能力：新增 / 编辑 / 删除 / 启停，分别调 rule.add / rule.update / rule.remove / rule.toggle。
  证据：实测 `runAction('rule.add')` 写入 .pstack-triad/rules.json（233B）+ 触发 reload（stamp 变更），且规则真实出现在模型系统提示的 `<!--pstack-triad:rules:v1-->` 块中——这是 DSH 真实生效的铁证。删除后该块消失（已清理测试规则，rules.json 恢复 rules:[]）。
  原因：能力审计发现后端 rule 动作完整可用且真实生效，但 UI 只读让用户无法使用——这是"DSH 真实生效但插件缺失"的功能缺口，符合新目标判据。
  影响：规则编辑会真实改变模型行为（注入系统提示），操作后自动 load 刷新；误写可通过删除回滚。

### Added / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.23.0）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=37 fail=0（新增 4 条：新增/编辑/删除入口 + 真实注入声明）

### 时间线（v0.23.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 18:58 | 实测 rule.add 注入系统提示 | 铁证：rules 块出现，删除后消失 |
| 2026-12-16 19:05 | 规则页改为可编辑 | verify-ui 37/37，全量 183 pass |

### 回退（v0.23.0）
- 回退到 v0.22.2：`git checkout v0.22.2`

---

## v0.22.2 — 2026-12-16（上下文成本审计面板）

### Added
- 头部新增「成本」按钮 → 弹窗显示 /audit 的真实审计结果：常驻 tokens 合计（规则段 + 技能目录 + 宿主内置 skill）、按需 SKILL.md 正文 tokens、MCP 台数（工具 schema 静态不可测、明确未计入）、热点 top5、findings 与口径 caveat。
  证据：`plugin/client.js` 的 openCost / costBox；已有 `plugin/api.js` /audit 与 `lib/audit.mjs` auditCost；全量 `node --test` → tests 184 / pass 183 / fail 0。
  原因：能力审计发现 /audit 已实现但 UI 未调用。它读 DSH 真实配置算上下文占用，且自身明确标注口径与不可测项（不虚假计数），符合可证伪原则。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.22.2）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.22.2）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 15:30 | 接 /audit 为成本审计面板 | verify-ui 34/34 |

### 回退（v0.22.2）
- 回退到 v0.22.1：`git checkout v0.22.1`

---

## v0.22.1 — 2026-12-16（注入证据面板）

### Added
- 头部新增「注入证据」按钮 → 弹窗显示插件 apply() 的真实执行记录（/events?limit=30）：✅ section 已注入规则（order/bytes/条数）、⚪ idle 未注入原因、❌ api/inject/section 错误。每条带时间戳。
  证据：`plugin/client.js` 的 openEvents / eventsBox；已有 `plugin/api.js` /events 端点与 `tailEvents()`；全量 `node --test` → tests 184 / pass 183 / fail 0。
  原因：能力审计发现 /events 已实现但 UI 未调用。它记录 systemPrompt.section() 的真实注入结果——正是用户反复关心的"规则到底有没有被 DSH 加载"的直接证据。实测本机 events.jsonl 显示 idle:no enabled rules，state.section 为 null，rules.json 不存在——即 DSH 当前确实没有加载任何自定义规则。
  影响：只读展示，不改配置。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.22.1）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.22.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 15:20 | 接 /events 为注入证据面板 | verify-ui 34/34 |

### 回退（v0.22.1）
- 回退到 v0.22.0：`git checkout v0.22.0`

---

## v0.22.0 — 2026-12-16（配置漂移面板）

### Added
- 头部新增「漂移」按钮 → 弹窗对比基线快照与当前 DSH 配置：profile patch 的 sha8/字节/条目数变化、技能与 MCP 增删名单。无基线时提示并提供「重建基线」按钮（调 /drift?snapshot=1）。
  证据：`plugin/client.js` 的 openDrift / driftBox；已有 `plugin/api.js` /drift 端点与 `lib/audit.mjs` diffBaseline；全量 `node --test` → tests 184 / pass 183 / fail 0。
  原因：能力审计发现 /audit /drift /prune /events 四个端点已实现但 UI 从未调用。/drift 比对的是 DSH 真实配置（profile/patch/skills/mcp），对排查"配置何时被改"真实有效。
  影响：只读比对 + 显式重建基线，不改 DSH 配置。

### Added（文档）
- `work/refs/pstack-triad-capability-audit.md`：能力清单与生效性审计（判据=DSH 真实加载/执行）。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.22.0）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.22.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 15:00 | 新目标 round1：建立能力清单审计 | capability-audit.md 落盘 |
| 2026-12-16 15:10 | 把 /drift 真实能力接进 UI | verify-ui 34/34 |

### 回退（v0.22.0）
- 回退到 v0.21.1：`git checkout v0.21.1`

---

## v0.21.1 — 2026-12-16（技能页自证数据来源）

### Changed
- 技能页顶部固定显示来源说明：只列 DSH 实际加载的技能（宿主内置 + 插件自带 + ~/.dsh/skills + 项目 .dsh/.agents），并明示不列 Claude/Codex/CodeBuddy 等其他客户端目录（对 DSH 不生效）。
  证据：`plugin/client.js` 技能页 banner；全量 `node --test` → tests 184 / pass 183 / fail 0。
  原因：用户多次反馈界面仍看到 codebuddy 技能。实测确认当前代码（src/发布/DSH node_modules 三处均 v0.21.0）buildState 输出 25 个技能、0 个 codebuddy 条目——问题在于运行界面可能是旧缓存。固定来源说明让用户一眼可核对版本（头部 v0.21.1）与数据范围。

### Added / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.21.1）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 回退（v0.21.1）
- 回退到 v0.21.0：`git checkout v0.21.0`

---

## v0.21.0 — 2026-12-16（技能列表只显示 DSH 实际加载的来源）

### Removed
- 移除 v0.5.6 加入的 13 个其他客户端技能扫描根（claude/codex/cursor/copilot/opencode/windsurf/trae/qoder/roo/codebuddy/workbuddy/openclaw）。
  证据：`plugin/api.js` 删除 AGENT_HOME_SOURCES / AGENT_PROJECT_SOURCES 两块；`test/skills-sources.test.mjs` 回归断言 codebuddy 技能不再出现 → pass。
  原因：用户指出——插件是给 DSH 用的，其他客户端的技能目录 DSH 根本不加载（实测 ~/.codebuddy/skills 有 64 个目录，当前会话可用技能里一个都没有），展示它们既不生效又误导。
  影响：技能页只显示 DSH 真实会加载的来源（宿主内置 + profile + .dsh/.agents 用户与项目根）。规则页无变化——本来就只显示 DSH 通过 systemPrompt.section() 注入的规则。

### Added / Changed / Fixed / Deprecated / Security / Performance
（无）

### 验证（v0.21.0）
- `node --test test/*.test.mjs` → tests 184 / pass 183 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.21.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 14:20 | 用户质疑跨客户端技能的加载效果与意义 | 实测确认不生效，决定移除 |
| 2026-12-16 14:25 | 删除扫描根 + 作用域回归测试 | 回归 pass，全量 183 pass |

### 回退（v0.21.0）
- 回退到 v0.20.3：`git checkout v0.20.3`

---

## v0.20.3 — 2026-12-16（过滤规则未生效的诚实提示）

### Fixed
- 过滤规则编辑弹窗此前让用户以为"保存即生效"，但 shadow 尚未注入宿主工具注册表，规则实际不生效。
  证据：`plugin/client.js` 弹窗顶部橙色提示条 + 「查看生效诊断」按钮（调 /mcp/filter/diagnose 显示 shadowReady、tools 可访问性、已存规则数、启用中服务器）。
  原因：模板 v2「可证伪」原则——不能让用户误以为未生效的功能已生效。
  影响：纯提示，不改变过滤机制。

### Added / Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.20.3）
- `node --test test/*.test.mjs` → tests 185 / pass 185 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.20.3）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 14:00 | 审查发现过滤 UI 缺"未生效"提示 | verify-ui 34/34 |

### 回退（v0.20.3）
- 回退到 v0.20.2：`git checkout v0.20.2`

---

## v0.20.2 — 2026-12-16（修：MCP 导入配置解析破坏命令字符串）

### Fixed
- `parseJsonLoose` 原用正则 `,(\s*[}\]])` 去尾逗号，不区分字符串内外，会把命令 `"echo a,}"` 改成 `"echo a}"`，也会把字符串里的 `//`、`/* */` 当注释删掉——直接破坏导入的 MCP 命令。
  证据：`lib/mcp-import.mjs` 改为状态机（inStr/quote/esc，只在字符串外处理注释与尾逗号）；`test/mcp-import.test.mjs` 新增 3 条回归 → 9 pass；全量 `node --test` → tests 185 / pass 185 / fail 0 / skipped 1。
  原因：代码审查 + 实机复现（`echo a,}` 被改坏）。
  影响：MCP 导入解析更可靠；字符串内的逗号/括号/注释符号不再被破坏。

### Added / Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.20.2）
- `node --test test/*.test.mjs` → tests 185 / pass 185 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.20.2）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 14:35 | 代码审查发现 parseJsonLoose 破坏命令字符串 | test/mcp-import 9 pass |

### 回退（v0.20.2）
- 回退到 v0.20.1：`git checkout v0.20.1`

---

## v0.20.1 — 2026-12-16（修：同名技能/ MCP 合并时 scope 取最具体）

### Fixed
- `mergeSkills` / `mergeMcp` 去重同名条目时，scope 取第一个条目的值。同名技能同时出现在 user-dsh（global）与某 profile（session）时，作用域筛选会归错层。
  证据：`plugin/client.js` 的 SCOPE_RANK/pickScope + scopes 数组；`tools/verify-ui.mjs` 新增断言 → pass=34 fail=0。
  原因：v0.16.0 引入 scope 后，去重逻辑未同步聚合。
  影响：合并条目新增 `scopes` 数组，主 `scope` 取最具体（session > project > global）；筛选行为更准确。

### Added / Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.20.1）
- `node --test test/*.test.mjs` → tests 182 / pass 182 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=34 fail=0

### 时间线（v0.20.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 14:20 | 代码审查发现 mergeSkills scope 取首个的问题 | verify-ui 34/34 |

### 回退（v0.20.1）
- 回退到 v0.20.0：`git checkout v0.20.0`

---

## v0.20.0 — 2026-12-16（shadow 注入机制可证伪化 + 只读诊断）

### Added
- `lib/mcp-shadow.mjs`：tools.register 阴影安装封装（竞品同思路），装后回读验证、decide 抛错 fail-open、restore 精确还原。6 条测试覆盖（放行/拦截/还原/fail-open/无服务/不可写）。
  证据：`test/mcp-shadow.test.mjs` 6 pass。
  原因：host shadow 是过滤链路最后一环，但 monkeypatch 宿主全局服务风险高，先做成可独立测试的模块。
  影响：默认不安装到真实宿主。
- `GET /mcp/filter/diagnose`：只读诊断 tools 服务是否可访问、register 是否可写、shadowReady、已保存规则数、启用中的服务器，并给出"默认未启用"的说明。
  证据：`plugin/index.js` 的 inspectTools + `plugin/api.js`；全量 `node --test` → tests 182 / pass 182 / fail 0 / skipped 1。
  影响：只读，无副作用。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.20.0）
- `node --test test/*.test.mjs` → tests 182 / pass 182 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=33 fail=0

### 时间线（v0.20.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 14:00 | 读竞品 installShadow，做成可证伪模块 + 只读诊断 | test/mcp-shadow 6 pass |

### 诚实缺口
- shadow 未接入真实宿主：加载顺序/生命周期未实测，monkeypatch 故障面是全局工具注册，需证据后再决定。

### 回退（v0.20.0）
- 回退到 v0.19.0：`git checkout v0.19.0`

---

## v0.19.0 — 2026-12-16（过滤规则编辑 UI）

### Added
- MCP 页签新增「工具过滤」按钮 → 弹窗列出每个 MCP 服务器的工具，可切换 off/不过滤、allow/仅允许勾选、deny/屏蔽勾选，勾选具体工具，点「保存」写入 filter.json。
  证据：`plugin/client.js` 的 openFilter / saveFilter / filterBox 弹窗；全量 `node --test` → tests 176 / pass 176 / fail 0 / skipped 1。
  原因：v0.18.0 的规则持久化只有 API，没有 UI，用户无法设置。
  影响：规则本身仍不生效于工具注册表（host shadow 注入未做），但可保存、可经 /mcp/filter/preview 预判效果。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.19.0）
- `node --test test/*.test.mjs` → tests 176 / pass 176 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=33 fail=0

### 时间线（v0.19.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 13:50 | 加过滤规则编辑弹窗 + 保存 | verify-ui 33/33 |

### 回退（v0.19.0）
- 回退到 v0.18.0：`git checkout v0.18.0`

---

## v0.18.0 — 2026-12-16（过滤规则持久化 filter.json）

### Added
- `lib/filter-store.mjs`：读写 stateDir/filter.json（{version,rules}），normalizeRules 校验 mode/serverName/tools，原子写（tmp→回读→rename）+ 写前 .bak。
  证据：`test/filter-store.test.mjs` 6 pass。
  原因：v0.17.0 的过滤规则只能经请求体传入，无法保存；持久化是 host shadow 注入前的必要基础设施。
  影响：filter.json 独立存放，不进 system prompt、不碰 rules.json。
- `GET /mcp/filter/rules` 读规则；`POST /mcp/filter/rules/save` 保存；`/mcp/filter/preview` 未传 rules 时默认用已保存规则。
  证据：`plugin/api.js`；全量 `node --test` → tests 176 / pass 176 / fail 0 / skipped 1。
  影响：无。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.18.0）
- `node --test test/*.test.mjs` → tests 176 / pass 176 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=33 fail=0

### 时间线（v0.18.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 13:35 | 加 filter-store 持久化 + 读写端点 | test/filter-store 6 pass |

### 回退（v0.18.0）
- 回退到 v0.17.0：`git checkout v0.17.0`

---

## v0.17.0 — 2026-12-16（MCP 工具过滤规则引擎 + 只读预览）

### Added
- `lib/mcp-filter.mjs` 纯规则引擎：matchServer（最长前缀）、ruleValid（off/缺失/空 allowlist 不过滤）、judge（allow/deny，fail-open）。
  证据：`test/mcp-filter.test.mjs` 8 pass。
  原因：竞品有 MCP 工具过滤；本插件此前没有。先把可证伪的规则逻辑做出来，host shadow 注入留作下一步架构改造。
  影响：纯函数，无副作用。
- `POST /mcp/filter/preview`：给定 rules 预判当前工具注册表里每个 mcp__ 工具的放行/拦截（只读，不装 shadow、不改状态）。
  证据：`plugin/api.js`；全量 `node --test` → tests 170 / pass 170 / fail 0 / skipped 1。
  影响：无。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.17.0）
- `node --test test/*.test.mjs` → tests 170 / pass 170 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=33 fail=0

### 时间线（v0.17.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 13:30 | 读竞品 filter.js 语义，写规则引擎 + 8 测试 | test/mcp-filter 8 pass |

### 回退（v0.17.0）
- 回退到 v0.16.0：`git checkout v0.16.0`

---

## v0.16.0 — 2026-12-16（作用域视图：全局/项目/会话，只读）

### Added
- `lib/scope-view.mjs` 的 `scopeOf` / `annotateScopes` / `scopeCounts`：按 source/profile 线索把技能与 MCP 标注为 global/project/session。
  证据：`test/scope-view.test.mjs` 6 pass；本机实测 buildState → skills {global:67, project:0, session:18}、mcp {session:1}。
  原因：竞品提供全局/项目/会话三层管理；本插件此前没有层级概念。
  影响：只读展示视图——不改写 loader 行、不写会话作用域。真正的三层分别启停属更大架构改造，未在本版实现。
- `buildState` 给技能与 MCP 附 `scope` 并输出 `state.scopes`；技能页/MCP 页 Toolbar 增加「全部层级/全局/项目/会话」筛选；头部显示层级计数。
  证据：`plugin/client.js` 的 filterItems 第 5 参数 + Toolbar；`tools/verify-ui.mjs` 新增 2 断言 → pass=33。
  影响：filterItems 的 scope 参数可选，3 参数旧调用行为不变。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.16.0）
- `node --test test/*.test.mjs` → tests 162 / pass 162 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=33 fail=0

### 时间线（v0.16.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 13:05 | 设计只读 scope 视图（不写 loader 行） | 决策记录 |
| 2026-12-16 13:15 | scope-view 6 测试 + UI 筛选 | verify-ui 33/33 |

### 回退（v0.16.0）
- 回退到 v0.15.0：`git checkout v0.15.0`

---
## v0.15.0 — 2026-12-16（修：MCP 工具归属 longest-prefix）

### Fixed
- `groupMcpTools` 原按第一个 `__` 分割归属，两名服务器 `github` 与 `github__enterprise` 共存时工具 `mcp__github__enterprise__status` 会误归 `github`。改为传入 serverNames 时用最长前缀匹配（竞品 filter.js 的真实教训）。
  证据：`lib/mcp-tools.mjs` 的 ownerOf；`test/mcp-tools.test.mjs` 新增回归 pass；全量 `node --test` → tests 156 / pass 156 / fail 0 / skipped 1。
  原因：代码审查竞品 filter.js 发现；工具清单与状态此前会错误归属。
  影响：`/mcp/tools` 与 buildState 均传 serverNames；无 serverNames 时退回旧分割逻辑，不破坏既有调用。

### Added / Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.15.0）
- `node --test test/*.test.mjs` → tests 156 / pass 156 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.15.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 13:10 | 审查竞品 filter.js 发现最长前缀归属问题 | test/mcp-tools 5 pass |

### 回退（v0.15.0）
- 回退到 v0.14.0：`git checkout v0.14.0`

---

## v0.14.0 — 2026-12-16（MCP 重连：disable→enable）

### Added
- `mcp.reconnect`：对自家 MCP 行做 disable→enable 两次写入，让宿主 Loader 重新挂载服务器；原本 disabled 的行会 3 步恢复到 disabled 净状态。
  证据：`lib/actions.mjs` 的 actMcp('reconnect')；`test/mcp-reconnect.test.mjs` 3 pass（启用/禁用/不存在）。
  原因：竞品有「一键重连」；本插件此前只能启停，无法让连接已放弃的 MCP 恢复。
  影响：只对 `pstack-triad-mcp-*` 自家行；重连后状态变化经 15 秒刷新或手动刷新可见。

- MCP 卡片新增「重连」按钮（仅自家行且未停用时显示）。证据：`plugin/client.js` 的 doReconnect / onReconnect。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.14.0）
- `node --test test/*.test.mjs` → tests 155 / pass 155 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.14.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 12:55 | 读竞品 reconnect.js 确认 toggle 两次方案 | dist/mcp/reconnect.js |
| 2026-12-16 13:00 | 实现 mcp.reconnect + 卡片按钮 + 3 测试 | test/mcp-reconnect 3 pass |

### 回退（v0.14.0）
- 回退到 v0.13.0：`git checkout v0.13.0`

---

## v0.13.0 — 2026-12-16（MCP 连接状态推断）

### Added
- `computeMcpStatus(servers, toolServers)` 纯函数：disabled -> disabled；有工具 -> ready；无工具 -> unmounted。
  证据：`lib/mcp-status.mjs`；`test/mcp-status.test.mjs` 4 pass。
  原因：竞品有连接状态圆点；本插件此前只有停用标签。
  影响：只读推断，不建真实连接。

- `buildState` 给每个 MCP 条目附 `status`（来自工具注册表）；`GET /mcp/tools` 也返回 status 映射；MCP 卡片显示「● 可用 / ○ 未挂载 / ⛔ 停用」标签。
  证据：`plugin/api.js` 的 mcpStatusOf / buildState；`plugin/client.js` 的 ItemCard；全量 `node --test` → tests 152 / pass 152 / fail 0 / skipped 1。
  原因：同缺口。
  影响：读不到注册表时全部 unmounted，不抛错、不影响主流程。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.13.0）
- `node --test test/*.test.mjs` → tests 152 / pass 152 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.13.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 12:50 | 加 computeMcpStatus + buildState 接入 + 卡片标签 | test/mcp-status 4 pass |

### 回退（v0.13.0）
- 回退到 v0.12.0：`git checkout v0.12.0`

---

## v0.12.0 — 2026-12-16（MCP 工具清单：读宿主工具注册表）

### Added
- `GET /mcp/tools`：从宿主工具注册表（`ctx.get('tools')` → `schemas()` 或 `getAll()`）读 `mcp__<server>__*` 工具并按服务器分组（`groupMcpTools` 纯函数）。
  证据：`lib/mcp-tools.mjs`；`plugin/index.js` 的 `readTools`；`plugin/api.js` 的 `/mcp/tools`；`test/mcp-tools.test.mjs` 4 pass。
  原因：竞品能看每个 MCP 实际注册了哪些工具；本插件此前只能看到「服务器存在」。
  影响：只读；读不到工具注册表时返回 reason（service-missing / api-missing / read-failed / bad-shape）并原样显示。

- MCP 页签新增「工具清单」按钮 → 弹窗按服务器显示工具数量与工具名。
  证据：`plugin/client.js` 的 openMcpTools / toolsBox。
  原因：同上。
  影响：无。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.12.0）
- `node --test test/*.test.mjs` → tests 148 / pass 148 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.12.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 09:30 | 读 dsh-tools 接口确认 getAll/schemas | tools030 类型定义 |
| 2026-12-16 09:40 | 写 groupMcpTools + readTools + UI 弹窗 | test/mcp-tools 4 pass |

### 回退（v0.12.0）
- 回退到 v0.11.0：`git checkout v0.11.0`

---

## v0.11.0 — 2026-12-16（技能重命名）

### Added
- `skill.rename`：重命名用户级技能——改目录名 + 更新 SKILL.md frontmatter 的 name；写前 snapshot、非法/重名拒绝、缺 frontmatter 或写失败自动回滚目录。
  证据：`lib/actions.mjs` 的 actSkillFile('rename')；`test/skill-rename.test.mjs` 4 pass。
  原因：竞品（j62268781-alt 等）有新建/重命名/删除；本插件此前只有新建/编辑/删除。
  影响：只对 ~/.dsh/skills 内的技能；其它来源不动。

- 详情弹窗（user-dsh 技能）新增「重命名」按钮 → 弹窗输入新名字 → 调 `skill.rename`。
  证据：`plugin/client.js` 的 openRenameSkill / saveSkillBox rename 分支。
  原因：同缺口。
  影响：无。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.11.0）
- `node --test test/*.test.mjs` → tests 144 / pass 144 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.11.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 09:20 | 加 skill.rename 后端 + 前端 + 4 条测试 | test/skill-rename 4 pass |

### 回退（v0.11.0）
- 回退到 v0.10.0：`git checkout v0.10.0`

---

## v0.10.0 — 2026-12-16（冲突与扫描错误视图）

### Added
- 头部新增「冲突 N」按钮 → 弹窗列出 `state.conflicts`（跨 profile 同名技能 / 同名 MCP / 重复 loader id）与 `state.errors`（扫描错误）。
  证据：`plugin/client.js` 的 conflictSummary / openConflicts；`tools/verify-ui.mjs` 新增断言 → pass=31 fail=0。
  原因：`crossProfileConflicts` 后端自早期就产出 `state.conflicts`，但 UI 从没展示——用户看不到冲突。
  影响：只读展示，不写任何文件。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.10.0）
- `node --test test/*.test.mjs` → tests 140 / pass 140 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=31 fail=0

### 时间线（v0.10.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 09:25 | 加 conflictSummary 纯函数 + 冲突按钮 + 弹窗 + verify-ui 断言 | verify-ui 31/31 |

### 回退（v0.10.0）
- 回退到 v0.9.1：`git checkout v0.9.1`

---

## v0.9.1 — 2026-12-16（修：buildState 丢 disabled 字段）

### Fixed
- `buildState` 的 profile 技能条目漏带 `disabled`（与 `sha8`）字段：api.js 用显式字段构造 out.skills 时没包含 scanSkillsDir 返回的 disabled。
  证据：`plugin/api.js` 的 out.skills.push 加 `disabled: !!s.disabled, sha8: s.sha8 || null`；`test/api-state-disabled.test.mjs` 2 pass（修复前 disabled 为 undefined）。
  原因：代码审查发现；scanSkillsDir 自 v0.5.4 起返回 disabled，但 api.js 构造输出时漏了字段。
  影响：技能卡片「已停用」标签、模型视角名单、启停按钮文案；修复后 profile 技能正确显示停用状态。

### Added / Changed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.9.1）
- `node --test test/*.test.mjs` → tests 140 / pass 140 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=30 fail=0

### 时间线（v0.9.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 09:15 | 代码审查发现 disabled 字段被丢 | test/api-state-disabled 2 pass |

### 回退（v0.9.1）
- 回退到 v0.9.0：`git checkout v0.9.0`

---

## v0.9.0 — 2026-12-16（模型视角核对：技能可见性）

### Added
- 技能页新增「模型视角」按钮 → 弹窗按 `disabled` 字段把技能分成「模型可见」与「已停用」两个名单（`modelView` 纯函数）。
  证据：`plugin/client.js` 的 modelView / openModelView；`tools/verify-ui.mjs` 新增断言 → pass=30 fail=0。
  原因：竞品 @awoodwhale 有「核对模型视角」；本插件能启停技能却看不到「当前模型能看到哪些技能」。
  影响：只读展示，不写任何文件；按 frontmatter `disable-model-invocation` 判定。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.9.0）
- `node --test test/*.test.mjs` → tests 138 / pass 138 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=30 fail=0（新增 modelView 断言）

### 时间线（v0.9.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 09:05 | 加 modelView 纯函数 + 按钮 + 弹窗 + verify-ui 断言 | verify-ui 30/30 |

### 回退（v0.9.0）
- 回退到 v0.8.0：`git checkout v0.8.0`

---

## v0.8.0 — 2026-12-16（备份与还原 UI，含技能目录备份）

### Added
- 头部新增「备份」按钮 → 弹窗列出 profile 目录的 .bak 备份 + 用户级技能目录的 `SKILL.md.bak-*`（kind=skill），每个可一键「还原」。
  证据：`plugin/client.js` 的 openBackups / doRestoreBackup；`lib/actions.mjs` 的 listBackups / restoreBackup 技能分支；`test/backup-skill.test.mjs` 4 pass；全量 `node --test` → tests 138 / pass 138 / fail 0 / skipped 1。
  原因：之前备份/还原只有 CLI，UI 没有入口；技能 CRUD 产生的 `SKILL.md.bak-*` 也不在 listBackups 的扫描范围。
  影响：还原必须 `confirm:true`；技能备份路径越界被 REFUSE；还原前对现有 SKILL.md 先生成 safety 快照。

### Changed
- listBackups 条目新增 `kind: 'profile' | 'skill'`（旧字段保持不变）。
  证据：`lib/actions.mjs`。
  原因：区分备份来源。
  影响：无。

### 验证（v0.8.0）
- `node --test test/*.test.mjs` → tests 138 / pass 138 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.8.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 02:20 | listBackups/restoreBackup 支持技能备份 | `test/backup-skill.test.mjs` 4 pass |
| 2026-12-16 02:25 | 前端「备份」按钮与还原弹窗 | 全量 138 tests；verify-ui 29/29 |

### 回退（v0.8.0）
- 回退到 v0.7.0：`git checkout v0.7.0`

---

## v0.7.0 — 2026-12-16（MCP 导入：14 个 Agent 配置来源）

### Added
- 新增 `lib/mcp-import.mjs`（`scanMcpImports`）+ `GET /import/mcp` + MCP 页签的「＋ 导入其他 Agent 的 MCP」按钮与弹窗：列出检测到的其他 Agent 配置，一键 `mcp.add` 导入。
  证据：`lib/mcp-import.mjs`；`plugin/api.js` 的 `/import/mcp`；`plugin/client.js` 的 openMcpImport/doImportMcp；`test/mcp-import.test.mjs` 6 pass。
  原因：竞品（j62268781-alt、free-lzj/dsh-agent-import）支持从外部配置导入 MCP；本插件此前只能从「发现」市场安装。
  影响：14 个来源（claude/cursor/gemini/opencode/kimi/qoder/qwen/continue/vscode/windsurf/zed/crush/mimocode/antigravity）；只支持 stdio，URL 型服务器显示为「跳过」；解析容错（注释/尾逗号/坏 JSON 进 error 字段）。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.7.0）
- `node --test test/*.test.mjs` → tests 134 / pass 134 / fail 0 / skipped 1（含新增 mcp-import 6 条）
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.7.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 02:00 | 读竞品 j62268781-alt 的 import/sources.js（26 来源） | 采纳其中 14 个 JSON 来源 |
| 2026-12-16 02:05 | 写 mcp-import.mjs + 测试 + API + UI | `test/mcp-import.test.mjs` 6 pass |

### 回退（v0.7.0）
- 回退到 v0.6.0：`git checkout v0.6.0`

---

## v0.6.0 — 2026-12-16（技能 CRUD：新建/编辑/删除）

### Added
- 技能页新增「＋ 新建技能」按钮：`POST /action {op:'skill.create', name, description, body}` 在 `~/.dsh/skills/<name>/SKILL.md` 生成标准 frontmatter 文件。
  证据：`lib/actions.mjs` 的 `actSkillFile`；`test/skill-crud.test.mjs` 6 pass。
  原因：竞品（awoodwhale、max-null、j62268781-alt）都有技能新建/编辑/删除；本插件此前只有查看与启停。
  影响：只写用户级技能根 `~/.dsh/skills`，不碰插件/宿主/其他 Agent 目录；新技能在下次扫描（15 秒/窗口聚焦）出现。

- 技能详情弹窗（仅 `source === 'user-dsh'` 的技能）新增「编辑」「删除」：
  编辑 = `GET /skill/read` 取全文 → 弹窗 textarea 保存 → `skill.update`（写前 snapshot `.bak`，写后校验 frontmatter）；
  删除 = 确认后 `skill.delete`，只删 `SKILL.md`，同目录留 `SKILL.md.bak-pstack-triad-manual-<时间戳>` 可手动恢复。
  证据：`plugin/client.js` 的 openEditSkill / saveSkillBox / askDeleteSkill；`plugin/api.js` 的 `/skill/read`；`test/skill-crud.test.mjs`。
  原因：同缺口。
  影响：越界路径（不在 ~/.dsh/skills 内）被 `assertUserSkillFile` 拒绝（REFUSE）。

### Changed
- 版本判据纠正：v0.5.4–v0.5.6 的新增功能本应升 MINOR；本轮起按模板用 0.6.0。
  证据：`work/refs/github-交付模板.md` 第一节（MINOR = 新增工具/视图/机制且旧配置可用）。
  原因：模板要求。
  影响：无行为变化，仅版本号语义。

### Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.6.0）
- `node --test test/*.test.mjs` → tests 129 / pass 128 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.6.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 01:40 | 实现 actSkillFile（create/update/delete）+ /skill/read | `test/skill-crud.test.mjs` 6 pass |
| 2026-12-16 01:55 | 前端接入新建按钮与编辑/删除弹窗 | verify-ui 29/29；全量 129 tests |

### 回退（v0.6.0）
- 回退到 v0.5.6：`git checkout v0.5.6`；已创建/修改的技能文件需手工还原（同目录 `.bak-pstack-triad-manual-*`）。

---

## v0.5.6 — 2026-12-16（技能多来源：13 个 Agent 目录）

### Added
- 技能扫描新增 13 个 coding agent 的用户级目录 + 12 个项目级目录（claude/codex/gemini/cursor/copilot/opencode/windsurf/trae/qoder/roo/codebuddy/workbuddy/openclaw），来源记 `user-*` / `project-*`；同名时 DSH/通用来源优先（先到先得）。
  证据：`plugin/api.js` 的 AGENT_HOME_SOURCES / AGENT_PROJECT_SOURCES；`test/skills-sources.test.mjs` 3 pass；全量 `node --test` → tests 123 / pass 122 / fail 0 / skipped 1。
  原因：竞品 @awoodwhale/dsh-skill-mcp-manager 读 15 个 agent 来源，本插件此前只扫 DSH + .agents 的用户/项目 4 个根。
  影响：本机其他 Agent 的技能默认可看见（origin third-party）；未安装的目录不产生条目。

### Changed / Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.5.6）
- `node --test test/*.test.mjs` → tests 123 / pass 122 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.5.6）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 01:30 | 读竞品 sources.js 的 SOURCE_CATALOG（15 来源） | awoodwhale/dsh-skill-mcp-manager lib/sources.js |
| 2026-12-16 01:35 | 加 13 个用户级 + 12 个项目级 Agent 技能目录 | `test/skills-sources.test.mjs` 3 pass |

### 回退（v0.5.6）
- 回退到 v0.5.5：`git checkout v0.5.5`

---

## v0.5.5 — 2026-12-16（MCP 启停接入 UI，自家行）

### Added
- MCP 卡片新增「停用/启用」按钮：调用 `POST /action {op:'mcp.toggle', serverName, disabled}`，仅对自家具名行 `pstack-triad-mcp-*` 显示；卡片同时显示「已停用」标记。
  证据：`plugin/client.js` 的 ItemCard 与 doToggle(kind, it)；`test/mcp-toggle.test.mjs` 3 pass；全量 `node --test` → tests 120 / pass 119 / fail 0 / skipped 1。
  原因：后端 `mcp.toggle` 早已存在但 UI 没接按钮——市场对比中竞品都有 MCP 启停。
  影响：停用仅在 profile 的 `cordis.patch.yml` 中给该行加 `disabled: true`（写前备份、写后回读校验），可随时恢复；旧配置可用。

### Changed
- 技能启停回调统一成 `doToggle(kind, it)`（skill.toggle / mcp.toggle 共用入口）。
  证据：`plugin/client.js`。
  原因：保持一处写入口。
  影响：无。

### Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.5.5）
- `node --test test/*.test.mjs` → tests 120 / pass 119 / fail 0 / skipped 1
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.5.5）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 01:20 | 把 mcp.toggle 接到 ItemCard + doToggle | `test/mcp-toggle.test.mjs` 3 pass |
| 2026-12-16 01:25 | 全量测试与 verify-ui 基线 | tests 120 / fail 0；verify-ui 29/29 |

### 回退（v0.5.5）
- 回退到 v0.5.4：`git checkout v0.5.4`；已写入的 `disabled: true` 需手动清掉。

---

## v0.5.4 — 2026-12-16（技能启停：写 frontmatter disable-model-invocation，可逆）

### Added
- 技能启停：新增 `skill.toggle` 动作，写 `SKILL.md` 的 frontmatter `disable-model-invocation: true|false`（只改 frontmatter，正文不动；写前备份、写后回读校验；虚拟/内置技能不可用）。
  证据：`lib/actions.mjs` actSkill('toggle')；`lib/inventory.mjs` scanSkillsDir 新增 `disabled`；`test/skill-toggle.test.mjs` 5 pass；`node tools/verify-ui.mjs` pass=29 fail=0。
  原因：市场同类插件（@awoodwhale/dsh-skill-mcp-manager、@max-null/dsh-skill-mcp-center、@j62268781-alt/dsh-skills-mcp-manager）都有技能启停，本插件此前只能浏览/卸载。
  影响：停用的技能不再被模型看到；随时可恢复。旧配置无需迁移。

### Changed
- 技能卡片显示「已停用」标记，并新增「停用/启用」按钮（仅对 `path` 存在且非 virtual 的技能显示）。
  证据：`plugin/client.js` ItemCard / SkillsPane / doToggleSkill。
  原因：让启停可发现、可操作。
  影响：无。

### Fixed / Removed / Deprecated / Security / Performance
（无）

### 验证（v0.5.4）
- `node --test test/*.test.mjs` → fail 0、skipped 1（含新增 `test/skill-toggle.test.mjs` 5 pass）
- `node tools/verify-ui.mjs` → pass=29 fail=0

### 时间线（v0.5.4）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 00:55 | 市场调研（plugin-recon 里的竞品） | 竞品有技能启停 / MCP 工具过滤 / 三层作用域 / 导入 等 |
| 2026-12-16 01:00 | 实现 skill.toggle + 卡片按钮 + 5 个测试 | `test/skill-toggle.test.mjs` 5 pass |

### 回退（v0.5.4）
- 回退到 v0.5.3：`git checkout v0.5.3`（`skill.toggle` 消失，技能 frontmatter 中已写入的 `disable-model-invocation` 需手动清掉）。

---

## v0.5.3 — 2026-12-16（入口只留左侧边栏）

### Changed
- 面板入口只保留左侧边栏：注册 `sidebar.panellist`（图标）+ `main`（面板，key=`pt-triad-view`）；移除 `conversation.view`（会话页签）与 `settings.section`（设置卡片）。
  证据：`plugin/client.js` 的 mountOnto；`node tools/verify-ui.mjs` → pass=29 fail=0（含「设置入口与会话入口已移除」「sidebar id 与 main key 一致」）。
  原因：用户要求「设置里面的入口和会话里面的入口全部删除 只添加到左侧边栏的入口」。
  影响：会话页签与设置卡片不再出现；左侧边栏新增「技能 MCP 管理」图标（同一 App 组件）。

### Added
（无）

### Fixed
（无）

### Removed
- 移除 `conversation.view` / `settings.section` 两个入口。
  证据：`tools/verify-ui.mjs` 的「设置入口与会话入口已移除」断言。
  原因：同上。
  影响：旧入口位置不再出现；功能不受影响。

### Deprecated
（无）

### Security
（无）

### Performance
（无）

### 验证（v0.5.3）

- `node tools/verify-ui.mjs` → pass=29 fail=0
- `node verify.mjs --profile desktop` → ok=11 / manual=1 / broken=1（既有 evidence 缺 zstdPath）/ pending=0

### 时间线（v0.5.3）

| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 00:29 | 从 dsh-toolbox 源码确认侧边栏 slot 名 `sidebar.panellist` + `main`（同 key） | work/dsh-memory-nexus/lib/client/18-register.js |
| 2026-12-16 00:31 | 改 mountOnto 只注册 sidebar+main；同步测试 | `verify-ui` pass=29 |

### 回退（v0.5.3）

- tag / release / 附件：v0.5.3
- 回退到 v0.5.2：`git checkout v0.5.2`（恢复会话页签与设置入口）

---

## v0.5.2 — 2026-12-16（GitHub 交付模板补齐 + 截图隐私裁剪）

### Fixed
- 发布截图不再含隐私：删掉含 DSH 左侧会话列表、中间会话正文、底部输入框的整屏图，换成只保留「技能 MCP 管理」面板的裁剪图与详情弹窗图（`docs/screenshots/`）。
  证据：`docs/screenshots/skill-mcp-manager.png` 1038×474；`docs/screenshots/skill-mcp-manager-modal.png` 651×415；发布副本 `preview/` 已移除。
  原因：v0.5.1 的截图是从整屏截的，左侧会话标题与中间会话内容属于隐私。
  影响：README / ABOUT / release notes 改引新图；无功能变化。
- 按 GitHub 交付模板 v2 补齐发布物：`CHANGELOG.md`、`ABOUT.md`、实测客户端声明、时间线、回退步骤、release 附件。
  证据：`CHANGELOG.md`、`ABOUT.md`、`scripts/release.mjs`、release v0.5.2 附件。
  原因：v0.5.0 / v0.5.1 发布时只做了 README + release，缺模板强制项。
  影响：无运行行为变化；仓库材料可回溯、可回退。
- `package.json` 的 description 补上实测客户端（DSH 0.3.0-rc.2），version → 0.5.2。
  证据：`package.json`、`plugin/package.json`。
  原因：模板「客户端版本声明（强制项）」要求五处一致。
  影响：无行为变化。

### Added
- `CHANGELOG.md`、`ABOUT.md`、`docs/screenshots/`、`docs/github-交付模板.md`、`scripts/release.mjs`（幂等发布：tag/release/附件存在即跳过）。
  证据：见仓库文件。
  原因：模板第 3/10/11/12 步的产物要落在仓库内。
  影响：无。

### Changed
- README 按模板骨架重写（实测客户端版本 / 30 秒看懂 / 诚实缺口 / 版本与变更节）。
  证据：`README.md`。
  原因：旧 README 缺实测版本与缺口表。
  影响：读者能直接看到实测范围。

### Removed
- `preview/` 旧静态预览（整屏截图）。
  证据：`git ls-files preview` 为空。
  原因：隐私 + 旧截图（12-10 旧 UI）。
  影响：新图在 `docs/screenshots/`。

### Deprecated
（无）

### Security
- 截图隐私：裁剪掉 DSH 左侧会话/工作区列表、中间会话正文与标题、底部输入框内容后才发布。
  证据：本文档「Removed」；`docs/screenshots` 尺寸。
  原因：用户 2026-12-16 指出这些属于隐私。
  影响：已公开提交里的旧截图需清理历史（见诚实缺口）。

### Performance
（无）

### 验证（v0.5.2）
- `node verify.mjs --profile desktop` → ok=11 / manual=1 / broken=1（既有 `instruction-followed` 的 zstdPath 缺失，与本次无关）/ pending=0
- `node tools/verify-ui.mjs` → pass=27 / fail=0
- 截图裁剪后尺寸：1038×474（面板）、651×415（弹窗）

### 时间线（v0.5.2）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-16 00:05 | 按用户要求裁剪截图，只保留主面板与弹窗 | `docs/screenshots/*.png`（1038×474 / 651×415） |
| 2026-12-16 00:10 | 模板文件增补截图隐私条款 | `work/refs/github-交付模板.md` 第七/八节 + 记忆 m-a012e49474 |
| 2026-12-16 00:20 | 补齐 CHANGELOG / ABOUT / README 骨架 / 发布脚本 / 模板副本 | 本仓库文件 |

### 回退（v0.5.2）
- 三件套：tag `v0.5.2` / release `v0.5.2` / 附件 `pstack-triad-0.5.2.tgz`
- 回退途径：
  1. **release 附件**（npm 通道未发布，故 npm 安装指定版本这条不可用）：`pnpm add file:<下载>/pstack-triad-0.5.2.tgz`
  2. **源码 checkout tag**：`git checkout v0.5.1`（或 `v0.5.0`）后重新链接 profile，重启 DSH。
- 回退前：备份 `%USERPROFILE%\.dsh\profiles\desktop\cordis.patch.yml` 与 `package.json`
- 回退后：重启 DSH → 打开「插件」页 → 面板可开 → `node verify.mjs --profile desktop`。
- 说明：v0.5.1 → bundle 模式的改动回调见下节（profile patch 行、dsh.profile.bundles）。

---

## v0.5.1 — 2026-12-15（插件页可见：bundle 注册 + 中文标题）

### Added
- DSH「插件」页可见：`package.json` 增加 `dsh.bundle.patch: cordis.patch.yml`，并加入 profile 的 `dsh.profile.bundles`。
  证据：`verify.mjs` 输出 `patch-row-present count=1 via=bundle#15`。
  原因：DSH 插件页只列组合包（bundle）；pstack-triad 缺 dsh.bundle，且不在 bundles 清单。
  影响：需重启 DSH 生效；行由包内 `cordis.patch.yml` 提供，不再重复写入 profile。
- `locale/zh.json` / `locale/en.json`：插件页显示中文标题「技能 MCP 管理」。
  证据：`locale/zh.json` 的 `meta.title`。
  原因：无 locale 时标题回退到包名 pstack-triad。
  影响：无。

### Fixed
- profile `cordis.patch.yml` 删除重复的 `pstack-triad-skill-filesystem` 行（改由 bundle patch 提供）。
  证据：`verify.mjs` 的 patch-row-present 从 profile 行变为 bundle 行。
  原因：bundle 与 profile 同 id 行会双挂载。
  影响：旧安装升级时需删该行（本机已自动完成，备份见 `~/.dsh/profiles/desktop/*.bak-pstack-triad-bundle-*`）。
- `verify.mjs` / `install.mjs` 适配组合包模式（不再往 profile 行重复写入）。
  证据：verify 输出 `via=bundle#15`；install log NOTE 分支。
  原因：否则 verify 会误报、install 会重复追加。
  影响：无。

### Changed
- 发布预览截图换成新的 UI 截图（**未裁剪**，该问题在 v0.5.2 纠正）。
  证据：v0.5.2 的 Removed / Security 节。
  原因：旧图是 12-10 的旧 UI。
  影响：README 的图片引用在 v0.5.2 改到裁剪版。

### Removed
- `preview/ui-dark.png`、`preview/index.html`、`preview/theme.css`（旧 UI 静态预览）。
  证据：`git log --stat`。
  原因：旧 UI 已不存在。
  影响：无。

### Deprecated
（无）
### Security
（无）
### Performance
（无）

### 验证（v0.5.1）
- `node verify.mjs --profile desktop` → ok=11 / manual=1 / broken=1（既有）
- `node tools/verify-ui.mjs` → pass=27 fail=0

### 时间线（v0.5.1）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-15 23:40 | 用户反馈插件页看不到 + 图是旧版 | 根因：DSH 插件页只列 bundle |
| 2026-12-15 23:51 | 加 dsh.bundle + locale + profile bundles；删重复行 | `verify` → `via=bundle#15` |
| 2026-12-15 23:55 | 新截图 → 上传（整屏，后判定含隐私） | 记为失败尝试，v0.5.2 裁剪 |
| 2026-12-15 23:58 | ubump 0.5.1 + tag + release | release v0.5.1 |

### 回退（v0.5.1）
- 三件套：tag `v0.5.1` / release / 附件（v0.5.1 当时未挂附件 → 缺口，见 v0.5.2 的诚实缺口）
- 回退到 v0.5.0：`git checkout v0.5.0`；或者恢复 `~/.dsh/profiles/desktop` 备份。

---

## v0.5.0 — 2026-12-15（首个公开版本：技能 MCP 管理）

### Added
- 改名「技能 MCP 管理」并重做 UI：四页签（技能 / MCP / 规则 / 发现）。
  证据：`node tools/verify-ui.mjs` → pass=27 fail=0；改为 4 个 tab、两个入口 label 一致。
  原因：旧版「三域治理台」只有只读清单，无发现页与安装卸载。
  影响：所有使用者的默认面板更名。
- 技能 / MCP：发现、分类、搜索、安装、卸载；内置 / 第三方分区；48×48 图标平铺卡片。
  证据：实机验证 安装 Filesystem MCP → 注册 `mcp__filesystem__*` → 卸载 → patch 逐字节恢复。
  原因：满足「技能与 MCP 可发现、可分类、可安装、可卸载」。
  影响：写入 profile cordis.patch.yml（先备份 + WAL + 回读）。
- 规则只读页：`rules.json` 条目展示，无写入口。
  证据：`plugin/client.js` 的 RulesPane 无 mutation 入口。
  原因：用户明确规则只读。
  影响：规则仍由 rule.mjs 命令行管理。
- 面板 15 秒静默刷新 + 窗口聚焦刷新。
  证据：`plugin/client.js` load(silent) 与定时器。
  原因：新写入的技能/市场安装不出现，需要手动刷新。
  影响：无。
- 适配 DSH 0.3.0-rc.2（Windows 11 实测）。
  证据：本机 desktop profile 实测。
  原因：兼容性要求。
  影响：仅声明 0.3.0-rc.2 实测，其他未测。

### Changed / Removed / Fixed / Deprecated / Security / Performance
（无）

### 验证（v0.5.0）
- `node tools/verify-ui.mjs` → pass=27 fail=0
- `node verify.mjs --profile desktop` → ok=11 / manual=1 / broken=1（既有 evidence 缺 zstdPath）/ pending=0
- `node --test test/*.test.mjs` → 111/112（同一既有失败）

### 时间线（v0.5.0）
| 🕐 时间 | 事件 | 结果 / 证据 |
|---|---|---|
| 2026-12-15 13:00 | 重写 `plugin/client.js` 四页签 UI | verify-ui 27/27 |
| 2026-12-15 15:37 | 改名 + 首次发布到 GitHub | v0.5.0 release |

### 回退（v0.5.0）
- 首个公开版本；回退到此前不存在公开版本。源码 `git checkout v0.5.0`。