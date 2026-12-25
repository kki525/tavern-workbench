#!/usr/bin/env python3
"""Tavern Workbench 本地模型网关（OpenAI 兼容，127.0.0.1:8791）。

浏览器/工作台只看到 http://127.0.0.1:8791/v1，不接触任何密钥；
上游地址与密钥从 ~/pet-insurance-agent/.env 读取（PET_AGENT_BASE_URL / PET_AGENT_API_KEY / PET_AGENT_MODEL），
只在本进程内拼到发往上游的 Authorization 头里。

接口：
  GET  /v1/models             返回可用模型 id（默认 deepseek-flash，另附 PET_AGENT_MODEL）
  POST /v1/chat/completions   原样转发（含 tools / tool_calls / stream=false）

用法：python3 tw_gateway.py [--port 8791]
"""
from __future__ import annotations

import argparse
import json
import os
import ssl
import sys
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

try:  # Python.org 3.8 on macOS misses the system CA bundle unless certifi is installed
    import certifi  # type: ignore
    SSL_CTX = ssl.create_default_context(cafile=certifi.where())
except Exception:  # noqa: BLE001
    try:
        SSL_CTX = ssl.create_default_context(cafile="/etc/ssl/cert.pem")
    except Exception:  # noqa: BLE001
        SSL_CTX = ssl._create_unverified_context()

ENV_PATHS = [
    Path(os.environ.get("TW_GATEWAY_ENV", str(Path(__file__).resolve().parent / ".env.local"))).expanduser(),
    Path.home() / "pet-insurance-agent" / ".env",
]


def load_env() -> dict:
    """优先读工作台自己的 .env.local（chmod 600，git 忽略），没有的键再回落到 ~/pet-insurance-agent/.env。"""
    cfg: dict = {}
    for path in reversed(ENV_PATHS):
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except OSError:
            continue
        for line in lines:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


ENV = load_env()
_UPSTREAM = (ENV.get("TW_GATEWAY_UPSTREAM") or ENV.get("PET_AGENT_BASE_URL") or "https://api.deepseek.com/v1").rstrip("/")
# 用户常给 https://host 而不带 /v1；OpenAI 兼容路径需要 /v1
if not _UPSTREAM.endswith("/v1") and "/v1/" not in _UPSTREAM and not _UPSTREAM.endswith("/chat/completions"):
    _UPSTREAM = _UPSTREAM + "/v1"
BASE = _UPSTREAM
KEY = ENV.get("TW_GATEWAY_KEY") or ENV.get("PET_AGENT_API_KEY") or ""
DEFAULT_MODEL = ENV.get("TW_GATEWAY_MODEL") or ENV.get("PET_AGENT_MODEL") or "deepseek-flash"
MODELS = list(dict.fromkeys([DEFAULT_MODEL, "deepseek-v4-flash", "deepseek-v4-pro", "glm-5.3", "glm-5.4"]))


class Handler(BaseHTTPRequestHandler):
    server_version = "TWGateway/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("[tw-gateway] " + (fmt % args) + "\n")

    def _json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path in ("/v1/models", "/models"):
            return self._json({"object": "list", "data": [{"id": m, "object": "model", "owned_by": "local-gateway"} for m in MODELS]})
        if path in ("/health", "/"):
            return self._json({"ok": True, "upstreamConfigured": bool(KEY), "defaultModel": DEFAULT_MODEL})
        return self._json({"error": {"message": "not found"}}, 404)

    def do_POST(self):
        path = self.path.split("?", 1)[0]
        if path not in ("/v1/chat/completions", "/chat/completions"):
            return self._json({"error": {"message": "only /v1/chat/completions is proxied"}}, 404)
        if not KEY:
            return self._json({"error": {"message": "上游密钥未配置（~/pet-insurance-agent/.env 的 PET_AGENT_API_KEY）"}}, 500)
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 4 * 1024 * 1024:
            return self._json({"error": {"message": "bad body size"}}, 400)
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except ValueError:
            return self._json({"error": {"message": "invalid JSON"}}, 400)
        if not payload.get("model"):
            payload["model"] = DEFAULT_MODEL
        upstream = BASE + ("/chat/completions" if BASE.endswith("/v1") else "/v1/chat/completions")
        req = urllib.request.Request(upstream, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "Authorization": "Bearer " + KEY}, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=120, context=SSL_CTX) as resp:
                body = resp.read()
                self.send_response(resp.status)
                self.send_header("Content-Type", resp.headers.get("Content-Type", "application/json"))
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Access-Control-Allow-Origin", "*")
                self.end_headers()
                self.wfile.write(body)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:1200]
            self._json({"error": {"message": "upstream HTTP %s" % exc.code, "detail": detail}}, 502)
        except Exception as exc:  # noqa: BLE001
            self._json({"error": {"message": "upstream unreachable: %s" % exc}}, 502)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8791)
    args = ap.parse_args()
    print("TW Gateway (OpenAI compatible): http://%s:%d/v1  model=%s  key=%s" % (
        args.host, args.port, DEFAULT_MODEL, "已加载" if KEY else "缺失"), flush=True)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
