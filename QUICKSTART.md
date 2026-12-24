# Getting Started

## Requirements

- Python 3.8 or newer
- A modern browser (Chrome / Edge / Firefox / Safari)

No third-party Python or Node.js packages are required.

## Start

```bash
python3 server.py --port 18765
```

Open `http://127.0.0.1:18765/index.html`.

If the port is busy, pick another:

```bash
python3 server.py --port 18766
```

## First steps

1. The default project is **通用酒馆模板** (`template`).
2. Switch between **创作模式** and **节点模式** in the top bar.
3. In 节点模式, add nodes from the right-click menu, click nodes to edit, and drag between ports to connect them.
4. Drag a folder, ZIP, PNG, JSON or other file onto the canvas to import and classify it.
5. In the **模型与预设** / **图片生成** / **视频生成** nodes, choose a model ID from the dropdown. Only the model ID and parameters are saved.
6. Export the project JSON from the UI for backup or migration.

## Optional integrations

### Local project directory

Point the bridge at your own card project:

```bash
WORKBENCH_PROJECT="/path/to/card-project" python3 server.py --port 18765
```

### Pipeline scripts

Place your own scripts under `scripts/`:

- `scripts/fix_worldbook.py` — generate/update world book
- `scripts/apply_actual.py` — generate/update character card
- `scripts/tw_card.py` — tavern export (`export <CARD_PROJECT>`)

### LangFlow

If a local LangFlow instance is running on port 7860–7865, the bridge finds it automatically.  
Set `LANGFLOW_BASE_URL`, `LANGFLOW_FLOW_ID`, and either `LANGFLOW_API_KEY` or `.langflow-env` if needed.

### CC Switch

Model catalog can be read (read-only) from `~/.cc-switch/cc-switch.db`. Override with `CCSWITCH_DB`.

## Troubleshooting

| Issue | Fix |
|-------|-----|
| `Address already in use` | Use another `--port` or stop the process on that port |
| Models don't appear | The built-in Cindy catalog is static in `server.py`; edit `CINDY_CHAT_MODELS` / `CINDY_MEDIA_MODELS` to update |
| Node run fails with script missing | Add your own script under `scripts/` or set the corresponding env variable |
| LangFlow endpoints return 502 | Start LangFlow locally or set `LANGFLOW_BASE_URL` |
| Export doesn't work | Provide `TW_CARD` / `scripts/tw_card.py` and `WORKBENCH_CARD_PROJECT` |

## Privacy

- No API keys are stored in project JSON or localStorage.
- The bridge never returns provider secrets.
- Imported archives are expanded in memory with path traversal checks and size limits; imported content is not executed.
