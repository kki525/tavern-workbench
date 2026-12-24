# Tavern Workbench · Agent 调度版酒馆创作工作台

面向 **SillyTavern（酒馆）创作者** 的本地优先创作工具。用 **Agent 调度 + 门控设定库 + 结构化故事状态 + 图包资产触发 + 组件沙箱** 替代酒馆古老的「预设拼提示词 + 世界书关键词触发 + MVU 变量块 + JS 扩展」架构，同时保留创作者的前端自由度（开场白、小手机、自定义 UI）。

> 本项目是脱敏后的公开版本：不包含 API Key、账号信息或任何私人项目数据。默认自带一个示例故事《废墟信号 · 第241期》。

## 它做什么

| 旧酒馆概念 | 新系统 | 一句话 |
|-----------|--------|--------|
| 预设拼装 | **故事配置 + Assemble 固定层序** | 拼装顺序固定，预算可调；创作者只配文风与参数 |
| 世界书关键词触发 | **门控设定库** | `all/any/not` 条件先过滤再检索；未解锁内容模型根本拿不到 |
| MVU 变量块 | **StoryState** | 结构化状态，模型只能经 `propose_state_change` 工具提案，规则校验后落库，可回滚 |
| 扩展 JS / 小手机整块 | **组件注册表 + HTML 沙箱** | 预制组件拖拽使用；高手可粘贴 HTML，在 iframe 白名单沙箱里运行 |
| 图片塞世界书 | **图包资产 + 声明式触发** | 章节节点 / 关键词 / 事件 / 状态 / 语义触发，规则引擎裁决并插入主楼 |
| 单模型一把梭 | **流水线 Agent** | 调度 → 检索 → 生成 → 文风 → 校验 → 资产触发 → 落库 + 异步记忆 |

## 快速开始

只需 Python 3.8+（标准库即可运行）：

```bash
python3 server.py --port 18765
# 打开 http://127.0.0.1:18765/index.html
```

可选：接真实 DeepSeek 模型（不配置也能玩：未配置时自动本地模拟）

```bash
python3 tw_gateway.py --port 8791   # 从 ~/pet-insurance-agent/.env 读 PET_AGENT_BASE_URL / PET_AGENT_API_KEY / PET_AGENT_MODEL
```

然后在页面「试聊」顶部网关栏填 `http://127.0.0.1:8791/v1`、模型 `deepseek-flash`，保存即可。网关配置只存在浏览器 localStorage。

## 四个视图

1. **创作台**：章节轴（拖人物=解锁，拖图片=章节节点触发）、设定库（门控条件）、资产触发、故事状态、前端组件、故事配置（含流水线开关与预算）、架构 Agent（一句话生成骨架）。
2. **试聊**：发送消息运行流水线；右侧可看 调度单 / 检索 / 资产触发 / 校验 / 成本·记忆 / Assemble 原文。
3. **玩家视图**：开场白组件 + 主楼（正文与图包资产按触发位置插入）+ 小手机（朋友圈、相册、聊天、通讯录、论坛、状态）+ 沙箱组件。
4. **导入迁移**：粘贴酒馆角色卡 JSON / 世界书 / 预设 / 正则 → 迁移预览与报告 → 追加到当前故事。

## 目录

```
engine.py         后端全部逻辑（StoryState/门控/检索/校验/触发/记忆/网关/迁移）
server.py         本地 HTTP 桥（默认 18765）
tw_gateway.py     本地 OpenAI 兼容网关（默认 8791，密钥不出进程）
index.html / app.js / styles.css / sandbox.html   前端
ARCHITECTURE.md   架构与规格逐条对照
QUICKSTART.md     上手指南与 API 概览
data/             运行数据（故事/存档/任务；可用 WORKBENCH_DATA 改目录）
```

## 环境变量（可选）

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `WORKBENCH_DATA` | 故事/存档/任务数据目录 | `./data` |
| `TW_GATEWAY_ENV` | 网关读取密钥的 env 文件 | `~/pet-insurance-agent/.env` |
| `TW_GATEWAY_UPSTREAM` / `TW_GATEWAY_KEY` / `TW_GATEWAY_MODEL` | 覆盖 env 文件里的上游地址/密钥/模型 | — |
| `CCSWITCH_DB` | CC Switch 数据库只读探测模型目录 | `~/.cc-switch/cc-switch.db` |

## 隐私

- 仓库与故事 JSON 中没有任何 API Key；模型网关密钥只由 `tw_gateway.py` 从本机 env 文件读取，不返回给浏览器。
- 沙箱组件运行在 `sandbox.html` iframe（无同源权限），只能经 `acquireTwApi` 读取解锁后的状态快照。
- 玩家视图接口 `/view` 在后端就已按门控剔除未解锁人物、设定、动态与相册。

## License

MIT · 详见 `LICENSE` 与 `ARCHITECTURE.md`
