# 架构：Agent 调度替代酒馆拼装（v2, 2026-12-25）

本工作台按《Agent 替代酒馆架构 — 详细计划》及其 §14 补充修订（混合记忆 / 工具防淹没 / 预设 Assemble）重写。
旧的「预设拼提示词 + 世界书关键词触发 + MVU 变量块 + JS 扩展」与 LangFlow 桥已整体移除。

## 文件

| 文件 | 职责 |
|------|------|
| `engine.py` | **全部后端逻辑**（Python 3.8 标准库）：StoryState、门控求值、检索、校验、资产触发、混合记忆 Assemble、模型网关、异步记忆、回滚、迁移 |
| `server.py` | 本地 HTTP 桥（默认 18765），只做路由与 JSON，无编排逻辑 |
| `tw_gateway.py` | 本地 OpenAI 兼容网关（默认 8791）：把浏览器/工作台的模型调用转发到 DeepSeek，密钥只在进程内，不进前端/项目 JSON |
| `index.html` `app.js` `styles.css` | 四个视图：创作台（章节轴/设定库/资产触发/故事状态/前端组件/故事配置/架构 Agent）、试聊（带流水线日志）、玩家视图、导入迁移 |
| `sandbox.html` | HTML 组件沙箱 iframe：无同源权限，仅 `acquireTwApi` 白名单（`getState` 只读快照 / `on('turn')` / `emit` 事件） |
| `data/stories.json` `data/saves.json` `data/tasks.json` | 故事、存档、异步任务持久化（可 `WORKBENCH_DATA` 改目录） |

## 规格对照

| 规格条目 | 实现位置 |
|---------|---------|
| §1.2 一轮流水线 ①调度 → ②检索 → ③生成 → ④文风 → ⑤校验 → ⑥资产触发 → ⑦落库+异步记忆 | `Engine.run_turn` |
| §2.1 主 Agent 调度：规则默认；开启 `pipeline.modelJudge` 后小模型出 JSON `{brief, queries, need_retrieval}`，失败自动降级 | `run_turn` 中 `model_judge` 分支（`agentModels.scheduler` 可单独指定小模型） |
| §2.2 生成 Agent：唯一正文来源；状态变更走 `propose_state_change` 工具；正文里的 JSON 块被剥离 | `STATE_CHANGE_TOOL` / `parse_changes_from_text` / `strip_json_block` |
| §2.3 文风 Agent：规则检查（禁用词）常开；长回复模型检查；可选轻改写并按 diff 相似度（默认 ≥0.72）决定是否采用，防改平 | `styleRules.modelCheck / polishRewrite / maxDiff / modelCheckMinChars` |
| §2.4 检索：门控过滤（确定性）→ 关键词+字符 n-gram 混合打分 → 预算截断；每轮记录 `retrievalLog` | `eval_gate` / `retrieve_lore` |
| §2.5 校验：章节只增、解锁不可逆、clamp、未解锁人名泄露扫描；泄露时打回重写最多 1 次，仍失败放行并告警 | `validate_changes` / `locked_names_mentioned` / `run_turn` ⑤ |
| §2.6 记忆 Agent：每 K 轮异步；结构化 `memoryStruct`（全局摘要/章节摘要/未回收伏笔/关键选择）可回溯到原回合 | `_memory_task` / `merge_memory` |
| §3 StoryState + varDefs + 校验 + 手动修正 + 回滚/重 roll | `initial_state` / `apply_changes` / `manual_edit` / `rollback` / `regenerate` |
| §4 世界书条目 + 结构化门控 `all/any/not/var/unlocked/flag/persona/personaFilter/boundCharacter` | `lore_allowed` / `eval_gate` |
| §4.3 章节轴：拖人物 → 自动绑定解锁（`unlockCharacters` + 该人物 `boundCharacter` 条目）；拖图片 → `chapter_node` 触发 | `app.js renderAxis` |
| §5 图包：独立资产库 + `chapter_node / keyword / event / state / semantic` 触发，规则引擎裁决，`once`/冷却，`triggerLog` | `eval_asset_triggers` / `renderAssets` |
| §6 组件：11 个预制组件（开场白书架/闪卡、朋友圈、相册、聊天、联系人、论坛、音乐、状态栏、新闻版面、正文场景图）+ iframe 沙箱白名单 API | `BUILTIN_COMPONENTS` / `sandbox.html` / `renderComponents` / `renderPlayer` |
| §6.4 组件 Agent：自然语言→props 或沙箱 HTML（有网关走模型，无网关给模板），任务异步 | `start_component_task` |
| §7.1 架构 Agent：一句话→可编辑骨架（章节/人物/设定/变量），不直接发布 | `architect` / `architect_dry_run` / `renderArchitect` |
| §8 故事配置（替代旧预设）：`stylePrompt`、`sampling`、`extraWriterRules`、输出规则 | `renderConfig` |
| §9.2 省钱默认：每轮 1 次大模型调用（调度/文风模型/校验模型默认关；记忆异步） | `pipeline` 默认值与 `budget.lastTurnCalls` |
| §9.3 计费与配额可见：调用次数、Assemble 分层 token、工具返回占比 | `budget` / `assemble` 审计 / 试聊「成本/记忆」「原文」面板 |
| §11 迁移：角色卡（JSON；PNG 内嵌 JSON 请先复制文本）、世界书、预设（采样+文风提示词+禁用词）、正则（声明式）、MVU/脚本结构告警；迁移报告逐条说明 | `migrate_preview` / `renderImport` |
| §14.1 混合记忆四层：L0 常驻核心（`core:true` 人物/设定 + premise + 文风基线）、L1 结构化状态摘要、L2 滚动摘要、L3 RAG | `l0_core` / `l1_state_summary` / `l2_scroll_summary` / `l3_rag_items` |
| §14.1 预算：默认 L0 15% / L1 10% / L2 15% / L3 25% / 对话 30% / 尾部 5%，超限先砍 L3 再砍对话原文，永砍 L0/L1 | `assemble_messages`（`config.contextTokens` 与 `config.budget` 可调） |
| §14.2 工具返回防淹没：默认只回 id + 截断摘要；单轮工具返回上限 30%，超限标记 | `compute_tool_budget` / `l3_rag_items` |
| §14.3 预设 = Assemble：固定层序 `[system L0][system L1][system L2][system L3][system 规则] → [history] → [user] → [system 尾部]` | `assemble_messages` |
| §14.4 关闭 RAG 仍可玩：`pipeline.ragEnabled=false` 时只用 L0+L1+L2 | `run_turn` ② |

## API（节选）

- `GET /api/stories` · `POST /api/stories` · `GET|PUT|DELETE /api/stories/{id}`
- `GET|POST /api/stories/{id}/saves` · `GET /api/stories/{id}/saves/{sid}`（原始存档）· `GET .../view`（玩家可见，只含已解锁内容）
- `POST .../turn` `{message, gateway?, dryRun?}` — 跑一轮流水线；无网关自动本地模拟；网关失败**优雅降级**为本地模拟并在日志记录原因（不阻塞玩家）
- `POST .../rollback` `{turnId}` · `POST .../regenerate` `{turnId, payload}` · `POST .../manual` `{path:"vars.x", value}`
- `GET .../logs` · `GET|POST .../assemble`（只预览 Assemble 分层，不调模型）
- `POST /api/gateway/probe` · `POST /api/creatives/architect` · `POST /api/stories/{id}/components/generate` · `GET /api/tasks/{id}`
- `POST /api/import/migrate/preview` · `POST /api/stories/{id}/import/apply`
- `GET /api/components`（组件注册表）· `GET /api/model-sources` · `POST /api/stories/{id}/export`

## 启动（本机）

```bash
# 1) 本地 DeepSeek 网关（OpenAI 兼容，127.0.0.1:8791；从 ~/pet-insurance-agent/.env 读 key）
python3 tw_gateway.py --port 8791
# 2) 工作台
python3 server.py --port 18765
```

打开 `http://127.0.0.1:18765/index.html` → 顶部「试聊」→ 网关栏填 `http://127.0.0.1:8791/v1`、模型 `deepseek-flash`、key 留空 → 保存。
（网关地址/模型/可选 key 只存浏览器 localStorage，不写入故事 JSON 或仓库。）

## 验收对照

| 验收项 | 证据 |
|--------|------|
| 零剧透 | 门控在检索前求值；第 1 章问「黑市工坊掌柜/姐姐真相」时 `retrievalLog` 只命中公开条目，未解锁名字只进告警 |
| 变量不漂移/可回滚 | 变更只能来自 `propose_state_change` 或章节解锁；非法变量被拒；`rollback`/`regenerate` 恢复状态、消息、图包触发与 L2 记忆 |
| 资产触发 | 章节节点/关键词/事件/状态/语义数值命中；`once`+冷却+存档记录防重复；重 roll 随状态回滚 |
| 默认 1 次调用 | `budget.lastTurnCalls` 在真实网关上为 1（调度/文风/校验模型默认关；记忆异步） |
| 工具返回预算 | `toolBudget.withinCap`，上限 30% 上下文 |
| 长对话记忆 | `memoryStruct` 每 K 轮更新；关 RAG 仍可生成（L0+L1+L2） |

## 已知边界

- 检索是关键词 + 字符 n-gram 的确定性混合打分，未接 embedding 模型；接口 `retrieve_lore` 可在 Phase 3 替换为向量检索。
- 沙箱没有脚本来实现截图自检（组件 Agent 依赖模型直接产出 HTML，失败回退模板）。
- PNG 角色卡内嵌元数据不在后端解析：请先在酒馆或图片元数据工具里导出 JSON 再粘贴到「导入迁移」。
- 组件市场、分成、多人 Persona 计费等属于产品决策项（§13 开放问题），未实现。


## 界面框架（framework/）

- **默认 = 酒馆皮肤「废土·打捞星海」**：夜靛底 `#0e0e1a`、半透夜幕面板、淡紫星辉 `#a795d8`、亮星 `#cbb9ec`、废土余烬 `#c99a6b`；字体 思源宋体（正文）/ 马善政体（标题）。
- `framework/default.json`：框架定义（palette / fonts / radius / icons 槽位映射）；`framework/icons/`：4 套主题图标（打捞星 / 齿轮 / 月亮 / 信标，svg + png）。
- **可自定义**：创作台 → 「界面框架」页。配色逐项取色/填值 → 全部通过 CSS 变量 `--fw-*` 即时生效；字体、圆角可改；13 个图标槽位可下拉换现有图标或『换…』上传 PNG/SVG（≤600KB，SVG 拒 script）；「保存并应用」持久化到 `framework/feitu-wasteland.json`；「恢复默认」还原。
- API：`GET /api/framework`（当前框架 + 图标清单）· `PUT /api/framework`（校验颜色/圆角后保存）· `POST /api/framework/reset` · `POST /api/framework/icon`（上传）· `GET /api/framework/icon/<file>`。
- 高手扩展：导出框架 JSON 改 `id/name` 后放到 `framework/<id>.json`，即新增一套主题。


## 15. 主动消息 + AI 自主调度 + 渐进人格（2026-12-25）

- **§15 后端主动消息**：`proactiveJobs`/`proactiveLog` 存存档；`schedule_proactive`（手动预约/去重）、`fire_proactive`（落库到小手机 `chats` 或主楼、未读计数、免打扰/日上限/连续 3 条未读暂停、未解锁角色 0 剧透）、`proactive_tick`（server daemon worker 每 30s 扫到期）、`ack_proactive`（已读）。试聊页顶部「主动消息」条可预约/立即发。
- **AI 自主调度**：生成 Agent 多一个工具 `schedule_followup({characterId, afterMinutes, brief})`（也兼容 `<预约 角色, 分钟, 方向>` 标签）；流水线在正文校验后把提案过规则（角色必须已解锁、同轮同角色同 brief 去重、afterMinutes 夹在 1–30 分钟、brief 必填），通过的写入 `proactiveJobs`（`source:"ai"`），到点照常由 worker 生成落库；未通过的写入 `turn.followups` 与调度单日志。无字段不调度。
- **渐进人格**：角色可加 `stages:[{minChapter?, minAffection?, note, fewShot?[]}]`；组提示词时只注入当前阶段命中的 `note`/`fewShot`，防提示词膨胀；剧情阶段变动后自动切换。


## 16. 微信小游戏（+ 面板进入，角色陪玩，结算系统气泡）

- **入口**：小手机 →「微信」面板右下 **＋** → 6 个玩法（猜拳 / 抽卡 / 答题 / 红包 / 一起听歌 / 位置共享），图标用 `phone/icons/wx-*.png`（从用户贴纸图裁切去白底）。
- **陪玩**：`POST /api/stories/:id/saves/:sid/wxgame/play {game, charId, gateway?, ...}` → 用角色人设/口癖 + 渐进阶段 `stages.note/fewShot` + 最近同角色对局摘要（防重复）让模型说一句 30 字内台词；未解锁角色拒绝（400，零剧透）；无网关/失败由前端 `fallbackLine` 本地台词兜底。`_llm_edit` 预算下限 400 tokens、空回复自动重试一次。
- **结算**：`POST .../wxgame/settle {game, charId, line, summary, ...}` → 写入存档 `messages[kind=wxgame]` + `wxGameHistory` + `gameLog`（只保留最近 10 局摘要防重复）；**不进 `memoryStruct`/长期记忆/人物状态本**。
- **提示词插入**：下一轮 `run_turn` 的 Assemble messages 里，历史之后、玩家输入之前，插一段低权重 `system`「以下是最近几局微信小游戏的结果，仅供参考，不当设定用」+ 最近 4 条结算文本——只进对话历史，不改设定。
- **人格**：陪玩台词走 `char_stage` 当前阶段（章节/亲密度）的 `note`/`fewShot`；`schedule_followup` 同款规则。
