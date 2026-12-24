# 快速上手（v2 · Agent 调度版）

## 环境

- Python 3.8+（只用标准库，无需安装任何依赖）
- 现代浏览器

## 启动

```bash
python3 server.py --port 18765
# 打开 http://127.0.0.1:18765/index.html
```

默认加载示例故事《废墟信号 · 第241期》。不配置模型也能完整试玩（本地模拟模式）。

## 接 DeepSeek（真实模型）

```bash
python3 tw_gateway.py --port 8791
```

网关读取 `~/pet-insurance-agent/.env` 里的 `PET_AGENT_BASE_URL` / `PET_AGENT_API_KEY` / `PET_AGENT_MODEL`（默认 `deepseek-flash`）。
在页面「试聊」顶部网关栏填 `http://127.0.0.1:8791/v1`，模型 `deepseek-flash`，API Key 留空，点「保存」。
若上游失败（例如余额不足），这一轮会自动降级为本地模拟并在「调度单」日志写明原因，不会卡住。

## 小白创作路径（零代码）

1. **创作台 → 架构 Agent**：一句话描述故事 → 生成章节 / 人物 / 设定 / 变量骨架 → 应用到当前故事。
2. **章节轴**：给每章写章节目标；把右侧「可拖拽卡池」里的人物拖进对应章节 = 解锁；把图片拖到章节 = 该章出现时触发。
3. **设定库**：每条设定的门控 JSON（`all/any/not/var/unlocked/flag/persona`）；没过门控的内容模型根本看不到。
4. **资产触发**：每张图选触发方式（章节节点 / 关键词 / 事件 flag / 状态条件 / 语义近似），可选进入相册。
5. **前端组件**：从组件库添加开场白、小手机各 App、状态栏；高级用户可新建沙箱组件粘贴 HTML。
6. **故事配置**：文风指令、禁用词、采样参数；流水线开关（RAG、主 Agent 模型调度、文风模型检查、异步记忆）；分层预算。
7. **试聊**：发消息 → 右侧看 调度单 / 检索 / 资产触发 / 校验 / 成本·记忆 / 原文；每条回复可「重 roll」或「回滚」。
8. **玩家视图**：开场白 + 主楼 + 小手机 + 沙箱组件，全部只显示已解锁内容。

## 旧酒馆资料迁移

「导入迁移」粘贴 JSON →「生成迁移预览」→ 查看自动迁移与需人工项 →「应用到当前故事」。
支持角色卡（`chara_card_v2` JSON）、世界书（`entries`）、预设（采样 / 文风提示词 / 禁用词）、正则（声明式查找替换）。

## 主要 API（curl 示例）

```bash
# 故事
curl http://127.0.0.1:18765/api/stories
# 新建存档
curl -X POST http://127.0.0.1:18765/api/stories/sample_ruins/saves -H 'Content-Type: application/json' -d '{}'
# 跑一轮（不传 gateway 即本地模拟）
curl -X POST http://127.0.0.1:18765/api/stories/sample_ruins/saves/<SID>/turn \
  -H 'Content-Type: application/json' -d '{"message":"我走进广播站"}'
# 预看 Assemble 分层
curl -X POST http://127.0.0.1:18765/api/stories/sample_ruins/saves/<SID>/assemble \
  -H 'Content-Type: application/json' -d '{"message":"下一句"}'
```

## 常见问题

| 现象 | 处理 |
|------|------|
| 页面一直显示「本地模拟（未配网关）」 | 去「试聊」顶部网关栏填网关地址与模型并保存 |
| 回复出现「网关失败已降级」 | 网关可达但上游报错（如 402 余额不足），补额度后直接重发即可 |
| 端口占用 | 换 `--port`；网关换 `--port` 后页面里同步改地址 |
