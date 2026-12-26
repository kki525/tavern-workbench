#!/usr/bin/env python3
"""Tavern Workbench local bridge — Agent-orchestrated story runtime.

Serves the static Creator Studio / Player UI and a JSON API backed by engine.py.
Only the Python standard library is used. No LangFlow, no prompt-assembly hook.

Run:
  python3 server.py --port 18765
"""
from __future__ import annotations

import argparse
import base64
import copy
import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import engine as eng  # noqa: E402

DATA_DIR = Path(os.environ.get("WORKBENCH_DATA", str(ROOT / "data"))).expanduser().resolve()
CCSWITCH_DB = Path(os.environ.get("CCSWITCH_DB", str(Path.home() / ".cc-switch" / "cc-switch.db"))).expanduser()
ANNOT_DIR = Path(os.environ.get("WORKBENCH_ANNOT_DIR", str(Path.home() / "Documents" / "TavernWorkbench标注"))).expanduser()
MAX_BODY_BYTES = 8 * 1024 * 1024

# Static Cindy catalog snapshot (model IDs only; credentials stay with the Host).
CINDY_CHAT_MODELS = [
    ("deepseek/deepseek-v4-pro", "DeepSeek V4 Pro"), ("deepseek/deepseek-v4-flash", "DeepSeek V4 Flash"),
    ("deepseek/deepseek-flash", "DeepSeek Flash"), ("z-ai/glm-5.4", "GLM 5.4"),
    ("moonshotai/kimi-k3", "Kimi K3"), ("qwen/qwen4-max", "Qwen4 Max"),
    ("bytedance-seed/seed-2.1-pro", "Seed 2.1 Pro"), ("minimax/minimax-m4", "MiniMax M4"),
]
CINDY_MEDIA_MODELS = [
    ("bytedance-seed/seedream-5-5", "Seedream 5.5", "image"),
    ("bytedance-seed/seedream-5-lite", "Seedream 5 Lite", "image"),
    ("bytedance-seed/seedream-5-pro", "Seedream 5 Pro", "image"),
    ("qwen/qwen-image-3", "Qwen Image 3", "image"),
    ("bytedance/seedance-2.6", "Seedance 2.6", "video"),
    ("alibaba/happywan-prime", "HappyWan Prime", "video"),
    ("qwen/qwen-audio-3.1-tts-flash", "Qwen Audio 3.1 TTS Flash", "audio"),
]

ENGINE = eng.Engine(str(DATA_DIR))
RAW = object()  # sentinel: handler already wrote the response body itself

def _model_sources() -> Dict[str, Any]:
    models = [{"id": i, "name": n, "kind": "chat", "mode": "chat"} for i, n in CINDY_CHAT_MODELS]
    models += [{"id": i, "name": n, "kind": k, "mode": k + "_generation"} for i, n, k in CINDY_MEDIA_MODELS]
    sources = [{
        "id": "cindy", "name": "Cindy AI · 目录（仅模型 ID）", "connected": True,
        "models": models, "allowCustomModelId": True,
        "note": "调用凭据由 Cindy Host 管理；本项目只保存模型 ID，不保存密钥。",
    }]
    if CCSWITCH_DB.exists():
        try:
            import sqlite3
            conn = sqlite3.connect("file:%s?mode=ro" % CCSWITCH_DB, uri=True, timeout=1)
            rows = conn.execute("SELECT name, settings_config FROM providers LIMIT 40").fetchall()
            conn.close()
            seen, extra = set(), []
            for name, settings in rows:
                try:
                    cat = (json.loads(settings or "{}").get("modelCatalog") or {}).get("models") or []
                except ValueError:
                    cat = []
                for m in cat:
                    mid = m.get("model") or m.get("id") if isinstance(m, dict) else None
                    if mid and mid not in seen:
                        seen.add(mid)
                        extra.append({"id": str(mid), "name": str(m.get("displayName") or mid),
                                      "kind": "chat", "mode": "chat", "providerName": name})
            if extra:
                sources.append({"id": "ccswitch", "name": "CC Switch · 本机目录（只读）",
                                "connected": True, "models": extra, "allowCustomModelId": True,
                                "note": "只读模型列表，不读取密钥。"})
        except Exception:  # noqa: BLE001
            pass
    return {"ok": True, "sources": sources}


def gateway_probe(payload: Dict[str, Any]) -> Dict[str, Any]:
    gw = eng.Gateway(str(payload.get("baseUrl") or ""), str(payload.get("apiKey") or ""), str(payload.get("model") or ""))
    if not gw.base_url:
        return {"ok": False, "error": "先填写网关地址（OpenAI 兼容 /v1）"}
    try:
        if payload.get("probe") == "models":
            return dict(gw.list_models(), ok=True)
        resp = gw.chat("你是连通性测试。", "回复 OK", temperature=0, max_tokens=8)
        return {"ok": True, "reply": (resp.get("content") or "").strip()[:80], "model": gw.model}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "error": str(exc)}


ROUTES: List[Tuple[re.Pattern, str, Any]] = []


def route(method: str, pattern: str):
    compiled = re.compile("^" + pattern + "$")

    def deco(fn):
        ROUTES.append((compiled, method, fn))
        return fn
    return deco


def parse_body(handler: "Handler") -> Dict[str, Any]:
    length = int(handler.headers.get("Content-Length", "0") or 0)
    if length > MAX_BODY_BYTES:
        raise ValueError("请求体超过 8 MB")
    raw = handler.rfile.read(length) if length else b"{}"
    try:
        data = json.loads(raw.decode("utf-8") or "{}")
    except (ValueError, UnicodeDecodeError) as exc:
        raise ValueError("JSON 解析失败: %s" % exc)
    if not isinstance(data, dict):
        raise ValueError("请求体必须是 JSON 对象")
    return data


# ---------------------------------------------------------------- UI framework (theme + icons)
FRAMEWORK_DIR = ROOT / "framework"
THEMES_FILE = FRAMEWORK_DIR / "themes.json"
ICONS_DIR = FRAMEWORK_DIR / "icons"
_DEFAULT_FW = None


def _default_framework() -> Dict[str, Any]:
    global _DEFAULT_FW
    if _DEFAULT_FW is None:
        try:
            _DEFAULT_FW = json.loads((FRAMEWORK_DIR / "default.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            _DEFAULT_FW = {"id": "default", "name": "默认", "palette": {}, "fonts": {}, "radius": {}, "icons": {}, "customized": False}
    return _DEFAULT_FW


def _sanitize_icon(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_\-\u4e00-\u9fff]", "", str(name or ""))[:40]


def _framework_icons_files() -> List[Dict[str, str]]:
    out = []
    if ICONS_DIR.exists():
        # root icons first (dog theme), then line/ (12 purple stroke icons: creation/chat/player/import/chapters/lore/assets/state/components/settings/agent/layout)
        dirs = [(ICONS_DIR, ""), (ICONS_DIR / "line", "line/")]
        for d, prefix in dirs:
            if not d.is_dir():
                continue
            seen = set()
            # prefer svg when both .svg and .png exist for the same icon name
            for p in sorted(d.iterdir(), key=lambda x: (0 if x.suffix.lower() == ".svg" else 1, x.name)):
                if p.suffix.lower() in (".svg", ".png", ".webp") and p.is_file() and p.stem not in seen:
                    seen.add(p.stem)
                    out.append({"name": prefix + p.stem, "file": prefix + p.name, "type": p.suffix.lower().lstrip(".")})
    return out


@route("GET", r"/api/framework")
def framework_get(h, m, body):
    try:
        themes = json.loads(THEMES_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        themes = {"active": "feitu-wasteland", "presets": []}
    active = themes.get("active") or "feitu-wasteland"
    fw_path = FRAMEWORK_DIR / (active + ".json")
    fw = None
    if fw_path.exists():
        try:
            fw = json.loads(fw_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            fw = None
    if fw is None:
        fw = dict(_default_framework())
    return {"ok": True, "framework": fw, "themes": themes, "icons": _framework_icons_files(),
            "defaults": _default_framework()}


@route("PUT", r"/api/framework")
def framework_put(h, m, body):
    """Persist a customized framework: palette values are validated as CSS colour literals,
    fonts/radius/icons are plain strings; custom_icon (svg markup or data-url) is stored to icons/custom.*"""
    active = str(body.get("id") or "feitu-wasteland")
    active = re.sub(r"[^A-Za-z0-9_\-]", "", active) or "feitu-wasteland"
    fw = dict(_default_framework())
    fw.update({k: v for k, v in (body.get("framework") or {}).items() if k in ("palette", "fonts", "radius", "icons", "name", "id", "version", "customized")})
    fw["id"] = active
    fw["customized"] = True
    colors = {}
    for k, v in (fw.get("palette") or {}).items():
        v = str(v).strip()
        if re.match(r"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$", v) or re.match(r"^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)$", v):
            colors[k] = v
    fw["palette"] = colors
    radius = {}
    for k, v in (fw.get("radius") or {}).items():
        try:
            radius[k] = max(0, min(40, int(v)))
        except (TypeError, ValueError):
            pass
    fw["radius"] = radius
    icons = {str(k): _sanitize_icon(v) for k, v in (fw.get("icons") or {}).items() if _sanitize_icon(v)}
    fw["icons"] = icons
    (FRAMEWORK_DIR / (active + ".json")).write_text(json.dumps(fw, ensure_ascii=False, indent=1), encoding="utf-8")
    themes = {"active": active, "presets": [{"id": active, "name": fw.get("name") or active, "note": "已自定义"}]}
    if active != "feitu-wasteland":
        themes["presets"].insert(0, {"id": "feitu-wasteland", "name": "废土·打捞星海", "note": "夜间废土 · 淡紫星光 · 废土余烬（默认最新版）"})
    THEMES_FILE.write_text(json.dumps(themes, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"ok": True, "framework": fw}


@route("POST", r"/api/framework/reset")
def framework_reset(h, m, body):
    active = str(body.get("id") or "feitu-wasteland")
    active = re.sub(r"[^A-Za-z0-9_\-]", "", active) or "feitu-wasteland"
    if active != "feitu-wasteland":
        try:
            (FRAMEWORK_DIR / (active + ".json")).unlink()
        except OSError:
            pass
    THEMES_FILE.write_text(json.dumps({"active": "feitu-wasteland", "presets": [{"id": "feitu-wasteland", "name": "废土·打捞星海", "note": "夜间废土 · 淡紫星光 · 废土余烬（默认最新版）"}]}, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"ok": True, "framework": _default_framework()}


@route("POST", r"/api/framework/icon")
def framework_icon_upload(h, m, body):
    """Upload a custom icon: {slot, name, svg | dataUrl}. Keeps a sandbox-safe copy in framework/icons/."""
    slot = re.sub(r"[^a-zA-Z0-9_\-]", "", str(body.get("slot") or "brand"))
    name = _sanitize_icon(body.get("name") or "custom-" + slot)
    svg = str(body.get("svg") or "").strip()
    data_url = str(body.get("dataUrl") or "").strip()
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    if svg:
        if not svg.lstrip().startswith("<svg") or "<script" in svg.lower() or "onload" in svg.lower() or "javascript:" in svg.lower():
            return {"ok": False, "error": "只接受纯 SVG（不允许 script/事件属性）"}, 400
        (ICONS_DIR / (name + ".svg")).write_text(svg[:20000], encoding="utf-8")
        return {"ok": True, "name": name, "file": name + ".svg", "type": "svg"}
    mime = re.match(r"^data:image/(png|jpeg|jpg|webp|svg\+xml);base64,", data_url)
    if not data_url or not mime or len(data_url) > 900000:
        return {"ok": False, "error": "只接受 ≤ 600KB 的 png/jpeg/webp/svg data URL"}, 400
    import base64 as _b64
    ext = {"png": "png", "jpeg": "png", "jpg": "png", "webp": "webp", "svg+xml": "svg"}[mime.group(1)]
    raw = _b64.b64decode(data_url.split(",", 1)[1])
    if ext == "svg" and (b"<script" in raw.lower() or b"javascript:" in raw.lower()):
        return {"ok": False, "error": "SVG 不允许 script"}, 400
    (ICONS_DIR / (name + "." + ext)).write_bytes(raw[:700000])
    return {"ok": True, "name": name, "file": name + "." + ext, "type": ext}


@route("GET", r"/api/framework/icon/((?:line/)?[^/]+)")
def framework_icon_get(h, m, body):
    raw = urllib.parse.unquote(m.group(1))
    sub = "line/" if raw.startswith("line/") else ""
    name = re.sub(r"[^A-Za-z0-9_\-\u4e00-\u9fff.]", "", raw[len(sub):])
    p = (ICONS_DIR / sub / name).resolve()
    if not str(p).startswith(str(ICONS_DIR.resolve())) or not p.exists() or not p.is_file():
        return {"ok": False, "error": "icon not found"}, 404
    ctype = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    if p.suffix.lower() == ".svg":
        ctype = "image/svg+xml"
    data = p.read_bytes()
    h.send_response(200)
    h.send_header("Content-Type", ctype)
    h.send_header("Content-Length", str(len(data)))
    h.send_header("Cache-Control", "no-store")
    h.end_headers()
    h.wfile.write(data)
    return RAW



# ----------------------------- screen annotations -----------------------------
@route("POST", r"/api/annotations/save")
def annotation_save(h, m, body):
    """Save a hand-drawn screen annotation: PNG (image data URL) + JSON strokes → ~/Documents/TavernWorkbench标注/."""
    from datetime import datetime
    img = str(body.get("image") or "")
    mm = re.match(r"^data:image/png;base64,(.+)$", img, re.S)
    if not mm:
        return {"ok": False, "error": "image 必须是 data:image/png;base64"}, 400
    raw = base64.b64decode(mm.group(1))
    if len(raw) > 25 * 1024 * 1024:
        return {"ok": False, "error": "截图超过 25MB"}, 413
    meta = body.get("meta") if isinstance(body.get("meta"), dict) else {}
    ANNOT_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    base = "标注-" + stamp
    n = 1
    while (ANNOT_DIR / (base + ".png")).exists():
        n += 1
        base = "标注-" + stamp + "-" + str(n)
    png = ANNOT_DIR / (base + ".png")
    js = ANNOT_DIR / (base + ".json")
    png.write_bytes(raw)
    meta["pngPath"] = str(png)
    js.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return {"ok": True, "path": str(png), "jsonPath": str(js), "relative": base + ".png", "bytes": len(raw), "strokes": len(meta.get("strokes") or [])}


@route("GET", r"/api/annotations/file/([^/]+)")
def annotation_file(h, m, body):
    name = re.sub(r"[^A-Za-z0-9_.\-\u4e00-\u9fff]", "", urllib.parse.unquote(m.group(1)))
    p = (ANNOT_DIR / name).resolve()
    if not str(p).startswith(str(ANNOT_DIR.resolve())) or not p.exists():
        return {"ok": False, "error": "not found"}, 404
    data = p.read_bytes(); ctype = "image/png" if p.suffix.lower() == ".png" else "application/octet-stream"
    h.send_response(200); h.send_header("Content-Type", ctype); h.send_header("Content-Length", str(len(data))); h.end_headers(); h.wfile.write(data)
    return RAW


@route("GET", r"/api/annotations")
def annotation_list(h, m, body):
    out = []
    if ANNOT_DIR.exists():
        for f in sorted(ANNOT_DIR.glob("*.png"), reverse=True)[:30]:
            out.append({"file": f.name, "path": str(f), "size": f.stat().st_size, "mtime": int(f.stat().st_mtime)})
    return {"ok": True, "dir": str(ANNOT_DIR), "items": out}


# ----------------------------- proactive messages (§15) -----------------------------
@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/proactive/schedule")
def proactive_schedule(h, m, body):
    return dict(ENGINE.schedule_proactive(m.group(1), m.group(2), body), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/proactive/fire")
def proactive_fire(h, m, body):
    return dict(ENGINE.fire_proactive(m.group(1), m.group(2), str(body.get("jobId") or "") or None, body), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/proactive/cancel")
def proactive_cancel(h, m, body):
    return dict(ENGINE.cancel_proactive(m.group(1), m.group(2), str(body.get("jobId") or "")), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/proactive/ack")
def proactive_ack(h, m, body):
    return dict(ENGINE.ack_proactive(m.group(1), m.group(2)), ok=True)


@route("POST", r"/api/proactive/tick")
def proactive_tick(h, m, body):
    return dict(ENGINE.proactive_tick(), ok=True)


# ----------------------------- WeChat mini-games -----------------------------
@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/wxgame/play")
def wxgame_play(h, m, body):
    return dict(ENGINE.wx_game_play(m.group(1), m.group(2), body), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/wxgame/settle")
def wxgame_settle(h, m, body):
    return dict(ENGINE.wx_game_settle(m.group(1), m.group(2), body), ok=True)


# ----------------------------- stories -----------------------------

@route("GET", r"/api/health")
def health(h, m, body):
    return {"ok": True, "name": "tavern-workbench", "architecture": "agent-orchestrated", "dataDir": str(DATA_DIR),
            "version": "2.0"}


@route("GET", r"/api/components")
def components(h, m, body):
    return {"ok": True, "registry": eng.BUILTIN_COMPONENTS}


@route("GET", r"/api/model-sources")
def model_sources(h, m, body):
    return _model_sources()


@route("GET", r"/api/stories")
def stories_list(h, m, body):
    return {"ok": True, "stories": ENGINE.list_stories()}


@route("POST", r"/api/stories")
def stories_create(h, m, body):
    return {"ok": True, "story": ENGINE.create_story(body)}


@route("GET", r"/api/stories/([^/]+)")
def stories_get(h, m, body):
    return {"ok": True, "story": ENGINE.get_story(m.group(1))}


@route("PUT", r"/api/stories/([^/]+)")
def stories_update(h, m, body):
    return {"ok": True, "story": ENGINE.update_story(m.group(1), body)}


@route("DELETE", r"/api/stories/([^/]+)")
def stories_delete(h, m, body):
    return {"ok": ENGINE.delete_story(m.group(1))}


@route("GET", r"/api/stories/([^/]+)/saves")
def saves_list(h, m, body):
    return {"ok": True, "saves": ENGINE.list_saves(m.group(1))}


@route("POST", r"/api/stories/([^/]+)/saves")
def saves_create(h, m, body):
    return {"ok": True, "save": ENGINE.new_save(m.group(1), body)}


@route("GET", r"/api/stories/([^/]+)/saves/([^/]+)")
def save_get(h, m, body):
    return {"ok": True, "save": ENGINE.get_save(m.group(1), m.group(2))}


@route("GET", r"/api/stories/([^/]+)/saves/([^/]+)/view")
def save_view(h, m, body):
    return {"ok": True, "view": ENGINE.build_view(m.group(1), m.group(2))}


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/turn")
def save_turn(h, m, body):
    return dict(ENGINE.run_turn(m.group(1), m.group(2), body), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/rollback")
def save_rollback(h, m, body):
    save = ENGINE.rollback(m.group(1), m.group(2), str(body.get("turnId") or ""))
    return {"ok": True, "save": save, "view": ENGINE.build_view(m.group(1), m.group(2))}


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/regenerate")
def save_regenerate(h, m, body):
    return dict(ENGINE.regenerate(m.group(1), m.group(2), str(body.get("turnId") or ""), body.get("payload") or {}), ok=True)


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/manual")
def save_manual(h, m, body):
    save = ENGINE.manual_edit(m.group(1), m.group(2), body)
    return {"ok": True, "save": save, "view": ENGINE.build_view(m.group(1), m.group(2))}


@route("GET", r"/api/stories/([^/]+)/saves/([^/]+)/logs")
def save_logs(h, m, body):
    save = ENGINE.get_save(m.group(1), m.group(2))
    return {"ok": True, "schedulerLog": save.get("schedulerLog"), "retrievalLog": save.get("retrievalLog"),
            "triggerLog": save.get("triggerLog"), "changeLog": save.get("changeLog"),
            "budget": save.get("budget"), "memory": save.get("memory"), "memoryStruct": save.get("memoryStruct"),
            "pending": save.get("pending"), "turns": save.get("turns")}


@route("POST", r"/api/stories/([^/]+)/saves/([^/]+)/assemble")
@route("GET", r"/api/stories/([^/]+)/saves/([^/]+)/assemble")
def save_assemble(h, m, body):
    """Preview the Assemble layers for the current state (no model call)."""
    story = ENGINE.get_story(m.group(1))
    save = ENGINE.get_save(m.group(1), m.group(2))
    state = copy.deepcopy(save.get("state") or {})
    cfg = story.get("config") or {}
    pipe = story.get("pipeline") or {}
    msg = str((body or {}).get("message") or "（下一句玩家输入）")
    queries = [msg, str(((story.get("chapters") or [{}])[0]).get("goal") or "")]
    selected = eng.retrieve_lore(story, state, queries, int((cfg.get("retrieval") or {}).get("budgetChars") or 2400))[0] if pipe.get("ragEnabled", True) else []
    asm = eng.assemble_messages(story, state, save, selected, str((body or {}).get("brief") or ""), msg, str(cfg.get("stylePrompt") or ""))
    return {"ok": True, "audit": asm["audit"], "sections": [{"title": t, "text": b} for t, b in asm["sections"]], "count": len(asm["messages"]),
            "messages": [{"role": mm["role"], "content": str(mm["content"])[:1200]} for mm in asm["messages"]]}


@route("GET", r"/api/tasks/([^/]+)")
def task_get(h, m, body):
    return {"ok": True, "task": ENGINE.task_status(m.group(1))}


@route("POST", r"/api/stories/([^/]+)/components/generate")
def comp_generate(h, m, body):
    task = ENGINE.start_component_task(m.group(1), body)
    return {"ok": True, "task": task}


@route("POST", r"/api/gateway/probe")
def gw_probe(h, m, body):
    return gateway_probe(body)


@route("POST", r"/api/creatives/architect")
def architect(h, m, body):
    return dict(ENGINE.architect(body), ok=True)


@route("POST", r"/api/import/migrate/preview")
def migrate_preview(h, m, body):
    return dict(ENGINE.migrate_preview(body), ok=True)


@route("POST", r"/api/stories/([^/]+)/import/apply")
def migrate_apply(h, m, body):
    return dict(ENGINE.migrate_apply(m.group(1), body), ok=True)


@route("POST", r"/api/stories/([^/]+)/export")
def story_export(h, m, body):
    return {"ok": True, "story": ENGINE.get_story(m.group(1)), "exportedAt": eng.now_iso()}


class Handler(SimpleHTTPRequestHandler):
    server_version = "TavernWorkbench/2.0"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, fmt, *args):  # quieter default logging
        sys.stderr.write("[workbench] " + (fmt % args) + "\n")

    def _json(self, data: Dict[str, Any], status: int = 200) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _dispatch(self, method: str) -> None:
        path = self.path.split("?", 1)[0]
        if not path.startswith("/api/"):
            if method == "GET":
                return super().do_GET()
            self.send_error(405)
            return
        body: Dict[str, Any] = {}
        try:
            if method in ("POST", "PUT", "PATCH"):
                body = parse_body(self)
        except ValueError as exc:
            return self._json({"ok": False, "error": str(exc)}, 400)
        for pattern, verb, fn in ROUTES:
            if verb != method:
                continue
            match = pattern.match(path)
            if not match:
                continue
            try:
                result = fn(self, match, body)
                if result is RAW:
                    return None
                return self._json(result if isinstance(result, dict) else {"ok": True, "result": result})
            except eng.EngineError as exc:
                status = 502 if "模型网关" in str(exc) or "无法连接" in str(exc) else 400
                return self._json({"ok": False, "error": str(exc)}, status)
            except Exception as exc:  # noqa: BLE001
                import traceback
                traceback.print_exc()
                return self._json({"ok": False, "error": "内部错误: %s" % exc}, 500)
        self._json({"ok": False, "error": "未知接口: %s %s" % (method, path)}, 404)

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Allow", "GET,POST,PUT,DELETE,OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()


def main() -> None:
    parser = argparse.ArgumentParser(description="启动 Tavern Workbench（Agent 调度版）")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18765)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print("Tavern Workbench (Agent 调度版): http://%s:%d/index.html" % (args.host, args.port))

    # §15 后端调度 worker：每分钟扫描到期主动消息（关掉页面也照发）
    import threading as _th, time as _time
    def _proactive_worker():
        while True:
            try:
                d = ENGINE.proactive_tick()
                if d.get("fired"):
                    print("[proactive] fired:", ", ".join(d["fired"]), flush=True)
            except Exception as exc:  # noqa: BLE001
                sys.stderr.write("[proactive] tick error: %s\n" % exc)
            _time.sleep(30)
    _th.Thread(target=_proactive_worker, daemon=True, name="proactive-worker").start()
    print("数据目录: %s" % DATA_DIR)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
