# 4 个页签：把 DSH 的技能、MCP、规则收进一个「技能 MCP 管理」面板

## 3 行说完

- 痛点：装了 30 个插件后，技能 / MCP / 规则 各自有真相来源，嘴上说不清「到底装了什么」。
- 怎么做：一个 DSH 组合包（bundle）四页签面板 —— 技能 / MCP / 规则（只读）/ 发现，点一下装、点一下卸。
- 一个数字：verify-ui 27 条断言全过，DSH 0.3.0-rc.2 实测。

## 为什么会有这个

旧版「三域治理台」只有只读清单，没有发现页与安装卸载；而且安装时把行写进了 profile 的 `cordis.patch.yml`，DSH 插件页根本看不到它。

## 我怎么做的

- 根 `package.json` 加 `dsh.bundle.patch`，并按 DSH 的组合包机制放进 `dsh.profile.bundles`
- `locale/zh.json` 给插件页中文标题「技能 MCP 管理」
- 写入器：备份 + WAL + 回读校验；只改自家行 id
- 追溯：CHANGELOG 四要素、时间线、回退步骤（本仓库 `CHANGELOG.md`）

## 和别人的差别

| 🧩 维度 | 🛠️ 技能 MCP 管理 | 📦 普通插件市场 |
| --- | --- | --- |
| 视图 | 技能 / MCP / 规则 / 发现 四页签合一 | 只管安装 MCP |
| 规则 | 只读展示 | 无 |
| 写入 | 备份 + 回读校验 + 可回滚 | 不可见 |
| 分区 | 内置 / 第三方分区、图标卡片 | 列表 |

## 现在到哪一步

- ✅ 四页签面板、27 条 UI 断言全过（DSH 0.3.0-rc.2 / Windows 11）
- ✅ 组合包注册字段、locale、verify/install 适配
- 🟡 插件页显示需重启 DSH 后确认（未实测）
- ❌ npm 未发布；git 历史里的旧截图未清理

## 下一步

- 清理旧截图 git 历史；加 CI 门禁；发布到 npm（若需要）。

![技能 MCP 管理面板](docs/screenshots/skill-mcp-manager.png)

![详情弹窗](docs/screenshots/skill-mcp-manager-modal.png)