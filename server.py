#!/usr/bin/env python3
"""Tavern Workbench local bridge — Agent-orchestrated story runtime.

Serves the static Creator Studio / Player UI and a JSON API backed by engine.py.
Only the Python standard library is used. No LangFlow, no prompt-assembly hook.

Run:
  python3 server.py --port 18765
"""
from __future__ import annotations

import argparse
import copy
import json
import mimetypes
import os
import re
import sys
import urllib.error
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
import engine as eng  # noqa: E402

DATA_DIR = Path(os.environ.get("WORKBENCH_DATA", str(ROOT / "data"))).expanduser().resolve()
CCSWITCH_DB = Path(os.environ.get("CCSWITCH_DB", str(Path.home() / ".cc-switch" / "cc-switch.db"))).expanduser()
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
    print("数据目录: %s" % DATA_DIR)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
