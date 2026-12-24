# Tavern Workbench · 酒馆创作工作台

一个本地优先、画布式的 SillyTavern 角色卡 / 世界书创作工作台。  
画布采用自由节点视图，用来组织剧情、人物卡、世界书、模型预设、正则、图片 / 视频素材和导出节点。

> 本项目是脱敏后的公开版本：不包含 API Key、账号信息或任何私人项目数据。默认只提供通用酒馆模板。

## 功能

- **自由节点画布**：添加、编辑、连接、复制和删除节点，节点类型覆盖剧情、手机对话、世界书、人物卡、模型预设、正则、MVU、酒馆导出等。
- **拖放导入**：支持单文件、文件夹和 ZIP。PNG 会尝试读取 SillyTavern `chara` / `ccv3` 元数据；JSON 会按字段识别角色卡、世界书、模型预设、正则等；图片、视频和音频会作为媒体素材保留。
- **模型目录**：内置 Cindy 模型目录，并可只读探测本机 CC Switch 数据库中的模型列表；节点只保存模型 ID，不保存密钥。
- **LangFlow 桥接（可选）**：如果本机运行了 LangFlow，本地桥可以代理健康检查、文件上传和 flow 运行。
- **流水线脚本钩子（可选）**：世界书、人物卡和酒馆导出节点可以通过 `scripts/` 下的自定义脚本接入。
- **本地保存**：项目节点、连线、导入识别结果和编辑内容保存在浏览器 localStorage，可导出 / 导入项目 JSON。

## 快速开始

只需要 Python 3.8+（标准库即可运行）：

```bash
python3 server.py --port 18765
```

打开：

```
http://127.0.0.1:18765/index.html
```

默认项目为「通用酒馆模板」。也可以直接打开指定工作区：

```
http://127.0.0.1:18765/index.html?project=template
```

## 环境变量（可选）

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `WORKBENCH_PROJECT` | 卡片工程根目录 | `./projects` |
| `WORKBENCH_CARD_PROJECT` | 角色卡导出工程目录 | `$WORKBENCH_PROJECT/st-card` |
| `TW_CARD` | 酒馆导出脚本路径（`tw_card.py`） | `./scripts/tw_card.py` |
| `CCSWITCH_DB` | CC Switch 只读数据库路径 | `~/.cc-switch/cc-switch.db` |
| `LANGFLOW_BASE_URL` / `LANGFLOW_FLOW_ID` | 本机 LangFlow 地址与 flow | 自动探测 `7860-7865` |
| `LANGFLOW_API_KEY` 或 `.langflow-env` | LangFlow 认证；不会返回给浏览器 | 空 |

示例：

```bash
WORKBENCH_PROJECT="$HOME/MyCardProject" python3 server.py --port 18765
```

## 流水线脚本钩子

「运行节点」会调用以下白名单脚本（不存在时会返回错误，不会静默成功）：

- 世界书生成：`scripts/fix_worldbook.py`
- 人物卡生成：`scripts/apply_actual.py`
- 酒馆导出：`TW_CARD` 指向的脚本，默认 `scripts/tw_card.py`，子命令 `export <CARD_PROJECT>`

`scripts/` 目录不属于公开仓库内容，请按自己的卡片工程接入。

## 项目结构

```
.
├── server.py          # 标准库本地桥（静态文件 + API）
├── app.js             # 画布、导入识别、节点编辑与本地保存
├── index.html         # 界面
├── project.json       # 工作台默认配置
├── package.json       # 元数据
├── LICENSE
├── QUICKSTART.md
└── .gitignore
```

## API 概览

- `GET /api/health` — 本地桥健康检查
- `GET /api/model-sources` — 模型来源与目录（Cindy + CC Switch）
- `GET /api/ccswitch/models` — CC Switch 只读模型快照
- `GET /api/langflow/health` — 探测本机 LangFlow
- `POST /api/langflow/upload` — 上传文件到当前 flow
- `POST /api/langflow/run` — 运行 flow
- `POST /api/import/archive` — 在内存中安全展开 ZIP（不执行其中内容）
- `POST /api/run` — 运行白名单脚本节点

## 已知边界

- 模型选择只保存模型 ID 与参数，**不直接调用生成 API**；真实调用需要本地桥或 LangFlow flow 自行接入。
- 世界书 / 人物卡 / 酒馆导出依赖你自己提供的脚本，未接入时节点运行会报错。
- 公开仓库默认不含任何私有角色卡、世界书或媒体素材。

## License

MIT
