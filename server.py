#!/usr/bin/env python3
"""自由创作工作台的本地桥。只提供本项目需要的白名单命令。"""
from __future__ import annotations
import json
import base64
import io
import mimetypes
import os
import secrets
import sqlite3
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
ROOT = Path(__file__).resolve().parent
PROJECT = Path(os.environ.get('WORKBENCH_PROJECT', str(ROOT / 'projects'))).expanduser().resolve()
CARD_PROJECT = Path(os.environ.get('WORKBENCH_CARD_PROJECT', str(PROJECT / 'st-card'))).expanduser().resolve()
TW_CARD = Path(os.environ.get('TW_CARD', str(ROOT / 'scripts' / 'tw_card.py'))).expanduser()
LANGFLOW_BASE_OVERRIDE = os.environ.get('LANGFLOW_BASE_URL', '').rstrip('/')
LANGFLOW_BASE = LANGFLOW_BASE_OVERRIDE or 'http://127.0.0.1:7860'
LANGFLOW_PORTS = (7860, 7863, 7861, 7862, 7864, 7865)
LANGFLOW_FLOW_ID = os.environ.get('LANGFLOW_FLOW_ID', '')
LANGFLOW_ENV_FILE = ROOT / '.langflow-env'
CCSWITCH_DB = Path(os.environ.get('CCSWITCH_DB', str(Path.home() / '.cc-switch' / 'cc-switch.db'))).expanduser()
# A Discord card can contain embedded images and exceed the old 12 MB guard.
# Keep the browser request and decoded file limits explicit while allowing the
# workbench's existing 64 MB per-entry limit.
LANGFLOW_UPLOAD_MAX_BYTES = 64 * 1024 * 1024
LANGFLOW_UPLOAD_REQUEST_MAX_BYTES = 96 * 1024 * 1024

# Cindy 模型由 Host 管理，工作台只保存模型 ID，不保存 endpoint 或凭据。
# 这些是本次 Host 查询到的可选文本模型，用户也可以在节点里填入其它已授权 ID。
# Cindy Host 已核验的可选模型目录。项目只保存 model ID，不保存密钥。
CINDY_CHAT_MODELS = [
    ('moonshotai/kimi-k3', 'Kimi K3'),
    ('z-ai/glm-5.2', 'GLM 5.2'),
    ('z-ai/glm-5.3', 'GLM 5.3'),
    ('deepseek/deepseek-v4-pro', 'DeepSeek V4 Pro'),
    ('deepseek/deepseek-v4-flash', 'DeepSeek V4 Flash'),
    ('bytedance-seed/seed-2.1-pro', 'Seed 2.1 Pro'),
    ('deepseek/deepseek-flash', 'DeepSeek Flash'),
    ('deepseek/deepseek-v4-flash-promo', 'DeepSeek V4 Flash Promo'),
    ('deepseek/deepseek-v4-flash-vision-exp', 'DeepSeek V4 Flash Vision Exp'),
    ('deepseek/deepseek-v4.1-flash', 'DeepSeek V4.1 Flash'),
    ('deepseek/deepseek-v4.1-flash-promo', 'DeepSeek V4.1 Flash Promo'),
    ('minimax/minimax-m3.1-flash', 'MiniMax M3.1 Flash'),
    ('minimax/minimax-m4', 'MiniMax M4'),
    ('minimax/minimax-m4-highspeed', 'MiniMax M4 Highspeed'),
    ('moonshotai/kimi-k2.8-preview', 'Kimi K2.8 Preview'),
    ('moonshotai/kimi-k3.1-pro', 'Kimi K3.1 Pro'),
    ('moonshotai/kimi-k3.1-pro-highspeed', 'Kimi K3.1 Pro Highspeed'),
    ('moonshotai/kimi-k3.2-flash', 'Kimi K3.2 Flash'),
    ('qwen/qwen3.8-27b', 'Qwen3.8 27B'),
    ('qwen/qwen3.8-flash', 'Qwen3.8 Flash'),
    ('qwen/qwen3.8-max', 'Qwen3.8 Max'),
    ('qwen/qwen3.8-omni-flash', 'Qwen3.8 Omni Flash'),
    ('qwen/qwen4-35b-a3b', 'Qwen4-35B-A3B'),
    ('qwen/qwen4-max', 'Qwen4 Max'),
    ('stepfun/step-5', 'Step 5'),
    ('tencent/hy4', 'Hy4'),
    ('tencent/hy4-flash', 'Hy4 Flash'),
    ('tencent/hy4-preview', 'Hy4 preview'),
    ('xiaomi/mimo-v2.6-flash', 'MiMo V2.6 Flash'),
    ('xiaomi/mimo-v2.6-pro', 'MiMo V2.6 Pro'),
    ('z-ai/glm-5.3-flash', 'GLM 5.3 Flash'),
    ('z-ai/glm-5.3-flashx', 'GLM 5.3 FlashX'),
    ('z-ai/glm-5.4', 'GLM 5.4'),
]
CINDY_MEDIA_MODELS = [
    *[(model_id, name, 'image') for model_id, name in [
    ('bytedance-seed/seedream-5-5', 'Seedream 5.5'),
    ('bytedance-seed/seedream-5-lite', 'Seedream 5 Lite'),
    ('bytedance-seed/seedream-5-pro', 'Seedream 5 Pro'),
    ('qwen/qwen-image-3', 'Qwen Image 3'),
    ('qwen/qwen-image-3-pro', 'Qwen Image 3 Pro'),
    ]],
    *[(model_id, name, 'video') for model_id, name in [
    ('alibaba/happywan', 'HappyWan'),
    ('alibaba/happywan-prime', 'HappyWan Prime'),
    ('bytedance/seedance-2.5', 'Seedance 2.5'),
    ('bytedance/seedance-2.5-flash', 'Seedance 2.5 Flash'),
    ('bytedance/seedance-2.6', 'Seedance 2.6'),
    ('minimax/minimax-h3', 'MiniMax H3'),
    ]],
    *[(model_id, name, 'audio') for model_id, name in [
    ('qwen-audio-3.1-realtime-flash', 'Qwen Audio 3.1 Realtime Flash'),
    ('qwen-audio-3.1-realtime-plus', 'Qwen Audio 3.1 Realtime Plus'),
    ('qwen/qwen-audio-3.1-tts-flash', 'Qwen Audio 3.1 TTS Flash'),
    ('qwen/qwen-audio-3.1-tts-plus', 'Qwen Audio 3.1 TTS Plus'),
    ]],
]
CINDY_MODELS = [
    *[{'id': model_id, 'name': name, 'kind': 'chat', 'mode': 'chat'} for model_id, name in CINDY_CHAT_MODELS],
    *[{'id': model_id, 'name': name, 'kind': kind, 'mode': f'{kind}_generation'} for model_id, name, kind in CINDY_MEDIA_MODELS],
]

def ccswitch_snapshot():
    """从 CC Switch SQLite 只读读取模型目录和代理状态，绝不返回 settings_config。"""
    result = {
        'ok': False,
        'source': {'id': 'ccswitch', 'name': 'CC Switch · 本机代理'},
        'proxy': None,
        'providers': [],
        'models': [],
    }
    if not CCSWITCH_DB.exists():
        result['error'] = f'未找到 CC Switch 数据库：{CCSWITCH_DB}'
        return result
    conn = None
    try:
        conn = sqlite3.connect(f'file:{CCSWITCH_DB}?mode=ro', uri=True, timeout=1)
        conn.row_factory = sqlite3.Row
        proxy_rows = conn.execute(
            'SELECT app_type, proxy_enabled, listen_address, listen_port, enabled '
            'FROM proxy_config ORDER BY app_type'
        ).fetchall()
        proxy = [
            {
                'appType': row['app_type'],
                'proxyEnabled': bool(row['proxy_enabled']),
                'address': row['listen_address'],
                'port': row['listen_port'],
                'enabled': bool(row['enabled']),
            }
            for row in proxy_rows
        ]
        result['proxy'] = proxy
        rows = conn.execute(
            'SELECT id, app_type, name, is_current, in_failover_queue, provider_type, settings_config '
            "FROM providers WHERE app_type IN ('codex', 'claude', 'gemini', 'grokbuild') "
            'ORDER BY app_type, sort_index, name'
        ).fetchall()
        seen = set()
        for row in rows:
            provider = {
                'id': row['id'],
                'appType': row['app_type'],
                'name': row['name'],
                'isCurrent': bool(row['is_current']),
                'inFailoverQueue': bool(row['in_failover_queue']),
                'providerType': row['provider_type'],
            }
            result['providers'].append(provider)
            try:
                settings = json.loads(row['settings_config'] or '{}')
                catalog = settings.get('modelCatalog') or {}
                models = catalog.get('models') if isinstance(catalog, dict) else []
            except (TypeError, ValueError):
                models = []
            if not isinstance(models, list):
                continue
            for model in models:
                if not isinstance(model, dict):
                    continue
                model_id = model.get('model') or model.get('id')
                if not model_id:
                    continue
                key = (row['id'], row['app_type'], str(model_id))
                if key in seen:
                    continue
                seen.add(key)
                result['models'].append({
                    'id': str(model_id),
                    'name': str(model.get('displayName') or model.get('name') or model_id),
                    'providerId': row['id'],
                    'providerName': row['name'],
                    'appType': row['app_type'],
                    'isCurrent': bool(row['is_current']),
                    'contextWindow': model.get('contextWindow'),
                    'modalities': model.get('inputModalities') or model.get('modalities'),
                })
        result['ok'] = True
        return result
    except (OSError, sqlite3.Error) as exc:
        result['error'] = str(exc)
        return result
    finally:
        if conn is not None:
            conn.close()

def model_sources_snapshot():
    ccswitch = ccswitch_snapshot()
    proxy = next((p for p in (ccswitch.get('proxy') or []) if p.get('appType') == 'codex' and p.get('enabled')), None)
    if proxy is None:
        proxy = next((p for p in (ccswitch.get('proxy') or []) if p.get('appType') == 'codex'), None)
    return {
        'ok': True,
        'sources': [
            {
                'id': 'cindy',
                'providerId': 'xd',
                'name': 'Cindy AI · 个人',
                'connected': True,
                'managedBy': 'Cindy Host',
                'models': CINDY_MODELS,
                'modelCounts': {'chat': len(CINDY_CHAT_MODELS), 'image': sum(1 for m in CINDY_MODELS if m['kind'] == 'image'), 'video': sum(1 for m in CINDY_MODELS if m['kind'] == 'video'), 'audio': sum(1 for m in CINDY_MODELS if m['kind'] == 'audio')},
                'catalogUpdated': '2026-12-23',
                'allowCustomModelId': True,
                'note': '调用凭据由 Cindy Host 管理，项目只保存模型 ID。',
            },
            {
                'id': 'ccswitch',
                'providerId': 'ccswitch',
                'name': 'CC Switch · 本机代理',
                'connected': bool(ccswitch.get('ok')),
                'baseUrl': f"http://{proxy['address']}:{proxy['port']}" if proxy else None,
                'proxy': proxy,
                'models': ccswitch.get('models', []),
                'providers': ccswitch.get('providers', []),
                'allowCustomModelId': True,
                'note': '只读取本机代理状态和模型目录，不读取 API 密钥。',
                'error': ccswitch.get('error'),
            },
        ],
    }

def langflow_auth_headers():
    """为本机 LangFlow 运行接口取得 Bearer token，不把凭据或 token 返回给浏览器。"""
    values = {}
    try:
        if LANGFLOW_ENV_FILE.exists():
            for line in LANGFLOW_ENV_FILE.read_text(encoding='utf-8').splitlines():
                if '=' in line and not line.lstrip().startswith('#'):
                    key, value = line.split('=', 1)
                    values[key.strip()] = value.strip()
        api_key = os.environ.get('LANGFLOW_API_KEY', '').strip() or values.get('LANGFLOW_API_KEY', '').strip()
        if api_key:
            return {'x-api-key': api_key}
        username = os.environ.get('LANGFLOW_SUPERUSER') or values.get('LANGFLOW_SUPERUSER')
        password = os.environ.get('LANGFLOW_SUPERUSER_PASSWORD') or values.get('LANGFLOW_SUPERUSER_PASSWORD')
        if not username or not password:
            return {}
        form = urllib.parse.urlencode({'username': username, 'password': password}).encode('utf-8')
        login = urllib.request.Request(
            LANGFLOW_BASE + '/api/v1/login',
            data=form,
            headers={'Content-Type': 'application/x-www-form-urlencoded'},
            method='POST',
        )
        with urllib.request.urlopen(login, timeout=5) as response:
            payload = json.loads(response.read().decode('utf-8'))
        token = payload.get('access_token')
        return {'Authorization': 'Bearer ' + token} if token else {}
    except (OSError, ValueError, urllib.error.URLError, urllib.error.HTTPError):
        return {}

def langflow_candidates():
    """Yield the configured URL first, then the local ports used by LangFlow."""
    seen = set()
    values = [LANGFLOW_BASE_OVERRIDE] if LANGFLOW_BASE_OVERRIDE else []
    values += [f'http://127.0.0.1:{port}' for port in LANGFLOW_PORTS]
    for value in values:
        value = str(value or '').rstrip('/')
        if value and value not in seen:
            seen.add(value)
            yield value

def probe_langflow():
    """Find a live official LangFlow instance and remember its URL."""
    global LANGFLOW_BASE
    last_error = '官方 LangFlow 未启动'
    for base in langflow_candidates():
        try:
            request = urllib.request.Request(base + '/health_check', method='GET')
            with urllib.request.urlopen(request, timeout=1.5) as response:
                detail = json.loads(response.read().decode('utf-8'))
                if response.status == 200:
                    LANGFLOW_BASE = base
                    return {'ok': True, 'url': base, 'status': response.status, 'detail': detail}
                last_error = f'HTTP {response.status}'
        except urllib.error.HTTPError as exc:
            last_error = f'HTTP {exc.code}'
        except (urllib.error.URLError, TimeoutError, ValueError) as exc:
            last_error = str(getattr(exc, 'reason', exc))
    return {'ok': False, 'url': LANGFLOW_BASE, 'error': '官方 LangFlow 未启动', 'detail': last_error}
def command_for(node_id):
    if node_id == 'worldbook': return [sys.executable, str(ROOT / 'scripts' / 'fix_worldbook.py')]
    if node_id == 'characters': return [sys.executable, str(ROOT / 'scripts' / 'apply_actual.py')]
    if node_id == 'export': return [sys.executable, str(TW_CARD), 'export', str(CARD_PROJECT)]
    return None
class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type')
        self.send_header('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
        super().end_headers()
    def do_OPTIONS(self): self.send_response(204); self.end_headers()
    def do_GET(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/health':
            return self.json_response({'ok': True, 'projectRoot': str(PROJECT), 'cardProject': str(CARD_PROJECT), 'capabilities': ['worldbook','characters','export','langflow-proxy']})
        if path == '/api/langflow/health':
            return self.langflow_health()
        if path == '/api/ccswitch/models':
            return self.json_response(ccswitch_snapshot())
        if path == '/api/model-sources':
            return self.json_response(model_sources_snapshot())
        return super().do_GET()
    def do_POST(self):
        path = self.path.split('?', 1)[0]
        if path == '/api/import/archive':
            return self.import_archive()
        if path == '/api/langflow/upload':
            return self.langflow_upload()
        if path == '/api/langflow/run':
            return self.langflow_run()
        if path != '/api/run': return self.json_response({'ok': False, 'error': 'unknown endpoint'}, 404)
        try:
            length = int(self.headers.get('Content-Length', '0'))
            payload = json.loads(self.rfile.read(length) or '{}')
            node_id = payload.get('nodeId', '')
            command = command_for(node_id)
            if not command: return self.json_response({'ok': False, 'error': '节点没有可执行的本地命令'}, 400)
            if node_id in {'worldbook','characters'} and not PROJECT.exists(): return self.json_response({'ok': False, 'error': f'项目目录不存在: {PROJECT}'}, 400)
            result = subprocess.run(command, cwd=str(ROOT), text=True, capture_output=True, timeout=180)
            output = ''
            if node_id == 'export' and (CARD_PROJECT / 'dist').exists():
                output = '导出目录：' + str(CARD_PROJECT / 'dist') + '\n' + '\n'.join(sorted(p.name for p in (CARD_PROJECT / 'dist').iterdir()))
            return self.json_response({'ok': result.returncode == 0, 'returncode': result.returncode, 'stdout': result.stdout[-12000:], 'stderr': result.stderr[-12000:], 'output': output}, 200 if result.returncode == 0 else 500)
        except subprocess.TimeoutExpired: return self.json_response({'ok': False, 'error': '本地命令超过 180 秒，已停止'}, 504)
        except Exception as exc: return self.json_response({'ok': False, 'error': str(exc)}, 500)
    def json_response(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status); self.send_header('Content-Type', 'application/json; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def langflow_health(self):
        # 1.14.1 的健康接口不需要凭据。实际启动端口可能是 7863 或其它
        # 自动回退端口，因此每次检测按候选顺序探测并记住命中的实例。
        return self.json_response(probe_langflow())
    def langflow_run(self):
        try:
            health = probe_langflow()
            if not health.get('ok'):
                return self.json_response(health, 502)
            length = int(self.headers.get('Content-Length', '0'))
            payload = json.loads(self.rfile.read(length) or '{}')
            flow_id = str(payload.get('flowId') or LANGFLOW_FLOW_ID).strip()
            output_component = str(payload.get('outputComponent') or '').strip()
            tweaks = payload.get('tweaks') if isinstance(payload.get('tweaks'), dict) else {}
            upload_items = payload.get('files') if isinstance(payload.get('files'), list) else []
            uploaded_paths = payload.get('filePaths') if isinstance(payload.get('filePaths'), list) else []
            uploaded_paths = [str(path) for path in uploaded_paths if path]
            if upload_items:
                uploaded = []
                for item in upload_items:
                    if not isinstance(item, dict):
                        continue
                    uploaded.append(self.upload_langflow_item(flow_id, item))
                uploaded = [path for path in uploaded if path]
                if uploaded:
                    uploaded_paths.extend(uploaded)
            if uploaded_paths:
                tweaks = dict(tweaks)
                importer_tweak = dict(tweaks.get('TavernDragDropImporter-main') or {})
                # FileInput is kept for native LangFlow canvas uploads. The
                # workbench sends all flow-storage paths through the custom
                # path-list field, which avoids FileInput's single-string
                # runtime validation and preserves the complete batch.
                importer_tweak['files'] = []
                importer_tweak['file_paths'] = json.dumps(uploaded_paths, ensure_ascii=False)
                tweaks['TavernDragDropImporter-main'] = importer_tweak
            body_data = {
                'input_value': payload.get('inputValue', ''),
                'input_type': payload.get('inputType', 'chat'),
                'output_type': payload.get('outputType', 'any'),
                'tweaks': tweaks,
            }
            if output_component:
                body_data['output_component'] = output_component
            body = json.dumps(body_data, ensure_ascii=False).encode('utf-8')
            headers = {'Content-Type': 'application/json'}
            headers.update(langflow_auth_headers())
            request = urllib.request.Request(LANGFLOW_BASE + '/api/v1/run/' + flow_id, data=body, headers=headers, method='POST')
            with urllib.request.urlopen(request, timeout=180) as response:
                result = json.loads(response.read().decode('utf-8'))
            return self.json_response({'ok': True, 'result': result})
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode('utf-8', errors='replace')
            return self.json_response({'ok': False, 'error': 'LangFlow 运行失败', 'status': exc.code, 'detail': detail[-12000:]}, 502)
        except urllib.error.URLError as exc:
            return self.json_response({'ok': False, 'error': '官方 LangFlow 未启动', 'detail': str(exc.reason)}, 502)
        except Exception as exc:
            return self.json_response({'ok': False, 'error': str(exc)}, 500)
    def upload_langflow_item(self, flow_id, item):
        name = Path(str(item.get('name') or 'imported.txt')).name or 'imported.txt'
        encoded = str(item.get('data') or '')
        if len(encoded) > LANGFLOW_UPLOAD_REQUEST_MAX_BYTES:
            raise ValueError('导入文件请求超过 96 MB，未上传到 LangFlow。')
        try:
            blob = base64.b64decode(encoded, validate=True)
        except (ValueError, TypeError) as exc:
            raise ValueError('导入文件内容不是有效的 base64。') from exc
        if len(blob) > LANGFLOW_UPLOAD_MAX_BYTES:
            raise ValueError('导入文件超过 64 MB，未上传到 LangFlow。')
        boundary = '----CindyLangFlow' + secrets.token_hex(12)
        body = (
            f'--{boundary}\r\n'.encode()
            + f'Content-Disposition: form-data; name="file"; filename="{name}"\r\n'.encode()
            + f'Content-Type: {mimetypes.guess_type(name)[0] or "application/octet-stream"}\r\n\r\n'.encode()
            + blob + f'\r\n--{boundary}--\r\n'.encode()
        )
        headers = {
            'Content-Type': f'multipart/form-data; boundary={boundary}',
            'Content-Length': str(len(body)),
        }
        headers.update(langflow_auth_headers())
        request = urllib.request.Request(
            LANGFLOW_BASE + '/api/v1/files/upload/' + urllib.parse.quote(flow_id, safe=''),
            data=body, headers=headers, method='POST',
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            result = json.loads(response.read().decode('utf-8'))
        return result.get('file_path') or result.get('path')
    def langflow_upload(self):
        """Upload one or more browser-owned files into the current LangFlow flow."""
        try:
            health = probe_langflow()
            if not health.get('ok'):
                return self.json_response(health, 502)
            length = int(self.headers.get('Content-Length', '0'))
            if length <= 0 or length > LANGFLOW_UPLOAD_REQUEST_MAX_BYTES:
                return self.json_response({'ok': False, 'error': '上传内容超过 96 MB。'}, 413)
            payload = json.loads(self.rfile.read(length) or '{}')
            flow_id = str(payload.get('flowId') or LANGFLOW_FLOW_ID).strip()
            items = payload.get('files') if isinstance(payload.get('files'), list) else []
            paths = [self.upload_langflow_item(flow_id, item) for item in items if isinstance(item, dict)]
            return self.json_response({'ok': True, 'paths': [path for path in paths if path]})
        except urllib.error.HTTPError as exc:
            return self.json_response({'ok': False, 'error': 'LangFlow 文件上传失败', 'status': exc.code, 'detail': exc.read().decode('utf-8', errors='replace')[-4000:]}, 502)
        except Exception as exc:
            return self.json_response({'ok': False, 'error': str(exc)}, 500)
    def import_archive(self):
        """Read a Discord ZIP in memory and return safe, non-executed entries."""
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if length <= 0 or length > 60 * 1024 * 1024:
                return self.json_response({'ok': False, 'error': '压缩包超过 60 MB，未导入。'}, 413)
            content_type = self.headers.get('Content-Type', '')
            if 'boundary=' not in content_type:
                return self.json_response({'ok': False, 'error': '缺少 multipart 文件字段。'}, 400)
            boundary = content_type.split('boundary=', 1)[1].strip().strip('"').encode()
            raw = self.rfile.read(length)
            upload = None
            for part in raw.split(b'--' + boundary):
                if b'filename=' not in part:
                    continue
                header_end = part.find(b'\r\n\r\n')
                if header_end >= 0:
                    upload = part[header_end + 4:].rstrip(b'\r\n-')
                    break
            if upload is None:
                return self.json_response({'ok': False, 'error': '没有找到 ZIP 文件。'}, 400)
            entries = []
            total = 0
            with zipfile.ZipFile(io.BytesIO(upload)) as archive:
                infos = [info for info in archive.infolist() if not info.is_dir()]
                if len(infos) > 300:
                    return self.json_response({'ok': False, 'error': '压缩包文件数量超过 300 个，未导入。'}, 413)
                for info in infos:
                    name = info.filename.replace('\\', '/')
                    safe = Path(name)
                    if safe.is_absolute() or '..' in safe.parts:
                        continue
                    if info.file_size > 12 * 1024 * 1024 or total + info.file_size > 50 * 1024 * 1024:
                        return self.json_response({'ok': False, 'error': '压缩包展开后超过 50 MB，未导入。'}, 413)
                    blob = archive.read(info)
                    total += len(blob)
                    entries.append({
                        'name': name,
                        'size': len(blob),
                        'type': mimetypes.guess_type(name)[0] or 'application/octet-stream',
                        'data': base64.b64encode(blob).decode('ascii'),
                    })
            return self.json_response({'ok': True, 'entries': entries, 'count': len(entries), 'bytes': total})
        except zipfile.BadZipFile:
            return self.json_response({'ok': False, 'error': '这不是可读取的 ZIP 文件。'}, 400)
        except Exception as exc:
            return self.json_response({'ok': False, 'error': str(exc)}, 500)
if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='启动 Tavern Workbench 本地桥'); parser.add_argument('--host', default='127.0.0.1'); parser.add_argument('--port', type=int, default=18765); args = parser.parse_args()
    print(f'Tavern Workbench: http://{args.host}:{args.port}/index.html'); print('本地桥能力: 世界书 / 人物卡 / 酒馆导出')
    server = ThreadingHTTPServer((args.host, args.port), lambda *a, **kw: Handler(*a, directory=str(ROOT), **kw))
    try: server.serve_forever()
    except KeyboardInterrupt: print('\\n已停止')
    finally: server.server_close()
