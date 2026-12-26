#!/usr/bin/env python3
"""Agent-orchestrated story runtime for Tavern Workbench.

Replaces the old "preset prompt assembly + keyword-triggered world book + MVU
text blocks + JS extensions" architecture with:

  StoryState (structured, validated, rollback-able)
  Gate-filtered lore retrieval (deterministic conditions before pooling)
  Fixed turn pipeline: schedule -> retrieve -> generate -> style/validate
                       -> asset triggers -> persist + async memory
  Asset packs with declarative triggers resolved by a rule engine
  Component registry (builtin props + sandbox HTML via whitelist API)
  Storyboard-style Creator Studio data, dry-run and real Gateway support
  SillyTavern import/migration with an explicit report

Only the Python standard library is used. Compatible with Python 3.8+.
"""
from __future__ import annotations

import copy
import json
import os
import re
import threading
import time
import uuid
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

NL = "\n"


# --------------------------------------------------------------------------
# helpers
# --------------------------------------------------------------------------

def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def new_id(prefix: str) -> str:
    return "%s-%s" % (prefix, uuid.uuid4().hex[:10])


def clamp(value: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, value))


def as_number(value: Any, default: float = 0.0) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    # keep integral numbers as int so JSON stays clean (chapter: 1, not 1.0)
    return int(num) if float(num).is_integer() else num


def resolve_path(state: Dict[str, Any], path: str) -> Any:
    cur: Any = state
    for part in str(path or "").split("."):
        if isinstance(cur, dict):
            cur = cur.get(part)
        elif isinstance(cur, list):
            try:
                cur = cur[int(part)]
            except (ValueError, IndexError):
                return None
        else:
            return None
    return cur


def set_path(state: Dict[str, Any], path: str, value: Any) -> None:
    parts = str(path).split(".")
    cur = state
    for part in parts[:-1]:
        nxt = cur.get(part)
        if not isinstance(nxt, dict):
            nxt = {}
            cur[part] = nxt
        cur = nxt
    cur[parts[-1]] = value


def compare(left: Any, op: str, right: Any) -> bool:
    if op == "==":
        return left == right
    if op == "!=":
        return left != right
    if op in ("in", "not_in"):
        try:
            hit = left in right if isinstance(right, (list, tuple, set, str, dict)) else False
        except TypeError:
            hit = False
        return hit if op == "in" else not hit
    try:
        a, b = float(left), float(right)
    except (TypeError, ValueError):
        a, b = str(left), str(right)
    if op == ">=":
        return a >= b
    if op == ">":
        return a > b
    if op == "<=":
        return a <= b
    if op == "<":
        return a < b
    return False


# --------------------------------------------------------------------------
# Gate conditions (deterministic; evaluated BEFORE retrieval pooling)
# --------------------------------------------------------------------------

def eval_gate(gate: Any, state: Dict[str, Any]) -> bool:
    """Evaluate a structured gate condition against StoryState.

    Supported nodes:
      {"all": [...]} / {"any": [...]} / {"not": {...}}
      {"var": "chapter", "op": ">=", "value": 3}
      {"unlocked": "character:lin_shi"}   (kinds: character, lore, location)
      {"flag": "mother_truth_revealed", "value": true}
      {"persona": ["p1"], "in": true} / {"personaNot": ["p1"]}
    Empty / missing gate = always allowed.
    """
    if gate is None or gate == {} or gate == []:
        return True
    if isinstance(gate, bool):
        return gate
    if not isinstance(gate, dict):
        return True
    if "all" in gate:
        return all(eval_gate(g, state) for g in (gate.get("all") or []))
    if "any" in gate:
        return any(eval_gate(g, state) for g in (gate.get("any") or []))
    if "not" in gate:
        return not eval_gate(gate.get("not"), state)
    if "var" in gate:
        return compare(resolve_path(state, str(gate["var"])), str(gate.get("op", "==")), gate.get("value"))
    if "unlocked" in gate:
        kind, _, ident = str(gate.get("unlocked")).partition(":")
        bucket = {"character": "characters", "lore": "lore", "location": "locations"}.get(kind, kind + "s")
        return ident in ((state.get("unlocked") or {}).get(bucket) or [])
    if "flag" in gate:
        actual = bool((state.get("flags") or {}).get(str(gate["flag"])))
        expected = gate.get("value", True)
        return actual == bool(expected)
    if "persona" in gate:
        pid = (state.get("persona") or {}).get("id")
        wanted = gate.get("persona") or []
        if isinstance(wanted, str):
            wanted = [wanted]
        inside = pid in wanted
        return not inside if str(gate.get("in", True)) in ("False", "false", "0") else inside
    if "personaNot" in gate:
        pid = (state.get("persona") or {}).get("id")
        return pid not in (gate.get("personaNot") or [])
    return True


# --------------------------------------------------------------------------
# Tokenisation + deterministic mixed retrieval (keyword + char n-gram)
# --------------------------------------------------------------------------

_WORD_RE = re.compile(r"[a-z0-9_]+|[\u4e00-\u9fff]+")


def tokens(text: str) -> set:
    out = set()
    for word in _WORD_RE.findall(str(text or "").lower()):
        if "\u4e00" <= word[0] <= "\u9fff":
            if len(word) == 1:
                out.add(word)
            for i in range(len(word) - 1):
                out.add(word[i:i + 2])
        else:
            out.add(word)
    return out


def lore_allowed(entry: Dict[str, Any], state: Dict[str, Any]) -> bool:
    if entry.get("enabled") is False:
        return False
    bound = entry.get("boundCharacter")
    if bound and bound not in ((state.get("unlocked") or {}).get("characters") or []):
        return False
    pf = entry.get("personaFilter") or {}
    pid = (state.get("persona") or {}).get("id")
    if pf:
        inc = pf.get("include") or []
        exc = pf.get("exclude") or []
        if inc and pid not in inc:
            return False
        if exc and pid in exc:
            return False
    return eval_gate(entry.get("gate"), state)


def retrieve_lore(story: Dict[str, Any], state: Dict[str, Any], queries: List[str],
                  budget_chars: int = 2400) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Two-stage retrieval: gate filter (deterministic), then mixed ranking.

    Returns (selected_entries, log_rows). Never returns gated-out entries.
    """
    pool: List[Dict[str, Any]] = []
    excluded: List[Dict[str, Any]] = []
    for e in story.get("lore") or []:
        if lore_allowed(e, state):
            pool.append(e)
        else:
            excluded.append({"id": e.get("id"), "title": e.get("title"), "reason": "gate"})
    q_tokens = set()
    q_text = " ".join(queries or [])
    for q in queries or []:
        q_tokens |= tokens(q)
    q_low = q_text.lower()
    rows = []
    for e in pool:
        kw = e.get("keywords") or []
        kw_hits = sum(1 for k in kw if k and str(k).lower() in q_low)
        e_tokens = tokens(str(e.get("title") or "") + " " + str(e.get("content") or ""))
        overlap = len(q_tokens & e_tokens)
        score = kw_hits * 3.0 + overlap * 0.8 + as_number(e.get("importance"), 1) * 0.5
        always = bool(e.get("alwaysInject"))
        if always:
            score += 1000
        rows.append({"entry": e, "score": round(score, 3), "kwHits": kw_hits, "overlap": overlap, "always": always})
    rows.sort(key=lambda r: (r["always"], r["score"]), reverse=True)
    selected: List[Dict[str, Any]] = []
    used = 0
    for r in rows:
        # Without any query signal only always-inject / high-importance entries enter.
        if not r["always"] and not queries and as_number(r["entry"].get("importance"), 1) < 2:
            continue
        if not r["always"] and r["score"] <= 0.5:
            continue
        size = len(str(r["entry"].get("content") or ""))
        if selected and used + size > budget_chars:
            continue
        selected.append(r["entry"])
        used += size
    log = []
    for r in rows[:40]:
        chosen = any(r["entry"].get("id") == s.get("id") for s in selected)
        log.append({
            "id": r["entry"].get("id"),
            "title": r["entry"].get("title"),
            "score": r["score"],
            "kwHits": r["kwHits"],
            "selected": chosen,
            "gate": r["entry"].get("gate"),
        })
    log.append({"id": "__excluded__", "title": "被门控过滤：" + str(len(excluded)), "score": 0,
                "selected": False, "excluded": excluded})
    return selected, log


# --------------------------------------------------------------------------
# StoryState + validation
# --------------------------------------------------------------------------

def initial_state(story: Dict[str, Any]) -> Dict[str, Any]:
    vars_init: Dict[str, Any] = {}
    for d in story.get("varDefs") or []:
        vars_init[d["key"]] = d.get("initial", 0 if d.get("type", "number") == "number" else "")
    rel = {}
    for c in story.get("characters") or []:
        r = c.get("initialRelationship") or {}
        rel[c["id"]] = {"affection": as_number(r.get("affection"), 10), "trust": as_number(r.get("trust"), 10),
                        "notes": []}
    unlocked = {"characters": [], "lore": [], "locations": []}
    for k in unlocked:
        for ident in story.get("initialUnlocked", {}).get(k, []):
            if ident not in unlocked[k]:
                unlocked[k].append(ident)
    chapter_defs = story.get("chapters") or []
    start_chapter = as_number(story.get("startChapter"), 1) or 1
    if chapter_defs:
        for c in chapter_defs:
            if as_number(c.get("n"), 1) <= start_chapter:
                for ident in c.get("unlockCharacters") or []:
                    if ident not in unlocked["characters"]:
                        unlocked["characters"].append(ident)
                for ident in c.get("unlockLore") or []:
                    if ident not in unlocked["lore"]:
                        unlocked["lore"].append(ident)
                for ident in c.get("unlockLocations") or []:
                    if ident not in unlocked["locations"]:
                        unlocked["locations"].append(ident)
    return {
        "chapter": start_chapter,
        "scene": None,
        "unlocked": unlocked,
        "vars": vars_init,
        "relationships": rel,
        "flags": {},
        "persona": {"id": story.get("defaultPersona", "player"), "name": story.get("defaultPersonaName", "你")},
    }


def var_defs_map(story: Dict[str, Any]) -> Dict[str, Dict[str, Any]]:
    return {d["key"]: d for d in (story.get("varDefs") or []) if d.get("key")}


def apply_clamp(story: Dict[str, Any], key: str, value: Any) -> Any:
    d = var_defs_map(story).get(key)
    if not d:
        return value
    kind = d.get("type", "number")
    if kind == "number":
        num = as_number(value, as_number(d.get("initial"), 0))
        if d.get("integer"):
            num = round(num)
        return clamp(num, as_number(d.get("min"), -10 ** 9), as_number(d.get("max"), 10 ** 9))
    if kind == "boolean":
        return bool(value)
    if kind == "enum":
        opts = d.get("options") or []
        return value if value in opts else d.get("initial")
    return str(value if value is not None else "")


def validate_changes(story: Dict[str, Any], state: Dict[str, Any],
                     changes: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Deterministic validator. Returns (accepted_changes, rejected_log)."""
    accepted: List[Dict[str, Any]] = []
    rejected: List[Dict[str, Any]] = []
    chapter_ns = [as_number(c.get("n"), 1) for c in (story.get("chapters") or [])]
    max_chapter = max(chapter_ns) if chapter_ns else 999
    char_ids = {c.get("id") for c in (story.get("characters") or [])}
    lore_ids = {e.get("id") for e in (story.get("lore") or [])}
    defs = var_defs_map(story)
    for raw in changes or []:
        if not isinstance(raw, dict):
            continue
        ch = {"path": str(raw.get("path") or ""), "op": str(raw.get("op") or "set"), "value": raw.get("value"),
              "reason": str(raw.get("reason") or "")}
        path, op, value = ch["path"], ch["op"], ch["value"]
        try:
            if path == "chapter":
                cur = as_number(state.get("chapter"), 1)
                if op == "inc":
                    target = cur + int(as_number(value, 1))
                else:
                    target = int(as_number(value, cur))
                if target < cur:
                    rejected.append({"change": ch, "reason": "章节只能递增"})
                    continue
                if chapter_ns and target not in chapter_ns:
                    rejected.append({"change": ch, "reason": "未定义的章节"})
                    continue
                if target > max_chapter:
                    rejected.append({"change": ch, "reason": "超出最终章节"})
                    continue
                ch["value"] = target
                accepted.append(ch)
            elif path in ("unlocked.characters", "unlocked.lore", "unlocked.locations"):
                bucket = path.split(".", 1)[1]
                valid = char_ids if bucket == "characters" else lore_ids if bucket == "lore" else None
                if op == "remove":
                    rejected.append({"change": ch, "reason": "解锁不可逆"})
                    continue
                if bucket == "characters" and value not in char_ids:
                    rejected.append({"change": ch, "reason": "未知人物 id"})
                    continue
                if bucket == "lore" and value not in lore_ids:
                    rejected.append({"change": ch, "reason": "未知条目 id"})
                    continue
                if value in (state.get("unlocked") or {}).get(bucket, []):
                    rejected.append({"change": ch, "reason": "已经解锁"})
                    continue
                ch["value"] = value
                accepted.append(ch)
            elif path.startswith("flags."):
                key = path.split(".", 1)[1]
                if op == "toggle":
                    ch["value"] = not bool((state.get("flags") or {}).get(key))
                else:
                    ch["value"] = bool(value)
                accepted.append(ch)
            elif path.startswith("vars."):
                key = path.split(".", 1)[1]
                if key not in defs:
                    # models sometimes use the display label (暴露值) instead of the key (exposure)
                    alt = next((k for k, d in defs.items() if d.get("label") == key), None)
                    if alt is None:
                        rejected.append({"change": ch, "reason": "未定义的变量 " + key})
                        continue
                    key = alt
                ch["path"] = "vars." + key
                cur = (state.get("vars") or {}).get(key, defs[key].get("initial"))
                if op in ("inc", "add", "decrease", "subtract"):
                    # models sometimes answer with "add"/"decrease"; treat as relative delta
                    nxt = as_number(cur, 0) + (as_number(value, 0) if op in ("inc", "add") else -as_number(value, 0))
                else:
                    nxt = value
                ch["value"] = apply_clamp(story, key, nxt)
                accepted.append(ch)
            elif path.startswith("relationships."):
                parts = path.split(".")
                # models sometimes write the display name (守线人) instead of the id (boss); still only accept unlocked people
                bid = None
                if len(parts) == 3:
                    bid = parts[1] if parts[1] in char_ids else next((c.get("id") for c in (story.get("characters") or []) if c.get("name") == parts[1]), None)
                if not bid or parts[2] not in ("affection", "trust"):
                    rejected.append({"change": ch, "reason": "关系路径无效（需用人物 id，如 relationships.boss.trust）"})
                    continue
                if bid not in ((state.get("unlocked") or {}).get("characters") or []):
                    rejected.append({"change": ch, "reason": "人物尚未解锁，不能更新关系"})
                    continue
                cur = as_number(((state.get("relationships") or {}).get(bid) or {}).get(parts[2]), 0)
                if op in ("inc", "add", "decrease", "subtract"):
                    nxt = cur + (as_number(value, 0) if op in ("inc", "add") else -as_number(value, 0))
                else:
                    nxt = as_number(value, 0)
                ch["path"] = "relationships.%s.%s" % (bid, parts[2])
                ch["value"] = clamp(nxt, -100, 100)
                accepted.append(ch)
            else:
                rejected.append({"change": ch, "reason": "不支持的路径"})
        except (TypeError, ValueError) as exc:
            rejected.append({"change": ch, "reason": "值无效: %s" % exc})
    return accepted, rejected


def apply_changes(state: Dict[str, Any], accepted: List[Dict[str, Any]]) -> None:
    for ch in accepted:
        path, op, value = ch["path"], ch["op"], ch["value"]
        if path == "chapter":
            state["chapter"] = value
        elif path.startswith("unlocked."):
            bucket = path.split(".", 1)[1]
            arr = state.setdefault("unlocked", {}).setdefault(bucket, [])
            if value not in arr:
                arr.append(value)
        elif path.startswith("flags."):
            state.setdefault("flags", {})[path.split(".", 1)[1]] = bool(value)
        elif path.startswith("vars."):
            state.setdefault("vars", {})[path.split(".", 1)[1]] = value
        elif path.startswith("relationships."):
            _, cid, field = path.split(".")
            r = state.setdefault("relationships", {}).setdefault(cid, {"affection": 0, "trust": 0, "notes": []})
            r[field] = value


def chapter_unlocks(story: Dict[str, Any], chapter_n: int) -> List[Dict[str, str]]:
    out = []
    for c in story.get("chapters") or []:
        if as_number(c.get("n"), 0) == as_number(chapter_n, 0):
            for ident in c.get("unlockCharacters") or []:
                out.append({"path": "unlocked.characters", "op": "add", "value": ident, "reason": "章节解锁"})
            for ident in c.get("unlockLore") or []:
                out.append({"path": "unlocked.lore", "op": "add", "value": ident, "reason": "章节解锁"})
            for ident in c.get("unlockLocations") or []:
                out.append({"path": "unlocked.locations", "op": "add", "value": ident, "reason": "章节解锁"})
    return out


def locked_names_mentioned(story: Dict[str, Any], state: Dict[str, Any], text: str) -> List[str]:
    unlocked = (state.get("unlocked") or {}).get("characters") or []
    hits = []
    for c in story.get("characters") or []:
        if c.get("id") in unlocked:
            continue
        names = [c.get("name")] + list(c.get("aliases") or [])
        for n in names:
            if n and str(n) in (text or ""):
                hits.append(str(n))
                break
    return hits


# --------------------------------------------------------------------------
# Asset triggers (rule engine)
# --------------------------------------------------------------------------

def _asset_pool(story: Dict[str, Any]) -> List[Dict[str, Any]]:
    out = []
    for pack in story.get("assetPacks") or []:
        for a in pack.get("assets") or []:
            item = dict(a)
            item["_pack"] = pack.get("id")
            item["_packName"] = pack.get("name")
            out.append(item)
    return out


def asset_gate_ok(asset: Dict[str, Any], state: Dict[str, Any]) -> bool:
    if not eval_gate(asset.get("gate"), state):
        return False
    bound = asset.get("boundCharacter")
    if bound and bound not in ((state.get("unlocked") or {}).get("characters") or []):
        return False
    return True


def eval_asset_triggers(story: Dict[str, Any], state: Dict[str, Any], fired: Dict[str, int],
                        text: str, input_text: str, turn_index: int,
                        existing_asset_ids: Optional[set] = None) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Deterministic trigger evaluation in priority order:
    chapter_node > event > state > keyword > semantic.
    Returns (hits_to_insert, log_rows)."""
    hits: List[Dict[str, Any]] = []
    log: List[Dict[str, Any]] = []
    chapter = as_number(state.get("chapter"), 1)
    scene = state.get("scene")
    text_low = (text or "").lower()
    input_low = (input_text or "").lower()
    for a in _asset_pool(story):
        aid = a.get("id")
        trig = a.get("trigger") or {}
        kind = trig.get("kind") or "chapter_node"
        row = {"assetId": aid, "title": a.get("title"), "kind": kind, "matched": False, "reason": ""}
        if aid in (existing_asset_ids or set()):
            row["reason"] = "已随存档回放，不重复"
            log.append(row)
            continue
        if not asset_gate_ok(a, state):
            row["reason"] = "门控未通过"
            log.append(row)
            continue
        if a.get("once"):
            last = fired.get(aid)
            if last is not None:
                row["reason"] = "一次性资产已触发过"
                log.append(row)
                continue
        cd = a.get("cooldownTurns")
        if cd and aid in fired and turn_index - fired[aid] < int(cd):
            row["reason"] = "冷却中"
            log.append(row)
            continue
        matched = False
        if kind == "chapter_node":
            want_ch = as_number(trig.get("chapter"), 0)
            matched = as_number(chapter, 0) == want_ch or (as_number(chapter, 0) > want_ch and not fired.get("__ch__" + str(aid)))
            if matched and trig.get("scene"):
                matched = str(trig.get("scene")) in str(scene or "") or str(trig.get("scene")) in (text or "")
        elif kind == "event":
            matched = bool((state.get("flags") or {}).get(str(trig.get("eventId"))))
        elif kind == "state":
            matched = eval_gate(trig.get("condition"), state)
        elif kind == "keyword":
            kws = trig.get("keywords") or []
            matched = any(str(k).lower() in text_low or str(k).lower() in input_low for k in kws if k)
        elif kind == "semantic":
            # No embedding model configured: deterministic token-overlap proxy.
            desc = str(trig.get("description") or a.get("description") or "")
            t_tokens = tokens(text or "")
            d_tokens = tokens(desc)
            ratio = len(t_tokens & d_tokens) / max(1, len(d_tokens))
            matched = ratio >= as_number(trig.get("threshold"), 0.3)
        row["matched"] = matched
        row["reason"] = "命中" if matched else "条件未满足"
        log.append(row)
        if matched:
            hits.append({
                "assetId": aid, "title": a.get("title"), "type": a.get("type", "image"),
                "url": a.get("url"), "placement": a.get("placement", "after_text"),
                "caption": a.get("caption") or a.get("description") or "",
                "kind": kind, "pack": a.get("_pack"),
            })
    return hits, log


# --------------------------------------------------------------------------
# Memory + model gateway
# --------------------------------------------------------------------------

class GatewayError(Exception):
    pass


class Gateway:
    """OpenAI-compatible chat completions client (stdlib only)."""

    def __init__(self, base_url: str, api_key: str = "", model: str = "", timeout: int = 90):
        self.base_url = (base_url or "").strip().rstrip("/")
        self.api_key = (api_key or "").strip()
        self.model = (model or "").strip()
        self.timeout = timeout

    def configured(self) -> bool:
        return bool(self.base_url and self.model)

    def _post(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers = {"Content-Type": "application/json"}
        if self.api_key:
            headers["Authorization"] = "Bearer " + self.api_key
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode("utf-8", errors="replace")[-600:]
            except Exception:
                pass
            raise GatewayError("模型网关返回 HTTP %s：%s" % (exc.code, detail))
        except urllib.error.URLError as exc:
            raise GatewayError("无法连接模型网关：%s" % getattr(exc, "reason", exc))
        except (ConnectionError, TimeoutError, OSError) as exc:
            raise GatewayError("模型网关调用失败：%s" % exc)
        except Exception as exc:  # noqa: BLE001
            raise GatewayError("模型网关调用失败：%s" % exc)

    def chat(self, system: str = "", user: str = "", temperature: float = 0.7, max_tokens: int = 1200,
             tools: Optional[List[Dict[str, Any]]] = None,
             messages: Optional[List[Dict[str, Any]]] = None,
             thinking: Optional[str] = None) -> Dict[str, Any]:
        if not self.base_url:
            raise GatewayError("未配置模型网关")
        model = self.model or "default"
        if not self.base_url.endswith("/chat/completions") and "/v1" not in self.base_url:
            path = "/v1/chat/completions"
        elif self.base_url.endswith("/chat/completions"):
            path = ""
        else:
            path = "/chat/completions"
        if messages is None:
            messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        body: Dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if tools:
            body["tools"] = tools
        if thinking == "disabled":
            # reasoning models (deepseek-flash etc.) may spend the whole budget on hidden thinking.
            body["thinking"] = {"type": "disabled"}
            first_sys = next((m for m in messages if m.get("role") == "system"), None)
            if first_sys is not None:
                first_sys["content"] = "直接给出最终答案，不要长篇思考。\n" + str(first_sys.get("content") or "")
        last_exc: Optional[GatewayError] = None
        for attempt in range(3):
            try:
                payload = self._post(path, body)
                break
            except GatewayError as exc:
                last_exc = exc
                msg = str(exc)
                if "thinking" in body and "HTTP 4" in msg:
                    # upstream rejects the thinking switch -> retry without it (prompt hint still helps)
                    body.pop("thinking", None)
                    continue
                transient = ("unreachable" in msg or "无法连接" in msg or "调用失败" in msg or "HTTP 5" in msg)
                if not transient or attempt == 2:
                    raise
                time.sleep(1.2 * (attempt + 1))
        else:
            raise last_exc or GatewayError("模型网关调用失败")
        choices = payload.get("choices") or []
        if not choices:
            raise GatewayError("模型网关没有返回 choices")
        msg = choices[0].get("message") or {}
        return {"content": msg.get("content") or "", "toolCalls": msg.get("tool_calls") or [],
                "usage": payload.get("usage") or {}, "finishReason": choices[0].get("finish_reason")}

    def list_models(self) -> Dict[str, Any]:
        url = self.base_url
        if url.endswith("/chat/completions"):
            url = url[: -len("/chat/completions")] + "/models"
        elif not url.endswith("/models"):
            url = (url + "/models") if url.endswith("/v1") else (url + "/v1/models")
        headers = {}
        if self.api_key:
            headers["Authorization"] = "Bearer " + self.api_key
        req = urllib.request.Request(url, headers=headers, method="GET")
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        ids = [item.get("id") for item in (data.get("data") or []) if isinstance(item, dict) and item.get("id")]
        return {"ok": True, "models": ids}


def char_stage(story: Dict[str, Any], state: Dict[str, Any], c: Dict[str, Any]) -> Dict[str, Any]:
    """渐进人格：按章节/关系阶段，只取当前阶段的细节（stages 数组：{minChapter?, minAffection?, note, fewShot?[]}）。"""
    stages = c.get("stages") or []
    if not stages:
        return {}
    ch = as_number(state.get("chapter"), 1)
    rel = (state.get("relationships") or {}).get(c.get("id")) or {}
    aff = as_number(rel.get("affection"), as_number((c.get("initialRelationship") or {}).get("affection"), 0))
    cur = {}
    for stg in stages:
        if as_number(stg.get("minChapter"), 0) <= ch and as_number(stg.get("minAffection"), -999) <= aff:
            cur = stg
    return cur


def state_for_prompt(story: Dict[str, Any], state: Dict[str, Any]) -> str:
    lines = ["当前章节：第 %s 章 %s" % (state.get("chapter"), chapter_name(story, state.get("chapter")))]
    if state.get("scene"):
        lines.append("当前场景：" + str(state.get("scene")))
    unlocked_ids = (state.get("unlocked") or {}).get("characters") or []
    names = [c.get("name") for c in story.get("characters") or [] if c.get("id") in unlocked_ids]
    lines.append("已解锁人物：" + ("、".join(n for n in names if n) or "无"))
    return "\n".join(lines)


def chapter_name(story: Dict[str, Any], n: Any) -> str:
    for c in story.get("chapters") or []:
        if as_number(c.get("n"), 0) == as_number(n, 0):
            return str(c.get("name") or "")
    return ""


def build_writer_system(story: Dict[str, Any], state: Dict[str, Any], selected_lore: List[Dict[str, Any]],
                        brief: str, style: str) -> str:
    cfg = story.get("config") or {}
    unlocked_ids = (state.get("unlocked") or {}).get("characters") or []
    char_blocks = []
    for c in story.get("characters") or []:
        if c.get("id") not in unlocked_ids and c.get("id") != (state.get("persona") or {}).get("id"):
            continue
        block = "- %s：%s" % (c.get("name"), c.get("bio") or c.get("role") or "")
        if c.get("personality"):
            block += "\n  性格：" + str(c.get("personality"))
        if c.get("speech"):
            block += "\n  说话方式：" + str(c.get("speech"))
        stg = char_stage(story, state, c)
        if stg.get("note"):
            block += "\n  当前阶段：" + str(stg.get("note"))
        if stg.get("fewShot"):
            fs = stg.get("fewShot") or []
            if fs:
                block += "\n  口吻示例：" + " / ".join("「%s」" % str(x)[:80] for x in fs[:3])
        char_blocks.append(block)
    lore_blocks = []
    for e in selected_lore:
        lore_blocks.append("- [%s] %s" % (e.get("title"), str(e.get("content") or "").strip()))
    rules = ["你是故事生成 Agent。只写正文，不写解释，不写变量块或 JSON。"]
    rules.append("只能使用下方「已解锁人物」「本轮设定」「已解锁设定」中给出的事实；不要提及、猜测或剧透未解锁的人物和真相。")
    rules.append("正文使用第二人称或第三人称均可，但必须符合文风与故事配置。")
    rules.append("需要改变状态（推进章节、解锁人物或设定、修改数值、标记事件）时，必须调用 propose_state_change 工具；不要在正文里写出变量格式。")
    if (story.get("proactive") or {}).get("aiSchedule", True):
        rules.append("如果本轮剧情自然留下“稍后再联系/等对方消息/过一会儿告诉你”的悬念，可调用 schedule_followup 预约一条稍后主动发到小手机的短消息（afterMinutes 1–30）；没有这种时机就不要调用，不要强行预约。")
    system = NL.join(rules)
    system += "\n\n## 故事\n标题：%s\n%s" % (story.get("title"), story.get("premise") or "")
    if char_blocks:
        system += "\n\n## 已解锁人物\n" + NL.join(char_blocks)
    if lore_blocks:
        system += "\n\n## 本轮设定（已通过门控）\n" + NL.join(lore_blocks)
    if style:
        system += "\n\n## 文风指令\n" + style
    bans = (story.get("styleRules") or {}).get("bannedWords") or []
    if bans:
        system += "\n禁用词：" + "、".join(bans)
    system += "\n\n## 当前状态\n" + state_for_prompt(story, state)
    system += "\n\n## 本轮调度\n" + (brief or "推进当前章节的自然下一拍。")
    return system


STATE_CHANGE_TOOL = {
    "type": "function",
    "function": {
        "name": "propose_state_change",
        "description": "提案一次故事状态变更。只能使用已定义的路径。",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string", "description": "chapter | unlocked.characters | unlocked.lore | unlocked.locations | flags.<key> | vars.<key> | relationships.<charId>.<affection|trust>"},
                "op": {"type": "string", "enum": ["set", "inc", "add", "toggle"]},
                "value": {"description": "新值或增量"},
                "reason": {"type": "string"},
            },
            "required": ["path", "op", "value", "reason"],
        },
    },
}


SCHEDULE_FOLLOWUP_TOOL = {
    "type": "function",
    "function": {
        "name": "schedule_followup",
        "description": "预约一条该角色的主动消息（稍后发到小手机）。本轮剧情自然留下悬念/角色说要稍后再联系时才调用；普通回合不要调。",
        "parameters": {
            "type": "object",
            "properties": {
                "characterId": {"type": "string", "description": "要发消息的角色 id（必须已解锁）"},
                "afterMinutes": {"type": "number", "description": "多少分钟后发（1–30，超过 30 按 30）"},
                "brief": {"type": "string", "description": "这条主动消息写什么方向（一句话）"},
            },
            "required": ["characterId", "afterMinutes", "brief"],
        },
    },
}


def parse_followup_from_text(text: str) -> List[Dict[str, Any]]:
    out = []
    for m in re.finditer(r"<预约\s+([\w\-]+)\s*[,，]\s*(\d{1,4})\s*[,，]\s*([^>]{1,200})>", text or ""):
        try:
            out.append({"characterId": m.group(1), "afterMinutes": float(m.group(2)), "brief": m.group(3).strip()})
        except ValueError:
            pass
    return out


def parse_changes_from_text(text: str) -> List[Dict[str, Any]]:
    """Fallback: extract a ```json {"changes":[...]}``` block if the model
    ignored tool use. Never treats prose as state."""
    match = re.search(r"```(?:json)?\s*(\{[\s\S]*?\})\s*```", text or "")
    if not match:
        return []
    try:
        data = json.loads(match.group(1))
    except ValueError:
        return []
    changes = data.get("changes") if isinstance(data, dict) else None
    return changes if isinstance(changes, list) else []


def strip_json_block(text: str) -> str:
    return re.sub(r"```(?:json)?\s*\{[\s\S]*?\}\s*```", "", text or "").strip()


def dry_run_writer(story: Dict[str, Any], state: Dict[str, Any], user_text: str, selected_lore: List[Dict[str, Any]],
                   brief: str, l2: Optional[Dict[str, Any]] = None,
                   error_hint: str = "") -> Tuple[str, List[Dict[str, Any]]]:
    """Deterministic local simulator used when no gateway is configured or it failed.
    Produces playable text + conservative state proposals, clearly marked."""
    ch = state.get("chapter")
    lines = ["【本地模拟 · 未调用模型】" + (("（网关失败已降级：%s）" % error_hint[:120]) if error_hint else ""), "（第 %s 章 %s）" % (ch, chapter_name(story, ch))]
    lines.append("你把刚才的念头攥紧：「%s」" % (user_text[:60] or "继续往前走"))
    if l2 and (l2.get("globalSummary") or l2.get("chapterSummaries")):
        lines.append("（L2 滚动摘要兜底：%s）" % (l2.get("globalSummary") or str((l2.get("chapterSummaries") or [{}])[-1].get("summary", ""))[:80]))
    if selected_lore:
        e = selected_lore[0]
        lines.append("（门控放行的设定「%s」此刻生效：%s）" % (e.get("title"), str(e.get("content") or "")[:80]))
    lines.append((brief or "故事继续向前推进。")[:120])
    changes: List[Dict[str, Any]] = []
    # conservative: stay in chapter unless the creator-defined "advance" keyword appears
    advance_words = (story.get("config") or {}).get("advanceKeywords") or ["下一章", "推进剧情", "继续前进"]
    if any(w in (user_text or "") for w in advance_words):
        changes.append({"path": "chapter", "op": "inc", "value": 1, "reason": "玩家请求推进章节（本地模拟）"})
    lines.append("【本轮没有调用真实模型：在故事配置里填写网关后即走真实生成】")
    return NL.join(lines), changes


# --------------------------------------------------------------------------
# §14 混合记忆（L0 常驻核心 / L1 结构化状态 / L2 滚动摘要 / L3 RAG）与
# Assemble 拼装层（固定层顺序，权重从低到高；尾部指令最高权重）
# --------------------------------------------------------------------------

DEFAULT_BUDGET = {"L0": 0.15, "L1": 0.10, "L2": 0.15, "L3": 0.25, "history": 0.30, "tail": 0.05}
# approximate token estimate: CJK chars ≈ 1 token each, ASCII words ≈ 0.3 token/char
def est_tokens(text: str) -> int:
    s = str(text or "")
    if not s:
        return 0
    cjk = sum(1 for ch in s if "\u3000" <= ch <= "\u9fff" or ch in "，。！？：；、“”‘’（）")
    other = len(s) - cjk
    return int(cjk + other * 0.32 + 0.5)


def _truncate_tokens(text: str, limit: int) -> str:
    s = str(text or "")
    if est_tokens(s) <= limit:
        return s
    out = []
    acc = 0
    for ch in s:
        acc += 1 if ("\u3000" <= ch <= "\u9fff" or ch in "，。！？：；、“”‘’（）") else 0.32
        if acc > max(4, limit):
            break
        out.append(ch)
    return "".join(out) + "…"


def memory_budget(story: Dict[str, Any]) -> Dict[str, float]:
    cfg = story.get("config") or {}
    total = int(cfg.get("contextTokens") or 8000)
    b = dict(DEFAULT_BUDGET)
    b.update({k: v for k, v in ((cfg.get("budget") or {}).items()) if k in b})
    return b, total


def l0_core(story: Dict[str, Any]) -> List[Dict[str, Any]]:
    """L0 常驻核心：世界观骨架、主角/核心人物核心设定、文风基线、当前章节目标。"""
    out: List[Dict[str, Any]] = []
    if story.get("premise"):
        out.append({"kind": "premise", "text": "世界观骨架：" + str(story.get("premise"))})
    for c in story.get("characters") or []:
        if c.get("core") or c.get("id") == "player":
            out.append({"kind": "character", "id": c.get("id"),
                        "text": "核心人物 %s：角色 %s；%s；性格 %s；说话 %s" % (
                            c.get("name"), c.get("role") or "", c.get("bio") or "", c.get("personality") or "", c.get("speech") or "")})
    for e in story.get("lore") or []:
        if e.get("core"):
            out.append({"kind": "lore-core", "id": e.get("id"), "text": "核心设定 %s：%s" % (e.get("title"), e.get("content"))})
    out.append({"kind": "style-baseline", "text": "文风基线：" + str((story.get("config") or {}).get("stylePrompt") or "")})
    return out


def l1_state_summary(story: Dict[str, Any], state: Dict[str, Any]) -> List[Dict[str, Any]]:
    """L1 结构化状态摘要（非全量）：章节、解锁、变量、关系、flags、伏笔。"""
    unlocked_ids = (state.get("unlocked") or {}).get("characters") or []
    names = [c.get("name") for c in story.get("characters") or [] if c.get("id") in unlocked_ids]
    chapter = state.get("chapter")
    ch_def = next((c for c in story.get("chapters") or [] if as_number(c.get("n"), 0) == as_number(chapter, 0)), {})
    out = [
        "章节：第 %s 章 %s" % (chapter, chapter_name(story, chapter)),
        "章节目标：%s" % (ch_def.get("goal") or "—"),
        "已解锁人物：%s" % ("、".join(n for n in names if n) or "无"),
        "变量：%s" % ("，".join("%s=%s" % (d.get("label") or d.get("key"), (state.get("vars") or {}).get(d.get("key"), d.get("initial"))) for d in story.get("varDefs") or []) or "无"),
        "关系：%s" % ("，".join("%s(好感%s/信任%s)" % (char_name_by_id(story, k), v.get("affection"), v.get("trust"))
                                for k, v in (state.get("relationships") or {}).items() if k in unlocked_ids) or "无"),
        "已发生事件：%s" % ("、".join(k for k, v in (state.get("flags") or {}).items() if v) or "无"),
    ]
    return [{"kind": "l1-summary", "text": t} for t in out]


def char_name_by_id(story: Dict[str, Any], cid: str) -> str:
    for c in story.get("characters") or []:
        if c.get("id") == cid:
            return str(c.get("name") or cid)
    return cid


def l2_scroll_summary(save: Dict[str, Any]) -> List[Dict[str, Any]]:
    """L2 滚动摘要：最新全局摘要 + 当前章节最新一份摘要 + 悬空伏笔/承诺。"""
    l2 = save.get("memoryStruct") or {}
    out: List[Dict[str, Any]] = []
    if l2.get("globalSummary"):
        out.append({"kind": "global", "text": "全局摘要：" + str(l2.get("globalSummary"))})
    chs = l2.get("chapterSummaries") or []
    if chs:
        last = chs[-1]
        out.append({"kind": "chapter", "text": "第%s章摘要：%s" % (last.get("chapter", "?"), str(last.get("summary") or ""))})
    if l2.get("openPromises"):
        out.append({"kind": "promises", "text": "未回收承诺/伏笔：" + "；".join(str(x) for x in l2.get("openPromises")[:6])})
    if l2.get("keyChoices"):
        out.append({"kind": "choices", "text": "玩家关键选择：" + "；".join(str(x) for x in l2.get("keyChoices")[-5:])})
    return out


def l3_rag_items(selected_lore: List[Dict[str, Any]], per_entry_tokens: int = 220) -> List[Dict[str, Any]]:
    """L3 检索结果：只回关键字段，长设定条目在组装层截断到字段级上限（§14.2）。"""
    items = []
    for e in selected_lore:
        tokens = est_tokens(str(e.get("content") or ""))
        text = _truncate_tokens(str(e.get("content") or ""), per_entry_tokens)
        items.append({"id": e.get("id"), "title": e.get("title"), "text": "[%s] %s" % (e.get("title"), text),
                      "truncated": tokens > per_entry_tokens, "tokens": tokens})
    return items


def assemble_messages(story: Dict[str, Any], state: Dict[str, Any], save: Dict[str, Any], selected_lore: List[Dict[str, Any]],
                      brief: str, user_text: str, style: str) -> Dict[str, Any]:
    """Assemble 拼装层：固定层顺序（权重从低到高），返回 messages 与分层 token 审计。
    [system] L0 + [system] L1 + [system] L2 + [system] L3 + [history] 原文 + [user] + [system·尾部] 文风强化/禁词/格式。
    超限时先砍 L3，再砍对话原文，永不砍 L0/L1。"""
    cfg = story.get("config") or {}
    budget, total = memory_budget(story)
    shares = {k: int(total * v) for k, v in budget.items()}
    sections: List[Tuple[str, str]] = []
    truncated_notes: List[str] = []

    # L0 (never cut)
    l0_items = l0_core(story)
    l0_text = NL.join(x["text"] for x in l0_items)
    l0_used = est_tokens(l0_text)
    if l0_used > shares["L0"]:
        l0_text = _truncate_tokens(l0_text, shares["L0"]); l0_used = shares["L0"]; truncated_notes.append("L0 已压缩到预算上限")
    sections.append(("L0 常驻核心", l0_text))

    # L1 (never cut)
    l1_items = l1_state_summary(story, state)
    l1_text = "当前故事状态摘要：\n" + NL.join(x["text"] for x in l1_items)
    l1_used = min(est_tokens(l1_text), shares["L1"])
    l1_text = _truncate_tokens(l1_text, shares["L1"])
    sections.append(("L1 结构化状态", l1_text))

    # L2
    l2_items = l2_scroll_summary(save)
    l2_text = NL.join(x["text"] for x in l2_items) or "（尚无滚动摘要：前几轮结束后由记忆 Agent 异步生成）"
    l2_used = est_tokens(l2_text)
    if l2_used > shares["L2"]:
        l2_text = _truncate_tokens(l2_text, shares["L2"]); l2_used = shares["L2"]; truncated_notes.append("L2 已压缩到预算上限")
    sections.append(("L2 滚动摘要", l2_text))

    # L3 (cut first when over budget)
    l3_items = l3_rag_items(selected_lore)
    l3_budget = shares["L3"]
    kept = []
    used = 0
    for it in l3_items:
        tk = est_tokens(it["text"])
        if used + tk > l3_budget:
            truncated_notes.append("L3 截断：%s" % it["title"])
            continue
        kept.append(it)
        used += tk
    l3_text = NL.join(it["text"] for it in kept) or "（本轮无检索设定命中）"
    sections.append(("L3 RAG 检索结果（已过门控）", l3_text))

    # history: only recent N turns raw text (L2+L3 covers older)
    hist_turns = (save.get("turns") or [])[-int(cfg.get("historyTurns") or MAX_CHAPTER_HISTORY):]
    hist_parts: List[Tuple[str, str]] = []
    hist_budget = shares["history"]
    hist_used = 0
    for t in reversed(hist_turns):
        part_u = "玩家：" + str(t.get("userText") or "")
        part_a = "旁白：" + str(t.get("text") or "")[:800]
        need = est_tokens(part_u) + est_tokens(part_a)
        if hist_used + need > hist_budget:
            truncated_notes.append("对话原文截断到最近 %d 条" % (len(hist_parts) // 2))
            break
        hist_parts = [(part_u, part_a)] + hist_parts
        hist_used += need
    messages: List[Dict[str, Any]] = []
    for title, body in sections:
        if body:
            messages.append({"role": "system", "content": "【%s】\n%s" % (title, body)})
    # writer task rules as its own system block
    unlocked_ids = (state.get("unlocked") or {}).get("characters") or []
    char_blocks = []
    for c in story.get("characters") or []:
        if c.get("id") not in unlocked_ids and c.get("id") != (state.get("persona") or {}).get("id"):
            continue
        char_blocks.append("- %s [id:%s]（%s）：%s；性格 %s；说话 %s" % (c.get("name"), c.get("id"), c.get("role") or "", c.get("bio") or "", c.get("personality") or "", c.get("speech") or ""))
    var_lines = "；".join("%s=%s(%s %s~%s 初始%s)" % (d.get("key"), d.get("label"), d.get("type", "number"), d.get("min", ""), d.get("max", ""), d.get("initial", "")) for d in story.get("varDefs") or []) or "无"
    rules = ("你是故事生成 Agent。只写正文，不写解释，不写变量块或 JSON。\n"
             "只能使用已解锁人物与本轮设定中的事实；不要提及、猜测或剧透未解锁的人物和真相。\n"
             "需要改变状态（推进章节、解锁人物或设定、修改数值、标记事件）时，必须调用 propose_state_change 工具；不要在正文里写出变量格式。\n"
             "可用状态路径（只能用这些）：chapter（+1 才能进下一章）；vars.<key>，合法 key：%s；flags.<任意中文或英文事件名>；unlocked.characters / unlocked.lore 只能填已定义的人物/设定 id；relationships.<人物id>.affection|trust。\n"
             "%s"
             "## 已解锁人物\n" % (var_lines, ("如果本轮剧情自然留下“稍后再联系/等一会儿再发消息/过会儿告诉你”的悬念，可调用 schedule_followup 工具预约该角色稍后的主动消息（characterId 只能用下方已解锁人物 id；afterMinutes 1–30；brief 一句话）。没有这种时机就不要调用，不要强行预约。\n" if (story.get("proactive") or {}).get("aiSchedule", True) else "")) + (NL.join(char_blocks) or "（仅玩家）") + "\n## 本轮调度 brief\n" + (brief or "推进当前章节的自然下一拍。"))
    extra = str(cfg.get("extraWriterRules") or "").strip()
    if extra:
        rules += "\n" + extra
    messages.append({"role": "system", "content": rules})
    for part_u, part_a in hist_parts:
        messages.append({"role": "user", "content": part_u})
        messages.append({"role": "assistant", "content": part_a})
    messages.append({"role": "user", "content": user_text})
    bans = (story.get("styleRules") or {}).get("bannedWords") or []
    tail = "【尾部指令（最高权重）：回复前确认】\n"
    if style:
        tail += "文风强化：" + style + "\n"
    if bans:
        tail += "禁用词：" + "、".join(bans) + "（一个都不要出现）\n"
    tail += "格式：只输出正文；状态变更只走 propose_state_change 工具调用；剧情留下“稍后再联系”时可调用 schedule_followup 工具预约稍后主动消息（无此时机不调）；不要写 MVU 变量块/JSON 代码块；不要提及未解锁人物。"
    messages.append({"role": "system", "content": tail})

    audit = {
        "totalBudget": total, "shares": shares,
        "L0": {"tokens": l0_used, "share": budget["L0"]},
        "L1": {"tokens": l1_used, "share": budget["L1"]},
        "L2": {"tokens": l2_used, "share": budget["L2"]},
        "L3": {"tokens": used, "share": budget["L3"], "keptIds": [k["id"] for k in kept], "dropped": [it["title"] for it in l3_items if it not in kept]},
        "history": {"tokens": hist_used, "share": budget["history"], "turns": len(hist_parts)},
        "tail": {"tokens": est_tokens(tail), "share": budget["tail"]},
        "truncated": truncated_notes,
    }
    return {"messages": messages, "audit": audit, "sections": sections, "l2_empty": not l2_items}


def compute_tool_budget(audit: Dict[str, Any], asset_hits: List[Dict[str, Any]], selected_lore: List[Dict[str, Any]]) -> Dict[str, Any]:
    """§14.2 工具返回预算：生成 Agent 只拿到 id + 一句话描述的关键字段；
    detail 留在日志/创作端。单轮工具返回 token 占比上限默认 30%。"""
    brief_items = []
    for e in selected_lore:
        brief_items.append("设定#%s：%s" % (e.get("id"), _truncate_tokens(str(e.get("content") or ""), 60)))
    for h in asset_hits:
        brief_items.append("资产#%s：%s" % (h.get("assetId"), _truncate_tokens(str(h.get("title") or "") + " " + str(h.get("caption") or ""), 30)))
    tool_tokens = sum(est_tokens(x) for x in brief_items)
    total = int(audit.get("totalBudget") or 8000)
    cap = int(total * 0.30)
    return {"items": brief_items, "tokens": tool_tokens, "cap": cap, "withinCap": tool_tokens <= cap,
            "pct": round(tool_tokens / max(1, total) * 100, 1), "fullDetailInLog": True}


def text_similarity(a: str, b: str) -> float:
    """Cheap similarity for the style-polish diff cap (character bigram Dice)."""
    def grams(s: str) -> set:
        s = re.sub(r"\s+", "", str(s or ""))
        return {s[i:i + 2] for i in range(max(0, len(s) - 1))}
    ga, gb = grams(a), grams(b)
    if not ga or not gb:
        return 0.0
    return 2.0 * len(ga & gb) / (len(ga) + len(gb))


def merge_memory(current: Dict[str, Any], turn: Dict[str, Any], model_summary: Optional[str], state: Dict[str, Any]) -> Dict[str, Any]:
    """把一轮转成结构化 L2：section 内细节不重复存；模型摘要只负责文字压缩。"""
    mem = copy.deepcopy(current or {})
    if model_summary:
        lines = [ln.strip("- ·* ") for ln in str(model_summary).splitlines() if ln.strip()]
        mem["globalSummary"] = " ".join(lines)[:600]
    else:
        prev = mem.get("globalSummary") or ""
        mem["globalSummary"] = (prev + " " + ("第%s轮：%s" % (turn.get("index"), str(turn.get("userText") or "")[:40]))).strip()[:600]
    ch = state.get("chapter")
    summary_line = (model_summary or "").strip().splitlines()
    line = (summary_line[0].strip("- ·* ") if summary_line else str(turn.get("userText") or ""))[:240]
    chs = mem.setdefault("chapterSummaries", [])
    if not chs or chs[-1].get("chapter") != ch:
        chs.append({"chapter": ch, "summary": line})
    else:
        chs[-1]["summary"] = (chs[-1]["summary"] + " " + line)[:500]
    changes = (turn.get("validation") or {}).get("accepted") or []
    for c in changes:
        if c.get("path") == "flags" or str(c.get("path", "")).startswith("flags."):
            key = str(c.get("path")).split(".", 1)[1]
            if c.get("value"):
                mem.setdefault("openPromises", []).append("伏笔/事件：" + key)
    mem["openPromises"] = list(dict.fromkeys(mem.get("openPromises") or []))[-20:]
    mem.setdefault("keyChoices", []).append("第%s轮：%s" % (turn.get("index"), str(turn.get("userText") or "")[:60]))
    mem["keyChoices"] = mem["keyChoices"][-30:]
    mem["updatedAt"] = now_iso()
    return mem


# --------------------------------------------------------------------------
# Engine
# --------------------------------------------------------------------------

BUILTIN_COMPONENTS = [
    {"id": "opening.bookshelf", "name": "开场白 · 书架抽书", "kind": "opening", "group": "开场白",
     "propsSchema": {"title": "string", "subtitle": "string", "chapters": "array"}},
    {"id": "opening.flashcards", "name": "开场白 · 人物闪卡", "kind": "opening", "group": "开场白",
     "propsSchema": {"title": "string", "subtitle": "string"}},
    {"id": "phone.moments", "name": "小手机 · 朋友圈", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "phone.album", "name": "小手机 · 相册", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "phone.chat", "name": "小手机 · 聊天", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "phone.contacts", "name": "小手机 · 联系人", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "phone.forum", "name": "小手机 · 论坛", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "phone.music", "name": "小手机 · 音乐", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
    {"id": "status.bar", "name": "状态栏", "kind": "status_bar", "group": "状态",
     "propsSchema": {"title": "string"}},
    {"id": "page.news", "name": "新闻版面", "kind": "page", "group": "版面",
     "propsSchema": {"title": "string", "subtitle": "string"}},
    {"id": "inline.scene", "name": "正文场景图", "kind": "inline", "group": "正文",
     "propsSchema": {"assetId": "string"}},
    {"id": "phone.mini", "name": "小手机 · 废土小手机（miniphone-final-package）", "kind": "phone_app", "group": "小手机",
     "propsSchema": {"title": "string"}},
]

MAX_CHAPTER_HISTORY = 8



def _in_dnd(hm: str, start: str, end: str) -> bool:
    """HH:MM in [start, end)；支持跨夜（如 23:00–08:00）。"""
    try:
        h, m = map(int, hm.split(":")); a = int(start.split(":")[0]) * 60 + int(start.split(":")[1]); b = int(end.split(":")[0]) * 60 + int(end.split(":")[1])
        n = h * 60 + m
        return (a <= n or n < b) if a > b else (a <= n < b)
    except Exception:  # noqa: BLE001
        return False

class EngineError(Exception):
    pass


class Engine:
    def __init__(self, data_dir: str):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.stories_file = self.data_dir / "stories.json"
        self.saves_file = self.data_dir / "saves.json"
        self.tasks_file = self.data_dir / "tasks.json"
        self.lock = threading.RLock()
        self.stories: Dict[str, Dict[str, Any]] = {}
        self.saves: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self.tasks: Dict[str, Dict[str, Any]] = {}
        self._load()
        if not self.stories:
            self.stories["sample_ruins"] = build_sample_story()
            self.saves["sample_ruins"] = {}
            self._save_stories()
        self._seed_from_dir(self.data_dir / "seed")
        # schema evolution: make sure new pipeline/budget fields exist on stories saved by earlier builds
        for _st in self.stories.values():
            _pipe = _st.setdefault("pipeline", {})
            for _k, _v in (("memoryAsync", True), ("ragEnabled", True), ("modelJudge", False),
                           ("styleModelDefault", False), ("semanticAssetDefault", False), ("chapterAdvance", "manual+agent")):
                _pipe.setdefault(_k, _v)
            _cfg = _st.setdefault("config", {})
            _cfg.setdefault("contextTokens", 8000)
            _b = _cfg.setdefault("budget", {})
            for _k, _v in DEFAULT_BUDGET.items():
                _b.setdefault(_k, _v)
            _st.setdefault("agentModels", {})

    def _seed_from_dir(self, seed_dir: Path) -> None:
        """首次启动带上随仓库发布的示例故事与演示存档（data/seed/*.json，*.demo-save.json 为存档）。"""
        if not seed_dir.exists():
            return
        changed = False
        for f in sorted(seed_dir.glob("*.json")):
            if f.name.endswith(".demo-save.json"):
                continue
            try:
                st = json.loads(f.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            sid = st.get("id")
            if not sid:
                continue
            if sid not in self.stories:
                self.stories[sid] = st
                self.saves.setdefault(sid, {})
                changed = True
            demo = seed_dir / (sid + ".demo-save.json")
            if demo.exists() and not self.saves.get(sid):
                try:
                    sv = json.loads(demo.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    continue
                if isinstance(sv, dict) and sv.get("id"):
                    sv.pop("pending", None)
                    self.saves.setdefault(sid, {})[sv["id"]] = sv
                    changed = True
        if changed:
            self._save_stories()
            self._save_saves_all()

    def _save_saves_all(self) -> None:
        tmp = self.saves_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.saves, ensure_ascii=False), encoding="utf-8")
        os.replace(str(tmp), str(self.saves_file))

    # ---------------- persistence ----------------
    def _load(self) -> None:
        for attr, path in (("stories", self.stories_file), ("saves", self.saves_file), ("tasks", self.tasks_file)):
            try:
                if path.exists():
                    setattr(self, attr, json.loads(path.read_text(encoding="utf-8")))
            except (OSError, ValueError):
                pass
        # 自愈：旧版 _save_save 曾把单故事存档写成顶层 {saveId: save}，迁移回 {storyId: {saveId: save}}
        if isinstance(self.saves, dict) and self.saves and not any(isinstance(v, dict) and "state" not in v and "storyId" not in v for v in self.saves.values()):
            fixed: Dict[str, Dict[str, Any]] = {}
            for sid, sv in self.saves.items():
                if isinstance(sv, dict) and sv.get("storyId"):
                    fixed.setdefault(sv["storyId"], {})[sid] = sv
            if fixed:
                self.saves = fixed

    def _save_stories(self) -> None:
        tmp = self.stories_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.stories, ensure_ascii=False, indent=1), encoding="utf-8")
        os.replace(str(tmp), str(self.stories_file))

    def _save_save(self, story_id: str) -> None:
        # Persist the whole per-story map: saves.json = {storyId: {saveId: save}}. Writing only
        # saves[story_id] here would drop every other story's saves on the next save.
        tmp = self.saves_file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.saves, ensure_ascii=False), encoding="utf-8")
        os.replace(str(tmp), str(self.saves_file))

    def _save_tasks(self) -> None:
        try:
            self.tasks_file.write_text(json.dumps(self.tasks, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass

    # ---------------- story CRUD ----------------
    def list_stories(self) -> List[Dict[str, Any]]:
        with self.lock:
            out = []
            for sid, st in self.stories.items():
                out.append({
                    "id": sid, "title": st.get("title"), "premise": st.get("premise", ""),
                    "chapters": len(st.get("chapters") or []), "characters": len(st.get("characters") or []),
                    "lore": len(st.get("lore") or []), "assets": sum(len(p.get("assets") or []) for p in st.get("assetPacks") or []),
                    "components": len(st.get("components") or []), "updatedAt": st.get("updatedAt", ""),
                    "saves": len(self.saves.get(sid, {})),
                })
            return out

    def get_story(self, story_id: str) -> Dict[str, Any]:
        with self.lock:
            st = self.stories.get(story_id)
            if not st:
                raise EngineError("故事不存在: " + str(story_id))
            return st

    def create_story(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            st = normalize_story(payload or {})
            st["id"] = st.get("id") or new_id("story")
            st["createdAt"] = st["updatedAt"] = now_iso()
            self.stories[st["id"]] = st
            self.saves.setdefault(st["id"], {})
            self._save_stories()
            return st

    def update_story(self, story_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            st = self.get_story(story_id)
            protected = {"id", "createdAt"}
            for key, value in (patch or {}).items():
                if key in protected:
                    continue
                st[key] = value
            st["updatedAt"] = now_iso()
            self._save_stories()
            return st

    def delete_story(self, story_id: str) -> bool:
        with self.lock:
            if story_id not in self.stories:
                return False
            self.stories.pop(story_id, None)
            self.saves.pop(story_id, None)
            self._save_stories()
            self._save_save(story_id)
            return True

    # ---------------- saves ----------------
    def new_save(self, story_id: str, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        with self.lock:
            st = self.get_story(story_id)
            payload = payload or {}
            sid = payload.get("id") or new_id("save")
            state = initial_state(st)
            if isinstance(payload.get("persona"), dict):
                state["persona"] = {"id": payload["persona"].get("id", "player"),
                                    "name": payload["persona"].get("name", "你")}
            save = {
                "id": sid, "storyId": story_id, "title": payload.get("title") or "存档 " + time.strftime("%m-%d %H:%M"),
                "createdAt": now_iso(), "updatedAt": now_iso(), "state": state, "messages": [], "turns": [],
                "memoryStruct": {"globalSummary": "", "chapterSummaries": [], "openPromises": [], "keyChoices": []},
                "changeLog": [], "triggerLog": [], "retrievalLog": [], "schedulerLog": [],
                "memory": "",
                "firedAssets": {}, "cursors": {"openings": {}, "phone": {}},
                "pending": None, "budget": {"gatewayCalls": 0},
                "proactiveJobs": [], "proactiveLog": [],
            }
            if isinstance(payload.get("restore"), dict):
                # 从导出 / 备份的存档 JSON 恢复（保留原存档 id 与内容）
                rest = payload["restore"]
                if rest.get("id") and rest.get("state"):
                    state_live = self._normalize_save_state(st)
                    saved = copy.deepcopy(rest)
                    saved.setdefault("id", sid)
                    saved.setdefault("storyId", story_id)
                    saved.setdefault("turns", [])
                    saved.setdefault("messages", [])
                    saved.setdefault("changeLog", [])
                    saved.setdefault("firedAssets", {})
                    saved.setdefault("memoryStruct", {"globalSummary": "", "chapterSummaries": [], "openPromises": [], "keyChoices": []})
                    saved.setdefault("budget", {"gatewayCalls": 0})
                    saved["state"] = dict(state_live, **{k: v for k, v in rest["state"].items() if k in ("chapter", "scene", "vars", "flags")})
                    save = saved
            self.saves.setdefault(story_id, {})[sid] = save
            self._save_save(story_id)  # writes the whole {storyId: {saveId: save}} map
            return save

    def _normalize_save_state(self, story: Dict[str, Any]) -> Dict[str, Any]:
        st = initial_state(story)
        return {k: st.get(k) for k in ("unlocked", "relationships", "persona")}

    def get_save(self, story_id: str, save_id: str) -> Dict[str, Any]:
        save = (self.saves.get(story_id) or {}).get(save_id)
        if not save:
            raise EngineError("存档不存在: " + str(save_id))
        return save

    def list_saves(self, story_id: str) -> List[Dict[str, Any]]:
        return [{"id": s["id"], "title": s.get("title"), "updatedAt": s.get("updatedAt"),
                 "turns": len(s.get("turns") or []), "chapter": (s.get("state") or {}).get("chapter")}
                for s in (self.saves.get(story_id) or {}).values()]

    def gateway_for(self, payload: Dict[str, Any]) -> Gateway:
        payload = payload or {}
        gw = payload.get("gateway") if isinstance(payload.get("gateway"), dict) else payload
        return Gateway(str(gw.get("baseUrl") or ""), str(gw.get("apiKey") or ""), str(gw.get("model") or ""))

    # ---------------- turn pipeline ----------------
    def run_turn(self, story_id: str, save_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Schedule -> retrieve -> generate -> style/validate -> triggers -> persist (+async memory)."""
        with self.lock:
            story = self.get_story(story_id)
            save = self.get_save(story_id, save_id)
            # If a previous turn is still pending due to a gateway failure, discard it by rolling back.
            if save.get("pending"):
                self._rollback_pending(story, save)
            user_text = str((payload or {}).get("message") or "").strip()
            if not user_text:
                raise EngineError("消息不能为空")
            state = copy.deepcopy(save["state"])
            before = copy.deepcopy({
                "state": save["state"], "memory": save.get("memory", ""),
                "memoryStruct": save.get("memoryStruct"),
                "firedAssets": save.get("firedAssets", {}),
            })
            turn_id = new_id("turn")
            turn_index = len(save["turns"]) + 1
            cfg = story.get("config") or {}
            pipeline_cfg = story.get("pipeline") or {}
            gateway = self.gateway_for(payload)
            simulate = bool(payload.get("dryRun")) or not gateway.configured()
            sched: List[Dict[str, Any]] = []

            # ① scheduler (rule-based defaults; model scheduler is optional & small)
            sched.append({"agent": "调度", "mode": "规则", "note": "读取 StoryState 与章节定义，生成默认调度单"})
            brief = str(payload.get("brief") or "")
            chapter = as_number(state.get("chapter"), 1)
            ch_def = next((c for c in story.get("chapters") or [] if as_number(c.get("n"), 0) == chapter), {})
            if not brief:
                brief = (ch_def.get("goal") or ("推进第 %s 章「%s」的自然下一拍，不跳出当前章节已知信息。" % (chapter, ch_def.get("name") or "")))
            retrieval_queries = list(payload.get("queries") or []) + [user_text] + ([str(brief)] if brief else [])

            # ② retrieval (gate filter first; L3 can be disabled — story stays playable on L0+L1+L2)
            budget = int((cfg.get("retrieval") or {}).get("budgetChars") or 2400)
            rag_enabled = bool(pipeline_cfg.get("ragEnabled", True))
            model_judge = bool(pipeline_cfg.get("modelJudge", False)) and (not simulate)
            selected_lore, retrieval_log = retrieve_lore(story, state, retrieval_queries, budget) if rag_enabled else ([], [{"id": "__disabled__", "title": "L3 RAG 已关闭（§14.4：靠 L0+L1+L2 仍可玩）", "score": 0, "selected": False}])

            # ③ generation
            model_calls = 0
            chosen_route = ""
            step_mode = (payload.get("mode") or story.get("agentModels") or {}).get("writer") or ""
            gw_for_step = gateway
            # 主 Agent 语义调度（小模型，仅在规则判定不了时启用；失败降级为规则默认）
            if model_judge and not simulate:
                try:
                    sched_gw = self._route_gateway(story, payload, "scheduler")
                    mresp = sched_gw.chat(
                        "你是主 Agent 调度器。根据故事状态与玩家输入，只输出 JSON：{\"brief\":\"本轮生成简报（一句话）\",\"queries\":[\"补充检索词\"],\"need_retrieval\":true}。不要写正文。",
                        "状态：\n%s\n玩家输入：%s\n章节目标：%s" % (state_for_prompt(story, state), user_text, brief),
                        temperature=0.2, max_tokens=240)
                    model_calls += 1
                    m = re.findall(r"\{[\s\S]*\}", mresp.get("content") or "{}")
                    sdata = json.loads(m[0]) if m else {}
                    if sdata.get("brief"):
                        brief = str(sdata["brief"])[:260]
                    for q in (sdata.get("queries") or [])[:4]:
                        retrieval_queries.append(str(q))
                    if sdata.get("need_retrieval") is False and rag_enabled:
                        selected_lore, retrieval_log = [], [{"id": "__disabled__", "title": "主 Agent 判定本轮不需要检索", "score": 0, "selected": False}]
                    sched.append({"agent": "调度", "mode": "模型判定（小模型 · %s）" % sched_gw.model, "note": "brief=" + brief[:80]})
                except (GatewayError, ValueError, TypeError) as exc:
                    sched.append({"agent": "调度", "mode": "规则（模型判定失败已降级）", "note": str(exc)[:120]})
            if simulate:
                text, raw_changes = dry_run_writer(story, state, user_text, selected_lore, brief, save.get("memoryStruct") or {})
                gen_meta = {"simulated": True, "toolCalls": 0}
                asm = None
                followups = []
                sched.append({"agent": "生成", "mode": "本地模拟（未配置网关）", "note": "正文由本地模拟器产出；本轮 tool calls=0；总模型调用 0 次"})
            else:
                gw_for_step = self._route_gateway(story, payload, "writer")
                asm = assemble_messages(story, state, save, selected_lore, brief, user_text, str(payload.get("style") or cfg.get("stylePrompt") or ""))
                # 微信小游戏结算气泡：只进对话历史、低权重、不进人物状态本/长期记忆
                wxgames = [m for m in (save.get("messages") or []) if m.get("kind") == "wxgame"][-4:]
                if wxgames:
                    gmessages = [{"role": "user", "content": "【微信小游戏·系统气泡（低权重，仅作最近互动）】" + " / ".join(str(g.get("text") or "") for g in wxgames)}]
                    # insert before the final user input, after history
                    asm["messages"] = asm["messages"][:-2] + [{"role": "system", "content": "（以下是最近几局微信小游戏的结果，仅供参考，不当设定用）"}] + gmessages + asm["messages"][-2:] if len(asm["messages"]) >= 2 else asm["messages"] + gmessages
                sched.append({"agent": "Assemble", "mode": "固定层序 · 尾部高权重", "note": "L0 %d / L1 %d / L2 %d / L3 %d / 对话 %d / 尾部 %d tokens（预算 %d）" % (
                    asm["audit"]["L0"]["tokens"], asm["audit"]["L1"]["tokens"], asm["audit"]["L2"]["tokens"], asm["audit"]["L3"]["tokens"],
                    asm["audit"]["history"]["tokens"], asm["audit"]["tail"]["tokens"], asm["audit"]["totalBudget"])})
                asm_backup = asm
                text, raw_changes, asm = "", [], asm  # asm stays for audit/debug even if gateway fails below
                sampling = cfg.get("sampling") or {}
                writer_tokens = int(payload.get("maxTokens", max(int(sampling.get("max_tokens") or 1400), 4096)))
                try:
                    resp = gw_for_step.chat(
                        temperature=float(payload.get("temperature", sampling.get("temperature", 0.8))),
                        # reasoning models (deepseek-flash) spend part of max_tokens on hidden reasoning;
                        # floor 4096 keeps the prose from being cut off on long assembled prompts
                        max_tokens=writer_tokens,
                        tools=[STATE_CHANGE_TOOL, SCHEDULE_FOLLOWUP_TOOL],
                        messages=asm["messages"],
                    )
                    if not (resp.get("content") or "").strip() and not (resp.get("toolCalls") or []) and str(resp.get("finishReason") or "") == "length":
                        # reasoning consumed the whole budget → retry once with doubled budget and an "answer now" nudge
                        model_calls += 1
                        resp = gw_for_step.chat(
                            temperature=float(payload.get("temperature", sampling.get("temperature", 0.8))),
                            max_tokens=min(8192, writer_tokens * 2),
                            tools=[STATE_CHANGE_TOOL, SCHEDULE_FOLLOWUP_TOOL],
                            messages=asm["messages"] + [{"role": "user", "content": "（系统提示：本轮思考额度已用尽，请直接输出正文；需要时再调用工具，不要再想。）"}],
                        )
                except GatewayError as exc:
                    # Graceful degradation (§13): never block the player; fall back to local simulator, record the failure.
                    save["pending"] = None
                    save.setdefault("gatewayErrors", []).append({"turnId": turn_id, "error": str(exc), "at": now_iso()})
                    sched.append({"agent": "生成", "mode": "网关失败 → 本地模拟降级", "note": str(exc)[:200]})
                    text, raw_changes = dry_run_writer(story, state, user_text, selected_lore, brief, save.get("memoryStruct") or {}, str(exc))
                    followups = []
                    simulate = True
                    gen_meta = {"simulated": True, "toolCalls": 0, "gatewayError": str(exc)[:300],
                                "messages": [{"role": m.get("role"), "content": str(m.get("content") or "")[:4000]} for m in asm["messages"]]}
                else:
                    model_calls += 1
                    raw_text = resp.get("content") or ""
                    raw_changes = []
                    followups = []
                    for call in resp.get("toolCalls") or []:
                        fn = call.get("function") or {}
                        try:
                            args = json.loads(fn.get("arguments") or "{}")
                        except ValueError:
                            continue
                        if not isinstance(args, dict):
                            continue
                        if fn.get("name") == "propose_state_change":
                            raw_changes.append(args)
                        elif fn.get("name") == "schedule_followup":
                            followups.append(args)
                    if not raw_changes:
                        raw_changes = parse_changes_from_text(raw_text)
                    if not followups:
                        text_wo = strip_json_block(raw_text)
                        followups = parse_followup_from_text(raw_text)
                    text = strip_json_block(raw_text).strip()
                    if not text:
                        text = "（模型本轮未输出正文，仅提交了状态变更或空回复；可在「调度单」日志查看工具调用）"
                    gen_meta = {"simulated": False, "toolCalls": len(resp.get("toolCalls") or []),
                                "toolNames": [((c.get("function") or {}).get("name")) for c in (resp.get("toolCalls") or [])],
                                "finishReason": resp.get("finishReason"),
                                "usage": resp.get("usage"), "model": gw_for_step.model, "route": chosen_route,
                                "systemPrompt": asm["messages"][-1]["content"] if asm and asm.get("messages") else "",
                                "messages": [{"role": m.get("role"), "content": str(m.get("content") or "")[:4000]} for m in asm["messages"]] if asm else []}
                    sched.append({"agent": "生成", "mode": "Gateway · " + str(gw_for_step.model),
                                  "note": "正文由生成 Agent 产出；本轮 tool calls=%d；总模型调用累计 %d 次" % (gen_meta.get("toolCalls", 0), model_calls)})

            # ④ style check (rules always; model only when enabled and reply long; optional diff-capped polish)
            style_rules = story.get("styleRules") or {}
            style_issues = []
            for w in style_rules.get("bannedWords") or []:
                if w and w in text:
                    style_issues.append("出现禁用词：「%s」" % w)
            style_model_note = "规则检查"
            if (style_rules.get("modelCheck") and not simulate and len(text) > int(style_rules.get("modelCheckMinChars") or 600)):
                try:
                    sresp = gw_for_step.chat(
                        "你是文风检查 Agent。只检查口癖、人称、禁词，不重写剧情。只输出问题列表，每行一条；没有问题输出 OK。",
                        "禁用词：%s\n称呼约定：%s\n待检查文本：\n%s" % ("、".join(style_rules.get("bannedWords") or []),
                                                                  style_rules.get("voiceRules") or "保持人称一致", text),
                        temperature=0.1, max_tokens=200)
                    model_calls += 1
                    style_model_note = "规则 + 模型检查"
                    for line in (sresp.get("content") or "").splitlines():
                        line = line.strip()
                        if line and line.upper() != "OK":
                            style_issues.append(line[:120])
                    if style_rules.get("polishRewrite") and style_issues:
                        presp = gw_for_step.chat(
                            "你是文风 Agent。只做最小修补：口癖、人称、禁用词。不改剧情、不加设定。输出修改后的完整正文。",
                            "问题：%s\n原文：\n%s" % ("；".join(style_issues[:5]), text), temperature=0.2, max_tokens=1600)
                        model_calls += 1
                        polished = (presp.get("content") or "").strip()
                        diff_ratio = text_similarity(text, polished)
                        if polished and diff_ratio >= float(style_rules.get("maxDiff") or 0.72):
                            text = polished
                            style_model_note += " + 轻改写（diff 比例 %.2f ≥ 阈值，已采用）" % diff_ratio
                        else:
                            style_model_note += " + 轻改写被拒（diff 比例 %.2f < 阈值，保留原文防改平）" % diff_ratio
                except GatewayError:
                    style_model_note = "规则检查（模型检查不可用，已跳过）"
            sched.append({"agent": "文风", "mode": style_model_note, "note": "、".join(style_issues) or "未发现问题"})

            # ⑤ validation (deterministic + <=1 rewrite if leaked locked names)
            rewrite_attempts = 0
            leaks_after_rewrite = False
            for attempt in range(2):
                unlocked_now = state.get("unlocked") or {}
                chapter_props = []
                for prop in chapter_unlocks(story, state.get("chapter")):
                    bucket = prop["path"].split(".", 1)[1]
                    if prop["value"] not in (unlocked_now.get(bucket) or []):
                        chapter_props.append(prop)
                proposed = chapter_props + list(raw_changes)
                accepted, rejected = validate_changes(story, state, proposed)
                leaks = locked_names_mentioned(story, state, text)
                if not leaks or simulate or attempt == 1:
                    leaks_after_rewrite = bool(leaks) and attempt == 1
                    break
                # 打回生成 Agent 带原因重写，最多 1 次
                rewrite_attempts += 1
                try:
                    rresp = gw_for_step.chat(
                        "你是故事生成 Agent。上一版正文提到了未解锁人物，请重写正文：不得出现这些名字或其暗示，不得剧透。仍然只写正文，状态变更只走 propose_state_change 工具。",
                        "禁止提及：%s\n需重写的正文：\n%s\n\n补充规则：\n%s" % ("、".join(leaks), text, (asm or {}).get("messages", [{}])[0].get("content", "")[:1200]),
                        temperature=float(cfg.get("sampling", {}).get("temperature", 0.8)), max_tokens=int(cfg.get("sampling", {}).get("max_tokens", 1400)),
                        tools=[STATE_CHANGE_TOOL, SCHEDULE_FOLLOWUP_TOOL])
                    model_calls += 1
                    cand = strip_json_block(rresp.get("content") or "").strip()
                    new_changes = []
                    for call in rresp.get("toolCalls") or []:
                        fn = call.get("function") or {}
                        if fn.get("name") == "propose_state_change":
                            try:
                                args = json.loads(fn.get("arguments") or "{}")
                                if isinstance(args, dict):
                                    new_changes.append(args)
                            except ValueError:
                                pass
                    if cand:
                        text = cand
                        raw_changes = new_changes or parse_changes_from_text(cand)
                except GatewayError:
                    break
            apply_changes(state, accepted)
            validation = {"accepted": accepted, "rejected": rejected, "leaks": leaks, "rewriteAttempts": rewrite_attempts,
                          "note": "规则校验；变量只经工具调用变更并校验后落库"}
            if leaks:
                if rewrite_attempts:
                    outcome = "后消除）" if not leaks_after_rewrite else "后仍存在，已放行并告警）"
                    validation["note"] += "；曾检测到未解锁名字提及并打回重写 %d 次（%s" % (rewrite_attempts, outcome)
                else:
                    validation["note"] += "；检测到未解锁名字提及：" + "、".join(leaks) + "（已记录，不阻断正文）"
            sched.append({"agent": "校验", "mode": "规则", "note": "接受 %d 条变更，拒绝 %d 条%s%s" % (
                len(accepted), len(rejected), "，泄露告警 %d" % len(leaks) if leaks else "",
                "，打回重写 %d 次" % rewrite_attempts if rewrite_attempts else "")})

            # ⑤b AI 自主调度（§15 附录）：模型 schedule_followup / <预约> 标签 → 规则校验 → 写入 proactiveJobs
            followup_log = []
            if followups and not simulate:
                try:
                    from datetime import datetime as _dt, timedelta as _td
                    unlocked_for_follow = set(((state.get("unlocked") or {}).get("characters") or []) + [str((state.get("persona") or {}).get("id") or "player")])
                    max_min = min(30.0, float((cfg.get("proactive") or {}).get("aiMaxMinutes") or 30))
                    default_phone = list((story.get("phone") or {}).get("chats", {}).keys())
                    existing = save.setdefault("proactiveJobs", [])
                    for fu in followups[-2:]:
                        cid = str(fu.get("characterId") or "").strip()
                        fu_ok, fu_reason = True, ""
                        if cid not in unlocked_for_follow:
                            fu_ok, fu_reason = False, "人物未解锁（零剧透）"
                        else:
                            try:
                                mins = max(1.0, min(max_min, float(fu.get("afterMinutes") or 10)))
                            except (TypeError, ValueError):
                                mins = 10.0
                            dkey = "%s:%s:%s" % (turn_index, cid, fu.get("brief", "")[:30])
                            if any(j.get("dedupeKey") == dkey for j in existing):
                                fu_ok, fu_reason = False, "去重"
                            elif not (fu.get("brief") or "").strip():
                                fu_ok, fu_reason = False, "缺少 brief"
                        if fu_ok:
                            fire = _dt.now() + _td(minutes=mins)
                            job = {"id": new_id("job"), "saveId": save_id, "characterId": cid, "channel": "phone",
                                   "brief": str(fu.get("brief") or "")[:400], "dedupeKey": "ai:%s:%s:%s" % (turn_index, cid, str(fu.get("brief") or "")[:30]),
                                   "fireAt": fire.timestamp(), "fireAtIso": fire.isoformat(timespec="seconds"),
                                   "status": "pending", "createdAt": now_iso(), "source": "ai"}
                            existing.append(job)
                            followup_log.append({"ok": True, "jobId": job["id"], "characterId": cid, "afterMinutes": mins, "brief": job["brief"][:80]})
                            sched.append({"agent": "主动调度", "mode": "AI 结构化工具调度", "note": "%s 预约 %s 分钟后：%s" % (cid, int(mins), job["brief"][:40])})
                        else:
                            followup_log.append({"ok": False, "characterId": cid, "reason": fu_reason})
                            sched.append({"agent": "主动调度", "mode": "拒绝", "note": "%s：%s" % (cid or "?", fu_reason)})
                except Exception as exc:  # noqa: BLE001
                    sched.append({"agent": "主动调度", "mode": "失败（不影响正文）", "note": str(exc)[:120]})

            # ⑥ asset triggers (rule engine)
            fired = save.get("firedAssets") or {}
            existing_assets = {m.get("assetId") for m in save.get("messages") or [] if m.get("kind") == "asset"}
            asset_hits, trigger_log = eval_asset_triggers(story, state, fired, text, user_text, turn_index, existing_assets)
            for h in asset_hits:
                fired[h["assetId"]] = turn_index
            sched.append({"agent": "资产触发", "mode": "规则引擎", "note": "命中 %d 个图包资产" % len(asset_hits)})

            # ⑦ persist
            tool_budget = compute_tool_budget(asm["audit"] if asm else {"totalBudget": int(cfg.get("contextTokens") or 8000)}, asset_hits, selected_lore if isinstance(selected_lore, list) else [])
            save["state"] = state
            save["firedAssets"] = fired
            save["cursors"]["openings"].setdefault(str(state.get("chapter")), turn_id)
            turn = {
                "id": turn_id, "index": turn_index, "at": now_iso(), "userText": user_text, "text": text,
                "brief": brief, "styleIssues": style_issues, "validation": validation,
                "retrieval": {"queries": retrieval_queries, "selected": [e.get("id") for e in selected_lore] if isinstance(selected_lore, list) else [],
                              "log": retrieval_log},
                "assets": asset_hits, "triggerLog": trigger_log, "schedule": sched, "followups": followup_log,
                "generation": gen_meta, "assemble": asm["audit"] if asm else None, "toolBudget": tool_budget,
                "before": before,
            }
            save["turns"].append(turn)
            save["messages"].append({"role": "user", "kind": "text", "text": user_text, "turnId": turn_id, "at": turn["at"]})
            save["messages"].append({"role": "assistant", "kind": "text", "text": text, "turnId": turn_id, "at": turn["at"]})
            for h in asset_hits:
                save["messages"].append({"role": "assistant", "kind": "asset", "assetId": h["assetId"],
                                         "title": h["title"], "url": h["url"], "type": h["type"],
                                         "placement": h["placement"], "caption": h["caption"], "turnId": turn_id})
            for ch in accepted:
                save["changeLog"].append(dict(ch, turnId=turn_id, at=turn["at"]))
            save["retrievalLog"].append({"turnId": turn_id, "log": retrieval_log})
            save["triggerLog"].append({"turnId": turn_id, "log": trigger_log})
            save["schedulerLog"].append({"turnId": turn_id, "schedule": sched})
            save["budget"]["gatewayCalls"] = int(save["budget"].get("gatewayCalls", 0)) + model_calls
            save["budget"]["lastTurnCalls"] = model_calls
            save["updatedAt"] = now_iso()
            self._save_save(story_id)

            # async memory (non-blocking) — structured L2 every K turns
            mem_cfg = cfg.get("memory") or {}
            every = int(mem_cfg.get("every") or 4)
            if pipeline_cfg.get("memoryAsync", True) and turn_index % every == 0:
                task_id = new_id("task")
                self.tasks[task_id] = {"id": task_id, "kind": "memory", "storyId": story_id, "saveId": save_id,
                                       "status": "running", "createdAt": now_iso(), "result": None, "error": None}
                self._save_tasks()
                gw_data = {"baseUrl": gateway.base_url, "apiKey": gateway.api_key, "model": gateway.model} if not simulate else None
                threading.Thread(target=self._memory_task, args=(story_id, save_id, turn_id, gw_data, task_id, copy.deepcopy(save)), daemon=True).start()

            return {"turn": self._public_turn(turn), "scheduler": sched, "validation": validation,
                    "retrieval": turn["retrieval"], "triggers": trigger_log, "assets": asset_hits,
                    "simulated": simulate, "schedulerLogCount": len(save["schedulerLog"]),
                    "assemble": turn["assemble"], "toolBudget": tool_budget}

    # ---------------- multi-model routing (story.agentModels: {writer: "model-b"}) ----------------
    def _route_gateway(self, story: Dict[str, Any], payload: Dict[str, Any], step: str) -> Gateway:
        gw = self.gateway_for(payload)
        am = story.get("agentModels") or {}
        model = (am.get(step) or "").strip()
        if model and model != gw.model:
            return Gateway(gw.base_url, gw.api_key, model)
        return gw

    def _public_turn(self, turn: Dict[str, Any]) -> Dict[str, Any]:
        return {k: v for k, v in turn.items() if k != "before"}

    def _memory_task(self, story_id: str, save_id: str, turn_id: str, gw_data: Optional[Dict[str, str]], task_id: str,
                     snapshot: Optional[Dict[str, Any]] = None) -> None:
        # Use the snapshot captured at spawn time: worker threads must not touch
        # the shared Engine state (generators / dict mutation under lock).
        try:
            with self.lock:
                story = copy.deepcopy(self.stories.get(story_id))
                save = snapshot if snapshot is not None else copy.deepcopy((self.saves.get(story_id) or {}).get(save_id))
            if not story or not save:
                raise EngineError("存档已不存在")
            turn = next((t for t in save.get("turns") or [] if t.get("id") == turn_id), None)
            if not turn:
                raise EngineError("回合不存在")
            prev = save.get("memory") or ""
            recent = (save.get("turns") or [])[-4:]
            digest = NL.join(("玩家：%s / 旁白：%s" % (t.get("userText"), (t.get("text") or "")[:160])) for t in recent)
            if gw_data:
                try:
                    gw = Gateway(gw_data["baseUrl"], gw_data["apiKey"], gw_data["model"])
                    resp = gw.chat("你是记忆 Agent。把长期记忆压缩成 6 行以内的要点：发生过的事件、关系变化、伏笔与承诺。只输出要点。",
                                   "已有记忆：\n%s\n\n最近回合：\n%s" % (prev, digest), temperature=0.2, max_tokens=300)
                    summary = (resp.get("content") or "").strip()
                except GatewayError as exc:
                    summary = (prev + NL if prev else "") + "· 第%d轮：%s（摘要模型不可用，已用原文要点兜底：%s）" % (
                        turn.get("index", 0), str(turn.get("userText") or "")[:40], str(exc)[:60])
            else:
                summary = (prev + NL if prev else "") + "· 第%d轮：%s" % (turn.get("index", 0), str(turn.get("userText") or "")[:50])
            with self.lock:
                save_live = (self.saves.get(story_id) or {}).get(save_id)
                if save_live and any(t.get("id") == turn_id for t in save_live.get("turns") or []):
                    state_live = save_live.get("state") or {}
                    # structured L2 (event / relationship / foreshadow / promise fields) is rendered from memoryStruct
                    save_live["memoryStruct"] = merge_memory(save_live.get("memoryStruct") or {}, turn, summary, state_live)
                    save_live["memory"] = summary
                    self._save_save(story_id)
            self.tasks[task_id].update({"status": "done", "result": summary, "finishedAt": now_iso()})
        except Exception as exc:  # noqa: BLE001
            self.tasks[task_id].update({"status": "failed", "error": str(exc), "finishedAt": now_iso()})
        self._save_tasks()

    # ---------------- rollback / regenerate ----------------
    def _rollback_pending(self, story: Dict[str, Any], save: Dict[str, Any]) -> None:
        pending = save.get("pending")
        save["pending"] = None
        if not pending:
            return
        # A pending turn never modified state/messages, so nothing else to undo.

    def rollback(self, story_id: str, save_id: str, turn_id: str) -> Dict[str, Any]:
        with self.lock:
            story = self.get_story(story_id)
            save = self.get_save(story_id, save_id)
            idx = next((i for i, t in enumerate(save.get("turns") or []) if t.get("id") == turn_id), -1)
            if idx < 0:
                raise EngineError("找不到该回合")
            before = save["turns"][idx].get("before") or {}
            save["state"] = copy.deepcopy(before.get("state") or save["state"])
            save["memory"] = before.get("memory", save.get("memory", ""))
            if before.get("memoryStruct") is not None:
                save["memoryStruct"] = copy.deepcopy(before.get("memoryStruct"))
            else:
                save["memoryStruct"] = {"globalSummary": "", "chapterSummaries": [], "openPromises": [], "keyChoices": []}
            save["firedAssets"] = copy.deepcopy(before.get("firedAssets") or {})
            removed_ids = {t.get("id") for t in save["turns"][idx:]}
            save["turns"] = save["turns"][:idx]
            save["messages"] = [m for m in save.get("messages") or [] if m.get("turnId") not in removed_ids]
            save["changeLog"] = [c for c in save.get("changeLog") or [] if c.get("turnId") not in removed_ids]
            save["retrievalLog"] = [r for r in save.get("retrievalLog") or [] if r.get("turnId") not in removed_ids]
            save["triggerLog"] = [t for t in save.get("triggerLog") or [] if t.get("turnId") not in removed_ids]
            save["schedulerLog"] = [s for s in save.get("schedulerLog") or [] if s.get("turnId") not in removed_ids]
            save["changeLog"].append({"path": "(rollback)", "op": "restore", "value": turn_id, "reason": "回滚到该回合之前",
                                      "turnId": turn_id, "at": now_iso()})
            save["updatedAt"] = now_iso()
            self._save_save(story_id)
            return save

    def regenerate(self, story_id: str, save_id: str, turn_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            save = self.get_save(story_id, save_id)
            turn = next((t for t in save.get("turns") or [] if t.get("id") == turn_id), None)
            if not turn:
                raise EngineError("找不到该回合")
            user_text = turn.get("userText") or ""
            self.rollback(story_id, save_id, turn_id)
        return self.run_turn(story_id, save_id, dict(payload or {}, message=user_text))

    def manual_edit(self, story_id: str, save_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Creator/cheat mode: manually correct a var or flag in the archive."""
        with self.lock:
            story = self.get_story(story_id)
            save = self.get_save(story_id, save_id)
            path = str(payload.get("path") or "")
            value = payload.get("value")
            state = save["state"]
            if not path.startswith("vars."):
                raise EngineError("只能手动修正变量（vars.<key>）")
            key = path.split(".", 1)[1]
            if key not in var_defs_map(story):
                raise EngineError("未定义的变量: " + key)
            nxt = apply_clamp(story, key, as_number(value, 0) if var_defs_map(story)[key].get("type", "number") == "number" else value)
            state.setdefault("vars", {})[key] = nxt
            save["changeLog"].append({"path": path, "op": "set", "value": nxt, "reason": "创作者手动修正",
                                      "turnId": None, "at": now_iso()})
            save["updatedAt"] = now_iso()
            self._save_save(story_id)
            return save

    # ---------------- player view (unlocked knowledge only) ----------------
    def build_view(self, story_id: str, save_id: str) -> Dict[str, Any]:
        with self.lock:
            story = self.get_story(story_id)
            save = self.get_save(story_id, save_id)
            state = save["state"]
            unlocked_chars = (state.get("unlocked") or {}).get("characters") or []
            chars = []
            for c in story.get("characters") or []:
                if c.get("id") in unlocked_chars:
                    chars.append({"id": c["id"], "name": c.get("name"), "role": c.get("role"),
                                  "avatar": c.get("avatar"), "bio": c.get("bio"),
                                  "personality": c.get("personality"), "speech": c.get("speech")})
            vars_view = []
            for d in story.get("varDefs") or []:
                if d.get("hidden"):
                    continue
                val = (state.get("vars") or {}).get(d.get("key"), d.get("initial"))
                fmt = ((d.get("display") or {}).get("format") or "{label} {value}").replace("{value}", str(val)).replace("{label}", str(d.get("label") or d.get("key")))
                vars_view.append({"key": d.get("key"), "label": d.get("label"), "value": val, "text": fmt,
                                  "inStatusBar": bool((d.get("display") or {}).get("inStatusBar", True))})
            phone_cfg = story.get("phone") or {}
            def gate_ok(item: Dict[str, Any], extra: Any = None) -> bool:
                if not asset_gate_ok(item, state):
                    return False
                g = item.get("gate")
                return eval_gate(g, state)
            album = []
            for pack in story.get("assetPacks") or []:
                for a in pack.get("assets") or []:
                    if a.get("album") and gate_ok(a):
                        album.append({"assetId": a.get("id"), "url": a.get("url"), "title": a.get("title"), "caption": a.get("caption") or a.get("description"),
                                      "fired": a.get("id") in (save.get("firedAssets") or {})})
            moments = [m for m in phone_cfg.get("moments") or [] if gate_ok(m)]
            forum = [p for p in phone_cfg.get("forum") or [] if gate_ok(p)]
            chats = {}
            for cid, msgs in (phone_cfg.get("chats") or {}).items():
                if cid in unlocked_chars:
                    chats[cid] = msgs
            for cid, msgs in (save.get("proactiveTexts") or {}).items():
                if cid in unlocked_chars:
                    chats.setdefault(cid, [])
                    chats[cid] = list(chats[cid]) + [m for m in msgs if isinstance(m, dict)]
            contacted = []
            for c in chars:
                if c["id"] in (phone_cfg.get("contacts") or []) or c["id"] in chats:
                    contacted.append({"id": c["id"], "name": c["name"], "avatar": c.get("avatar"), "role": c.get("role")})
            openings = []
            for comp in story.get("components") or []:
                if comp.get("kind") == "opening":
                    gate = comp.get("gate")
                    openings.append({"id": comp.get("id"), "componentId": comp.get("componentId"),
                                     "title": (comp.get("props") or {}).get("title") or comp.get("name"),
                                     "props": comp.get("props") or {}, "gate": gate,
                                     "unlocked": eval_gate(gate, state)})
            comps = []
            for comp in story.get("components") or []:
                if comp.get("kind") in ("phone_app", "status_bar", "page", "inline"):
                    comps.append({"id": comp.get("id"), "componentId": comp.get("componentId"), "name": comp.get("name"),
                                  "kind": comp.get("kind"), "props": comp.get("props") or {},
                                  "sandboxCode": comp.get("sandboxCode"), "unlocked": eval_gate(comp.get("gate"), state)})
            return {
                "saveId": save_id, "storyTitle": story.get("title"), "chapter": state.get("chapter"),
                "chapterName": chapter_name(story, state.get("chapter")), "scene": state.get("scene"),
                "vars": vars_view, "characters": chars, "album": album, "moments": moments, "forum": forum,
                "chats": chats, "contacts": contacted, "openings": openings, "components": comps,
                "wxGames": save.get("wxGameHistory") or [], "gameLog": save.get("gameLog") or [],
                "proactive": save.get("proactiveLog") or [], "proactiveJobs": [j for j in (save.get("proactiveJobs") or []) if j.get("status") == "pending"],
                "unreadProactive": int(save.get("unreadProactive") or 0),
                "proactiveChats": save.get("proactiveTexts") or {},
                "messages": save.get("messages") or [], "memory": save.get("memory") or "",
                "memoryStruct": save.get("memoryStruct") or {},
                "flags": [k for k, v in (state.get("flags") or {}).items() if v],
                "turns": [{k: t.get(k) for k in ("id", "index", "at", "userText", "text", "brief", "assets", "styleIssues", "validation")} for t in (save.get("turns") or [])][-6:],
                "chapterAxis": [{"n": c.get("n"), "name": c.get("name"), "unlocked": as_number(c.get("n"), 0) <= as_number(state.get("chapter"), 0),
                                 "unlockCharacters": [cid for cid in (c.get("unlockCharacters") or []) if cid in ((state.get("unlocked") or {}).get("characters") or [])]} for c in story.get("chapters") or []],
            }

    # ---------------- WeChat mini-games (微信小游戏：角色陪玩 + 结算气泡) ----------------
    def _llm_edit(self, story: Dict[str, Any], save: Dict[str, Any], payload: Dict[str, Any], system: str, user: str,
                  temperature: float = 0.9, max_tokens: int = 300) -> Optional[str]:
        """小模型/主网关短调用（游戏陪玩台词、回合回应）。未配置或失败返回 None → 调用方用本地模板。"""
        gw = self.gateway_for(payload)
        if not gw.configured():
            return None
        try:
            # reasoning models spend hidden tokens; keep a floor so the one-line reply isn't starved
            resp = gw.chat(system, user, temperature=temperature, max_tokens=max(int(max_tokens), 400))
            line = (resp.get("content") or "").strip()
            if not line:
                resp = gw.chat(system + "\n只输出那一句台词，不要思考。", "直接给台词：" + user[:220], temperature=temperature, max_tokens=400)
                line = (resp.get("content") or "").strip()
            return line or None
        except GatewayError:
            return None

    def wx_game_play(self, story_id: str, save_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """一轮小游戏玩法：带角色人设/口癖（渐进阶段）与最近对局摘要的短回应；延迟生成。"""
        story = self.get_story(story_id); save = self.get_save(story_id, save_id)
        p = payload or {}
        game = str(p.get("game") or "rps")
        char_id = str(p.get("charId") or "").strip()
        char = next((c for c in story.get("characters") or [] if c.get("id") == char_id), None)
        if not char or char_id not in ((save.get("state", {}).get("unlocked") or {}).get("characters") or []):
            raise EngineError("未解锁角色不能陪玩（零剧透）")
        stage = char_stage(story, save.get("state") or {}, char)
        persona = "你是「%s」（%s）。性格：%s；说话：%s。%s%s" % (
            char.get("name"), char.get("role") or "", char.get("personality") or "", char.get("speech") or "",
            ("当前阶段：" + str(stage.get("note"))) if stage.get("note") else "",
            (" 口吻示例：" + " / ".join("「%s」" % x for x in (stage.get("fewShot") or [])[:2])) if stage.get("fewShot") else "")
        recent = ""
        lg = save.get("gameLog") or []
        last_of_char = [g for g in lg if g.get("charId") == char_id][-2:]
        if last_of_char:
            recent = "最近对局：" + "；".join("%s（%s→%s：%s）" % (g.get("game"), g.get("playerMove"), g.get("charMove"), g.get("result")) for g in last_of_char) + "。别重复上一句。"
        scene = "当前剧情：第 %s 章 %s。%s" % (save.get("state", {}).get("chapter"), chapter_name(story, save.get("state", {}).get("chapter")), recent)
        system = "你在微信里陪用户玩小游戏。只输出一句角色台词，30 字内，口语，带人设口癖；不要旁白，不要解释，不要露 AI 身份。\n" + persona
        if game == "rps":
            user = scene + "\n你刚出了「%s」，对方出了「%s」，结果：%s。说一句反应。" % (p.get("charMove"), p.get("playerMove"), p.get("result") or "")
        elif game == "card":
            user = scene + "\n你抽到了一张「%s」（品质：%s）。说一句吐槽。" % (p.get("cardName") or "SSR", p.get("rarity") or "N")
        elif game == "quiz":
            user = scene + "\n对方答%s了你的题「%s」（正确答案：%s）。说一句反应。" % ("对" if p.get("correct") else "错", p.get("question") or "", p.get("answer") or "")
        elif game == "redpacket":
            user = scene + "\n你发了个红包（%s），说一句。" % (p.get("amount") or "0.88")
        elif game == "listen":
            user = scene + "\n你们在猜歌名：「%s」，对方猜「%s」，%s。说一句反应。" % (p.get("title") or "", p.get("guess") or "", "对了" if p.get("correct") else "不对")
        else:
            user = scene + "\n对方发来「%s」。说一句。" % (p.get("event") or "")
        line = self._llm_edit(story, save, p, system, user, temperature=0.95, max_tokens=120)
        return {"ok": True, "line": line, "simulated": line is None, "charId": char_id}

    def wx_game_settle(self, story_id: str, save_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """结算：生成一条系统气泡放进对话历史（低权重）；只记最近一局摘要进 gameLog，不进人物状态本。"""
        from datetime import datetime
        p = payload or {}; game = str(p.get("game") or "rps")
        char_id = str(p.get("charId") or "").strip()
        result = str(p.get("result") or "done")[:30]
        summary = str(p.get("summary") or "")[:160]
        line = str(p.get("line") or "").strip()[:120]
        with self.lock:
            story = self.get_story(story_id); save = self.get_save(story_id, save_id)
            char = next((c for c in story.get("characters") or [] if c.get("id") == char_id), None)
            if not char:
                raise EngineError("角色不存在")
            if char_id not in ((save.get("state", {}).get("unlocked") or {}).get("characters") or []):
                raise EngineError("未解锁角色不能结算（零剧透）")
            label = {"rps": "猜拳", "card": "抽卡", "quiz": "答题", "redpacket": "红包", "listen": "一起听歌", "location": "位置共享"}.get(game, game)
            msg = {"id": new_id("wxg"), "kind": "wxgame", "game": game, "from": char_id, "charName": char.get("name"),
                   "result": result, "line": line, "summary": summary, "at": now_iso(),
                   "text": "[微信%s] %s → %s%s" % (label, p.get("playerMove") or "", p.get("charMove") or result, ("：" + line) if line else "")}
            save.setdefault("messages", []).append(msg)
            save.setdefault("wxGameHistory", []).append(msg)
            entry = {"at": msg["at"], "game": game, "charId": char_id, "playerMove": p.get("playerMove"), "charMove": p.get("charMove"), "result": result, "summary": summary[:120]}
            lg = save.setdefault("gameLog", []); lg.append(entry); del lg[:-10]
            save["updatedAt"] = now_iso(); self._save_save(story_id)
        return {"ok": True, "message": msg}

    # ---------------- tasks ----------------
    def start_component_task(self, story_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        task_id = new_id("task")
        self.tasks[task_id] = {"id": task_id, "kind": "component", "storyId": story_id, "status": "running",
                               "createdAt": now_iso(), "result": None, "error": None}
        self._save_tasks()
        gw = self.gateway_for(payload)
        scenario = str((payload or {}).get("scenario") or "status_bar")
        prompt = str((payload or {}).get("prompt") or "做一个能和故事联动的状态小组件")
        threading.Thread(target=self._component_task, args=(task_id, gw, scenario, prompt), daemon=True).start()
        return self.tasks[task_id]

    def _component_task(self, task_id: str, gw: Gateway, scenario: str, prompt: str) -> None:
        try:
            if not gw.configured():
                result = generate_component_dry_run(scenario, prompt)
                self.tasks[task_id].update({"status": "done", "result": result, "simulated": True, "finishedAt": now_iso()})
            else:
                sys_p = (
                    "你是 HTML 组件工程师。直接产出可运行代码。\n"
                    "格式：只输出一个 HTML 片段（<style>…</style> + 根元素 + <script>…</script>），第一行就是 <style>，禁止解释和 markdown。\n"
                    "约束：\n"
                    "- 根元素 width:100%;container-type:inline-size；--u:calc(100cqw/1008)；所有尺寸 calc(N*var(--u))（1008 宽设计稿）。\n"
                    "- <script> 必须有：window.acquireTwApi(function(api){ function render(){ var s=api.getState(); /* 更新 DOM */ } render(); api.on('turn', render); })。\n"
                    "- api.getState() 返回 {chapter, chapterName, scene, vars:[{key,label,value,text}], characters:[{name,role}], album:[{title,url,caption}], moments:[{author,text,time}], forum:[{title,body,author}], chats:{id:[{from,text}]}, contacts:[{id,name,role}], flags:[string]}。\n"
                    "- 图片只用 /phone/ 下给定文件；图标出错用 emoji 兜底。\n"
                    "- 不访问 parent/top/localStorage/fetch；不用 alert。\n"
                    "- 代码 250 行以内。不要在大脑里设计完整架构，想好结构就立刻写代码。")
                def _ask(prompt_text, label):
                    try:
                        r = gw.chat(sys_p, prompt_text, temperature=0.2, max_tokens=8192, thinking="disabled")
                        c = extract_html_code(r.get("content") or "")
                        if c.strip():
                            return c
                    except GatewayError:
                        pass
                    r = gw.chat(sys_p, prompt_text, temperature=0.2, max_tokens=8192, thinking="enabled")
                    return extract_html_code(r.get("content") or "")
                code = _ask("场景类型：%s\n需求（完整保留）：%s\n\n请立刻输出 HTML 代码。" % (scenario, prompt), "full")
                if not code.strip():
                    code = _ask("场景类型：%s\n做一个精简版 ≤200 行，只要：格子背景 /phone/background-plaid.png、顶栏时间与小狗踢球图、4 列 7 个图标（/phone/icons/ 下 wechat forum photos camera phone music dispatch.png，标签 微信 论坛 相片 照相机 电话 音乐 派单）、右下 AI 图 /phone/ai-float-pixel-girl-soft.png、点击随机弹 /phone/christmas/tree.png 等角标、点图标显示一个用 api.getState() 填数据的面板。直接输出代码。" % scenario, "slim")
                if code.strip() and "<script" not in code.lower():
                    try:
                        fix = gw.chat(sys_p, "这段组件缺少读取状态的 <script>。补上 <script>window.acquireTwApi(function(api){...}) 用 api.getState() 更新文字，输出完整 HTML：\n" + code[:5000], temperature=0.2, max_tokens=8192, thinking="enabled")
                        fixed = extract_html_code(fix.get("content") or "")
                        if fixed and "<script" in fixed.lower():
                            code = fixed
                    except GatewayError:
                        pass
                if not code.strip():
                    result = generate_component_dry_run(scenario, prompt)
                    result["note"] = "模型返回空内容，已回退到预制模板"
                    self.tasks[task_id].update({"status": "done", "result": result, "simulated": True, "finishedAt": now_iso()})
                else:
                    self.tasks[task_id].update({"status": "done", "result": {"scenario": scenario, "html": code}, "simulated": False, "finishedAt": now_iso()})
        except Exception as exc:  # noqa: BLE001
            self.tasks[task_id].update({"status": "failed", "error": str(exc), "finishedAt": now_iso()})
        self._save_tasks()


    # ---------------- proactive jobs（§15 主动消息：后端调度 + 落库） ----------------
    def schedule_proactive(self, story_id: str, save_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        """预约一条主动消息：at=ISO 时间 或 afterMinutes=×分钟后；dedupeKey 幂等。"""
        from datetime import datetime, timedelta
        with self.lock:
            story = self.get_story(story_id)
            save = self.get_save(story_id, save_id)
            cfg = story.get("proactive") or {}
            body = payload or {}
            key = str(body.get("dedupeKey") or "").strip()
            jobs = save.setdefault("proactiveJobs", [])
            if key and any(j.get("dedupeKey") == key and j.get("status") in ("pending", "fired") for j in jobs):
                return {"ok": True, "deduped": True, "job": next(j for j in jobs if j.get("dedupeKey") == key)}
            at = body.get("at")
            if at:
                try:
                    fire = datetime.fromisoformat(str(at).replace("Z", "+00:00")).astimezone()
                    fire_at = fire.astimezone().timestamp()
                except ValueError:
                    raise EngineError("at 需要 ISO 时间，如 2026-12-25T23:00:00+08:00")
            else:
                mins = as_number(body.get("afterMinutes"), 60)
                fire_at = (datetime.now() + timedelta(minutes=max(0.05, mins))).timestamp()
            char = str(body.get("characterId") or body.get("character") or "")
            if char and char not in ((save.get("state") or {}).get("unlocked") or {}).get("characters", []) + [save.get("state", {}).get("persona", {}).get("id")]:
                raise EngineError("未解锁人物不能主动发消息（零剧透）")
            job = {"id": new_id("job"), "saveId": save_id, "characterId": char, "channel": str(body.get("channel") or cfg.get("channel") or "phone"),
                   "brief": str(body.get("brief") or "")[:400], "dedupeKey": key, "fireAt": fire_at, "fireAtIso": datetime.fromtimestamp(fire_at).isoformat(timespec="seconds"),
                   "status": "pending", "createdAt": now_iso()}
            jobs.append(job)
            save["updatedAt"] = now_iso()
            self._save_save(story_id)
            return {"ok": True, "job": job}

    def cancel_proactive(self, story_id: str, save_id: str, job_id: str = "") -> Dict[str, Any]:
        with self.lock:
            save = self.get_save(story_id, save_id)
            n = 0
            for j in save.get("proactiveJobs") or []:
                if j.get("status") == "pending" and (not job_id or j.get("id") == job_id):
                    j["status"] = "cancelled"; n += 1
            save["updatedAt"] = now_iso(); self._save_save(story_id)
            return {"ok": True, "cancelled": n}

    def fire_proactive(self, story_id: str, save_id: str, job_id: Optional[str] = None, payload: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        """到点（或手动模拟触发）：生成主动消息并落库到档案。幂等且过门控/限频/免打扰规则。"""
        from datetime import datetime
        payload = payload or {}
        with self.lock:
            story = self.get_story(story_id); save = self.get_save(story_id, save_id)
            cfg = story.get("proactive") or {}
            jobs = save.setdefault("proactiveJobs", [])
            job = next((j for j in jobs if j.get("id") == job_id), None) if job_id else None
            if job is None:
                pending = [j for j in jobs if j.get("status") == "pending"]
                job = pending[0] if pending else None
            if job is not None and job.get("status") == "fired":
                return {"ok": True, "skipped": "已发送过（幂等）", "job": job}
            if not cfg.get("enabled", True):
                return {"ok": True, "skipped": "主动消息未开启"}
            state = save["state"]; unlocked = ((state.get("unlocked") or {}).get("characters") or [])
            char_id = (job or {}).get("characterId") or (payload.get("characterId")) or (unlocked[0] if unlocked else "")
            char = next((c for c in story.get("characters") or [] if c.get("id") == char_id), None)
            if not char:
                return {"ok": True, "skipped": "角色不存在或未解锁（零剧透）"}
            # 规则：每日上限 + 连续未读暂停 + 免打扰时段
            log = save.setdefault("proactiveLog", [])
            now = time.time()
            today = datetime.fromtimestamp(now).strftime("%Y-%m-%d")
            per_day = int(cfg.get("dailyMax") or 3)
            sent_today = sum(1 for x in log if str(x.get("at", ""))[:10] == today)
            if sent_today >= per_day and not payload.get("force"):
                return {"ok": True, "skipped": "今日主动消息已达上限 %d 条" % per_day, "job": job}
            unread = int(save.get("unreadProactive") or 0)
            if unread >= 3 and not payload.get("force"):
                return {"ok": True, "skipped": "连续 3 条主动消息未读，已自动暂停（玩家回复后恢复）", "job": job}
            hm = datetime.fromtimestamp(now).strftime("%H:%M")
            dnd = cfg.get("dnd") or ["23:00", "08:00"]
            if not payload.get("force") and len(dnd) == 2 and _in_dnd(hm, dnd[0], dnd[1]):
                if job is not None:
                    job["fireAt"] = now + 9 * 3600; job["fireAtIso"] = datetime.fromtimestamp(job["fireAt"]).isoformat(timespec="seconds")
                    self._save_save(story_id)
                return {"ok": True, "skipped": "免打扰时段 %s–%s，已顺延到 %s" % (dnd[0], dnd[1], job["fireAtIso"] if job else "稍后"), "job": job}
            # 生成：省钱版 1 次模型调用；未配置网关或失败则用本地模板
            gateway = self.gateway_for(payload)
            brief = (job or {}).get("brief") or f"以{char.get('name')}的口吻，主动发一条让玩家想回复的消息；不要剧透未解锁内容；只输出消息正文（短，像手机消息）。"
            chat_hist = []
            for t in (save.get("turns") or [])[-4:]:
                chat_hist.append("玩家：" + str(t.get("userText") or "")[:120])
                chat_hist.append("旁白：" + str(t.get("text") or "")[:160])
            system = ("你是「%s」(%s)。%s 说话方式：%s。文风：%s\n当前：第 %s 章 %s。已解锁人物：%s。\n只输出%s，不要解释，不要写旁白。" % (
                char.get("name"), char.get("role") or "", char.get("bio") or "", char.get("speech") or "", (story.get("config") or {}).get("stylePrompt") or "",
                state.get("chapter"), chapter_name(story, state.get("chapter")), "、".join((next((c.get("name") for c in story.get("characters") or [] if c.get("id") == u), u) for u in unlocked) or "—"),
                "一条手机短消息" if (job or {}).get("channel", "phone") == "phone" else "一段主楼正文"))
            text = ""; tools_used = 0; simulated = True; err = ""
            if gateway.configured():
                try:
                    resp = gateway.chat(system, "本轮情由：" + brief + "\n最近对话：\n" + "\n".join(chat_hist), temperature=0.9, max_tokens=600)
                    text = (resp.get("content") or "").strip()
                    simulated = False
                except GatewayError as exc:
                    err = str(exc)[:200]
            if not text:
                text = "（%s 主动消息 · 本地模拟）%s" % (char.get("name"), brief[:60])
            # 落库：手机聊天（按角色）或主楼消息
            channel = (job or {}).get("channel", "phone")
            save["proactiveLog"] = log
            entry = {"id": new_id("pro"), "at": now_iso(), "characterId": char_id, "channel": channel, "text": text[:600],
                     "jobId": (job or {}).get("id"), "simulated": simulated, "error": err or None, "brief": brief[:120]}
            log.append(entry)
            if channel == "main":
                save["messages"].append({"role": "assistant", "kind": "text", "text": text, "proactive": True, "turnId": None, "at": entry["at"]})
            save["unreadProactive"] = unread + (1 if channel == "phone" else 0)
            save.setdefault("proactiveTexts", {}).setdefault(char_id, []).append({"from": char_id, "text": text[:600], "at": entry["at"], "proactive": True})
            if job is not None:
                job["status"] = "fired"; job["firedAt"] = entry["at"]
            save["updatedAt"] = now_iso(); self._save_save(story_id)
            return {"ok": True, "entry": entry, "job": job, "simulated": simulated}

    def proactive_tick(self) -> Dict[str, Any]:
        """常驻 worker 每分钟调用：触发所有到期 pending 任务。"""
        now = time.time(); fired = []
        with self.lock:
            pairs = [(sid, svid) for sid, svs in self.saves.items() for svid, sv in (svs or {}).items()
                     if any(j.get("status") == "pending" and as_number(j.get("fireAt"), 1e18) <= now for j in (sv.get("proactiveJobs") or []))]
        for sid, svid in pairs:
            try:
                d = self.fire_proactive(sid, svid, None, {"_tick": True})
                if d.get("entry"): fired.append(d["entry"]["id"])
            except Exception as exc:  # noqa: BLE001
                sys.stderr.write("[proactive] %s/%s failed: %s\n" % (sid, svid, exc))
        return {"ok": True, "fired": fired, "checkedAt": now_iso()}

    def ack_proactive(self, story_id: str, save_id: str) -> Dict[str, Any]:
        with self.lock:
            save = self.get_save(story_id, save_id)
            save["unreadProactive"] = 0; save["updatedAt"] = now_iso(); self._save_save(story_id)
            return {"ok": True}

    def task_status(self, task_id: str) -> Dict[str, Any]:
        task = self.tasks.get(task_id)
        if not task:
            raise EngineError("任务不存在")
        return task

    # ---------------- creatives: architecture agent ----------------
    def architect(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        text = str((payload or {}).get("prompt") or "").strip()
        if not text:
            raise EngineError("先写一句故事描述")
        gw = self.gateway_for(payload)
        if gw.configured():
            try:
                resp = gw.chat(
                    "你是架构 Agent。把一句话故事描述扩写成可编辑的故事骨架 JSON："
                    '{"title":"","premise":"","chapters":[{"n":1,"name":"","goal":""}],"characters":[{"id":"c1","name":"","role":"","bio":""}],"lore":[{"title":"","content":"","gate":{"var":"chapter","op":">=","value":1}}],"varDefs":[{"key":"","label":"","type":"number","min":0,"max":100,"initial":0}]}。'
                    "只输出 JSON，不要解释。解锁关系默认由创作者在章节轴上拖拽生成，不要臆造过多设定。",
                    text, temperature=0.5, max_tokens=1600)
                data = json.loads(re.findall(r"\{[\s\S]*\}", resp.get("content") or "{}")[0])
                return {"draft": normalize_story(data), "simulated": False}
            except Exception as exc:  # noqa: BLE001
                fallback = architect_dry_run(text)
                fallback["note"] = "模型生成失败，已回退到本地骨架：" + str(exc)[:120]
                return fallback
        return architect_dry_run(text)

    # ---------------- import / migration ----------------
    def migrate_preview(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return migrate_preview(payload or {})

    def migrate_apply(self, story_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self.lock:
            story = self.get_story(story_id)
            draft = (payload or {}).get("draft") or {}
            report = list((payload or {}).get("report") or [])
            for key in ("characters", "lore", "varDefs", "components"):
                existing = story.setdefault(key, [])
                ids = {x.get("id") for x in existing}
                for item in draft.get(key) or []:
                    if item.get("id") in ids:
                        item = dict(item, id=item.get("id") + "-" + uuid.uuid4().hex[:4])
                    existing.append(item)
            if draft.get("config"):
                story.setdefault("config", {}).update(draft["config"])
            if draft.get("styleRules"):
                story.setdefault("styleRules", {}).update(draft["styleRules"])
            story["migrationReport"] = report
            story["updatedAt"] = now_iso()
            self._save_stories()
            return {"ok": True, "story": story, "report": report}


# --------------------------------------------------------------------------
# Story normalisation + sample + dry-runs
# --------------------------------------------------------------------------

def normalize_story(payload: Dict[str, Any]) -> Dict[str, Any]:
    st = copy.deepcopy(payload)
    st.setdefault("title", "未命名故事")
    st.setdefault("premise", "")
    st.setdefault("startChapter", 1)
    st.setdefault("chapters", [])
    st.setdefault("characters", [])
    st.setdefault("lore", [])
    st.setdefault("varDefs", [])
    st.setdefault("assetPacks", [])
    st.setdefault("components", [])
    st.setdefault("initialUnlocked", {"characters": [], "lore": [], "locations": []})
    st.setdefault("styleRules", {"bannedWords": []})
    cfg = st.setdefault("config", {})
    cfg.setdefault("stylePrompt", "")
    cfg.setdefault("sampling", {"temperature": 0.8, "max_tokens": 1400})
    cfg.setdefault("historyTurns", MAX_CHAPTER_HISTORY)
    cfg.setdefault("retrieval", {"budgetChars": 2400})
    cfg.setdefault("memory", {"every": 4})
    st.setdefault("pipeline", {"memoryAsync": True, "ragEnabled": True, "modelJudge": False,
                               "styleModelDefault": False, "semanticAssetDefault": False, "chapterAdvance": "manual+agent"})
    st.setdefault("agentModels", {})
    st.setdefault("phone", {"moments": [], "forum": [], "chats": {}, "contacts": []})
    for i, c in enumerate(st["characters"]):
        c.setdefault("id", "char-%d" % (i + 1))
    for i, e in enumerate(st["lore"]):
        e.setdefault("id", "lore-%d" % (i + 1))
        e.setdefault("keywords", [])
        e.setdefault("importance", 1)
        e.setdefault("gate", None)
        e.setdefault("spoilerLevel", 0)
    for i, p in enumerate(st["assetPacks"]):
        p.setdefault("id", "pack-%d" % (i + 1))
        p.setdefault("assets", [])
        for j, a in enumerate(p["assets"]):
            a.setdefault("id", "%s-a%d" % (p["id"], j + 1))
            a.setdefault("type", "image")
            a.setdefault("trigger", {"kind": "keyword", "keywords": []})
            a.setdefault("placement", "after_text")
    for c in st["components"]:
        c.setdefault("id", "comp-" + uuid.uuid4().hex[:6])
    return st


def build_sample_story() -> Dict[str, Any]:
    """Desensitised example: the 'Ruins Signal' demo story."""
    return {
        "id": "sample_ruins",
        "title": "废墟信号 · 第241期（示例）",
        "premise": "AI 统领的旧城废墟里，一名逃亡者靠半块破损的终端卡寻找失踪的姐姐，并在封锁区中结识两名同行者。",
        "createdAt": now_iso(), "updatedAt": now_iso(),
        "startChapter": 1,
        "chapters": [
            {"n": 1, "name": "广播", "goal": "主角在广播站听到关于封锁区入口的模糊信号，决定前往。",
             "unlockCharacters": ["player", "boss"], "unlockLore": ["lore-world"], "unlockLocations": ["广播站"]},
            {"n": 2, "name": "封锁线", "goal": "主角抵达封锁线，遇到同样想进入的同行者。",
             "unlockCharacters": ["companion"], "unlockLore": ["lore-companion"], "unlockLocations": ["封锁线"]},
            {"n": 3, "name": "七区黑市", "goal": "在黑市工坊交换钥匙卡情报，出现第一处不合常理的门禁反馈。",
             "unlockCharacters": ["trader"], "unlockLore": ["lore-market"], "unlockLocations": ["七区黑市"]},
            {"n": 4, "name": "工坊深处", "goal": "钥匙卡共鸣，接近姐姐失踪的真相。",
             "unlockCharacters": ["trader"], "unlockLore": ["lore-truth"], "unlockLocations": ["工坊深处"]},
        ],
        "characters": [
            {"id": "player", "name": "你", "role": "玩家身份", "bio": "旧城来的逃亡者，带着半块破损的终端卡。",
             "personality": "谨慎、倔强", "speech": "话少", "avatar": ""},
            {"id": "boss", "name": "守线人", "role": "广播站管理员", "bio": "守着广播站的老兵，说话缓慢，知道封锁区的零碎消息。",
             "personality": "多疑但守规矩", "speech": "慢吞吞，爱打比方", "avatar": "",
             "initialRelationship": {"affection": 12, "trust": 30}},
            {"id": "companion", "name": "同行者", "role": "封锁区的拾荒者", "bio": "在封锁线徘徊的年轻拾荒者，背着一只改装过的信号包。",
             "personality": "机警、嘴硬", "speech": "短句，带一点冷幽默", "avatar": "",
             "initialRelationship": {"affection": 8, "trust": 15}},
            {"id": "trader", "name": "工坊掌柜", "role": "七区黑市中间人", "bio": "掌握钥匙卡和通行频率的地下中间人，从不说完整的真话。",
             "personality": "精明、惜命", "speech": "喜欢用交易做比喻", "avatar": "",
             "initialRelationship": {"affection": 0, "trust": 5}},
        ],
        "lore": [
            {"id": "lore-world", "title": "封锁区基本规则", "content": "封锁区被自动闸门分成七个区，夜间只允许持卡者通行。广播信号只在整点出现。",
             "keywords": ["封锁区", "规则", "闸门", "信号"], "gate": None, "importance": 3, "alwaysInject": True, "spoilerLevel": 0},
            {"id": "lore-companion", "title": "同行者的信号包", "content": "同行者的信号包能截获闸门频率，但电池只能撑三个小时。",
             "keywords": ["信号包", "频率", "电池"], "gate": {"unlocked": "character:companion"}, "importance": 2, "spoilerLevel": 1},
            {"id": "lore-market", "title": "七区黑市规矩", "content": "七区黑市里，钥匙卡只能以物易物，不能问来历。工坊门口有会识别谎言的旧式门禁。",
             "keywords": ["黑市", "钥匙卡", "工坊", "门禁"], "gate": {"var": "chapter", "op": ">=", "value": 3}, "importance": 3, "spoilerLevel": 1},
            {"id": "lore-truth", "title": "姐姐失踪的真相（核心剧透）", "content": "姐姐被带进了工坊深处的共鸣室，她是主动留下的，为了关掉封锁区的自动广播。",
             "keywords": ["姐姐", "真相", "共鸣室"], "gate": {"all": [{"var": "chapter", "op": ">=", "value": 4}, {"not": {"flag": "truth_revealed"}}]},
             "importance": 5, "spoilerLevel": 2},
            {"id": "lore-secret", "title": "第七区的秘密入口", "content": "第七区临时入口只在雨夜开放，位置写在守线人的旧报纸背面。",
             "keywords": ["第七区", "入口", "雨夜"], "gate": {"all": [{"var": "chapter", "op": ">=", "value": 3}, {"flag": "night_rain"}]}, "importance": 3, "spoilerLevel": 2},
        ],
        "varDefs": [
            {"key": "pollution", "label": "污染值", "type": "number", "min": 0, "max": 100, "initial": 0,
             "display": {"inStatusBar": True, "format": "污染值 {value}"}},
            {"key": "trust_boss", "label": "守线人信任", "type": "number", "min": 0, "max": 100, "initial": 12,
             "display": {"inStatusBar": True, "format": "守线人信任 {value}"}},
        ],
        "initialUnlocked": {"characters": ["player"], "lore": [], "locations": []},
        "defaultPersona": "player", "defaultPersonaName": "你",
        "styleRules": {"bannedWords": ["觉醒", "仿佛一切都"], "voiceRules": "冷感、具体、短句为主", "modelCheck": False,
                       "polishRewrite": False, "maxDiff": 0.72, "modelCheckMinChars": 600},
        "assetPacks": [
            {"id": "sample-cg", "name": "示例 CG 包", "assets": [
                {"id": "cg-radio", "type": "image", "title": "广播站的雨夜", "url": "", "description": "旧广播站、雨夜、闪烁的信号灯",
                 "trigger": {"kind": "chapter_node", "chapter": 1, "scene": "广播站"}, "placement": "after_text", "once": True, "album": True, "caption": "广播站，整点前的十分钟。"},
                {"id": "cg-gate", "type": "image", "title": "封锁线闸门", "url": "", "description": "闸门、信号包、拾荒者",
                 "trigger": {"kind": "keyword", "keywords": ["封锁线", "闸门"]}, "placement": "after_text", "once": True, "album": True},
                {"id": "cg-market", "type": "image", "title": "七区黑市工坊", "url": "", "description": "黑市、钥匙卡、工坊门禁",
                 "trigger": {"kind": "chapter_node", "chapter": 3, "scene": "七区黑市"}, "placement": "before_text", "once": True, "album": True,
                 "gate": {"unlocked": "character:trader"}},
                {"id": "cg-truth", "type": "image", "title": "共鸣室", "url": "", "description": "共鸣室、姐姐、广播",
                 "trigger": {"kind": "state", "condition": {"flag": "truth_revealed"}}, "placement": "after_text", "once": True, "album": False},
            ]},
        ],
        "phone": {
            "moments": [
                {"id": "m1", "author": "守线人", "text": "整点信号又断了。谁把天线挪了？", "time": "昨晚 23:10", "gate": None},
                {"id": "m2", "author": "同行者", "text": "封锁线今天查得紧，别带多余的东西。", "time": "今天 08:20", "gate": {"unlocked": "character:companion"}},
                {"id": "m3", "author": "工坊掌柜", "text": "新到的钥匙卡，只换不问。", "time": "今天 15:02", "gate": {"var": "chapter", "op": ">=", "value": 3}},
                {"id": "m4", "author": "匿名", "text": "共鸣室今晚会亮灯。", "time": "??", "gate": {"var": "chapter", "op": ">=", "value": 4}},
            ],
            "forum": [
                {"id": "f1", "title": "第七区真的进不去吗？", "body": "听说雨夜有临时入口。", "author": "路人甲", "gate": {"flag": "night_rain"}},
                {"id": "f2", "title": "黑市工坊的钥匙卡靠谱吗", "body": "掌柜只认以物易物。", "author": "夜行者", "gate": {"var": "chapter", "op": ">=", "value": 2}},
            ],
            "chats": {
                "boss": [{"from": "boss", "text": "整点再来收听。"}],
                "companion": [{"from": "companion", "text": "封锁线见。"}],
                "trader": [{"from": "trader", "text": "带够东西再来。"}],
            },
            "contacts": ["boss", "companion", "trader"],
        },
        "components": [
            {"id": "comp-mini", "componentId": "phone.mini", "name": "小手机 · 废土小手机", "kind": "phone_app", "props": {"title": "小手机"}, "gate": None},
            {"id": "comp-opening", "componentId": "opening.flashcards", "name": "开场白 · 人物闪卡", "kind": "opening",
             "props": {"title": "废墟信号 · 第241期", "subtitle": "点一张牌，翻开你的同行者"}, "gate": {"var": "chapter", "op": ">=", "value": 1}},
            {"id": "comp-moments", "componentId": "phone.moments", "name": "小手机 · 朋友圈", "kind": "phone_app", "props": {"title": "朋友圈"}, "gate": None},
            {"id": "comp-album", "componentId": "phone.album", "name": "小手机 · 相册", "kind": "phone_app", "props": {"title": "相册"}, "gate": None},
            {"id": "comp-chat", "componentId": "phone.chat", "name": "小手机 · 聊天", "kind": "phone_app", "props": {"title": "聊天"}, "gate": None},
            {"id": "comp-contacts", "componentId": "phone.contacts", "name": "小手机 · 联系人", "kind": "phone_app", "props": {"title": "通讯录"}, "gate": None},
            {"id": "comp-forum", "componentId": "phone.forum", "name": "小手机 · 论坛", "kind": "phone_app", "props": {"title": "论坛"}, "gate": None},
            {"id": "comp-status", "componentId": "status.bar", "name": "状态栏", "kind": "status_bar", "props": {"title": "状态"}, "gate": None},
        ],
        "config": {
            "stylePrompt": "冷感、具体、克制；少形容词，多动作和物件。",
            "sampling": {"temperature": 0.85, "max_tokens": 2048},
            "historyTurns": 8, "retrieval": {"budgetChars": 2400}, "memory": {"every": 4},
            "contextTokens": 8000, "budget": dict(DEFAULT_BUDGET),
            "advanceKeywords": ["下一章", "推进章节"],
        },
        "pipeline": {"memoryAsync": True, "ragEnabled": True, "modelJudge": False,
                     "styleModelDefault": False, "semanticAssetDefault": False, "chapterAdvance": "manual+agent"},
        "agentModels": {},
        "migrationReport": [],
    }


COMPONENT_TEMPLATES = {
    "status_bar": {
        "html": (
            "<style>body{margin:0;font:12px -apple-system,'PingFang SC',sans-serif;background:#1d2a2b;color:#e9f2ee;padding:10px 12px;border-radius:10px}"
            ".row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.k{opacity:.6;font-size:10px}.v{font-weight:700}</style>"
            "<div class='row' id='bar'>等待故事状态…</div>"
            "<script>window.acquireTwApi(function(api){function r(){var s=api.getState();var el=document.getElementById('bar');"
            "el.innerHTML=s.vars.map(function(v){return '<span><span class=k>'+v.label+'</span> <span class=v>'+v.value+'</span></span>'}).join('')"
            "+'<span><span class=k>章节</span> <span class=v>'+s.chapter+' '+s.chapterName+'</span></span>'}r();api.on('turn',r);api.on('state',r)})</script>"
        ),
        "note": "读取 StoryState（只读），每轮刷新。",
    },
    "phone_app": {
        "html": (
            "<style>body{margin:0;font:12px -apple-system,'PingFang SC',sans-serif;background:#f7f5f1;color:#2b2b2b;padding:14px}"
            "h4{margin:0 0 8px}.card{background:#fff;border:1px solid #e5e1d8;border-radius:10px;padding:10px;margin-bottom:8px}</style>"
            "<h4>自定义小手机页面</h4><div class='card' id='info'>读取当前状态…</div>"
            "<script>window.acquireTwApi(function(api){function r(){var s=api.getState();document.getElementById('info').textContent='第 '+s.chapter+' 章 '+s.chapterName+' · 已解锁人物 '+s.characters.map(function(c){return c.name}).join('、')}r();api.on('turn',r)})</script>"
        ),
        "note": "沙箱 iframe，通过 acquireTwApi 白名单读取状态。",
    },
}


def extract_html_code(raw: str) -> str:
    """Pull the HTML fragment out of a model reply (```html fences, or leading prose before the first tag)."""
    text = str(raw or "").strip()
    if not text:
        return ""
    blocks = re.findall(r"```(?:html|HTML)?\s*\n([\s\S]*?)```", text)
    if blocks:
        # pick the largest block that looks like markup
        best = max(blocks, key=len)
        if re.search(r"<[a-zA-Z]", best):
            return best.strip()
    text = re.sub(r"^```(?:html|HTML)?\s*|\s*```$", "", text).strip()
    m = re.search(r"<[a-zA-Z!]", text)
    if m and m.start() > 0:
        text = text[m.start():]
    return text.strip()


def generate_component_dry_run(scenario: str, prompt: str) -> Dict[str, Any]:
    tpl = copy.deepcopy(COMPONENT_TEMPLATES.get(scenario) or COMPONENT_TEMPLATES["phone_app"])
    tpl["scenario"] = scenario
    tpl["request"] = prompt
    tpl["simulated"] = True
    return tpl


def architect_dry_run(text: str) -> Dict[str, Any]:
    title_match = re.search(r"[《「“\"]([^》」”\"]{1,20})[》」”\"]", text)
    title = title_match.group(1) if title_match else (text[:12].strip("，。 ") or "未命名故事")
    names = re.findall(r"[，,]\s*([\u4e00-\u9fff]{2,4})(?=是|，|。)", text)
    chapters = [
        {"n": 1, "name": "开端", "goal": "交代日常与异常信号，引入主角。"},
        {"n": 2, "name": "转折", "goal": "主角第一次做出主动选择，遇到关键同行者。"},
        {"n": 3, "name": "深入", "goal": "核心冲突浮出水面，解锁关键设定。"},
    ]
    chars = [{"id": "player", "name": "你", "role": "主角", "bio": text[:80], "personality": "", "speech": ""}]
    for i, n in enumerate(names[:3]):
        chars.append({"id": "char-%d" % (i + 1), "name": n, "role": "配角", "bio": "（待补充完整经历）", "personality": "", "speech": ""})
    return {
        "draft": {
            "title": title, "premise": text,
            "chapters": chapters, "characters": chars,
            "lore": [{"id": "lore-world", "title": "世界规则", "content": text[:120], "keywords": [], "gate": None, "importance": 2}],
            "varDefs": [{"key": "tension", "label": "紧张度", "type": "number", "min": 0, "max": 100, "initial": 0,
                         "display": {"inStatusBar": True, "format": "紧张度 {value}"}}],
            "components": [], "assetPacks": [],
        },
        "simulated": True,
        "note": "本地骨架（未配置模型网关）：已按一句话生成 3 章 + 人物占位，请继续在章节轴微调。解锁人物请把人物拖到对应章节。",
        "report": ["架构 Agent 为本地模板模式，建议配置网关后获取更贴合的骨架。"],
    }


# --------------------------------------------------------------------------
# SillyTavern import / migration
# --------------------------------------------------------------------------

def _entries_from_book(book: Any) -> List[Dict[str, Any]]:
    if not isinstance(book, dict):
        return []
    entries = book.get("entries")
    if isinstance(entries, list):
        return [e for e in entries if isinstance(e, dict)]
    if isinstance(entries, dict):
        return [v for v in entries.values() if isinstance(v, dict)]
    return []


def migrate_preview(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Accepts {kind: 'auto'|'card'|'worldbook'|'preset'|'regex', content: object|string}."""
    raw = payload.get("content")
    kind = str(payload.get("kind") or "auto")
    name = str(payload.get("name") or "导入资料")
    content = raw
    if isinstance(raw, str):
        try:
            content = json.loads(raw)
        except ValueError:
            content = None
    report: List[Dict[str, Any]] = []
    draft: Dict[str, Any] = {"characters": [], "lore": [], "varDefs": [], "components": [], "config": {}}
    if not isinstance(content, dict) and not isinstance(content, list):
        return {"ok": False, "error": "只支持 JSON 角色卡 / 世界书 / 预设 / 正则；文本内容请手动粘贴到设定条目。", "draft": draft, "report": report}

    def add_report(source: str, auto: str, manual: str) -> None:
        report.append({"source": source, "auto": auto, "manual": manual})

    # detect
    if kind == "auto":
        if isinstance(content, dict) and (content.get("spec", "").startswith("chara_card") or
                                          (isinstance(content.get("data"), dict) and "first_mes" in content["data"])):
            kind = "card"
        elif isinstance(content, dict) and "entries" in content:
            kind = "worldbook"
        elif isinstance(content, list) and content and isinstance(content[0], dict) and "findRegex" in content[0]:
            kind = "regex"
        elif isinstance(content, dict) and ("temperature" in content or "prompts" in content or "prompt_order" in content):
            kind = "preset"
        else:
            kind = "unknown"

    if kind == "card":
        data = content.get("data") if isinstance(content.get("data"), dict) else content
        cname = str(data.get("name") or "未命名角色")
        ext = data.get("extensions") or {}
        cid = "char-" + uuid.uuid4().hex[:6]
        draft["characters"].append({
            "id": cid, "name": cname, "role": "导入角色", "source": "tavern-card",
            "bio": str(data.get("description") or ""), "personality": str(data.get("personality") or ""),
            "speech": str(data.get("scenario") or ""), "firstMessage": str(data.get("first_mes") or ""),
            "alternateGreetings": data.get("alternate_greetings") or [], "exampleDialogue": str(data.get("mes_example") or ""),
            "tags": data.get("tags") or [],
        })
        fm = str(data.get("first_mes") or "")
        draft["components"].append({
            "id": "comp-opening-" + uuid.uuid4().hex[:4], "componentId": "opening.bookshelf", "name": "开场白 · " + cname,
            "kind": "opening", "props": {"title": cname, "subtitle": "导入自酒馆角色卡", "text": fm},
            "gate": {"var": "chapter", "op": ">=", "value": 1},
        })
        add_report(name, "角色卡 → 人物「%s」+ 开场白组件" % cname,
                   "示例对话(mes_example)只保留为字段，不进入提示词；extensions 未迁移：" + ("、".join(ext.keys()) if ext else "无"))
        book = data.get("character_book")
        if book:
            for e in _lore_entries_from(book, report, name):
                draft["lore"].append(e)
        ext_keys = [k for k in ext.keys()]
        if any(k in ext.keys() for k in ("mvu", "tavern_helper", "TavernHelper_scripts", "variables")):
            add_report(name, "检测到扩展脚本/MVU 结构",
                       "MVU 变量与 JS 扩展不在酒馆外执行：请把变量定义改写到「变量定义」表单，把扩展界面拆成组件（或让组件 Agent 重做）。")
            draft["varDefs"].append({"key": "mvu_status", "label": "旧卡状态", "type": "string", "initial": "",
                                     "hidden": False, "display": {"inStatusBar": False}})
    elif kind == "worldbook":
        entries = _entries_from_book(content if isinstance(content, dict) else {})
        lore = _lore_entries_from({"entries": entries}, report, name)
        draft["lore"].extend(lore)
    elif kind == "preset":
        sampling = {}
        for src, dst in (("temperature", "temperature"), ("top_p", "top_p"), ("max_tokens", "max_tokens"),
                         ("openai_max_tokens", "max_tokens"), ("frequency_penalty", "frequency_penalty"),
                         ("presence_penalty", "presence_penalty")):
            if src in content and content[src] is not None:
                sampling.setdefault(dst, content[src])
        draft["config"]["sampling"] = sampling
        # 文风相关提示词（含 style / writing / 禁用词）提取到 stylePrompt / bannedWords
        style_bits: List[str] = []
        banned: List[str] = []
        for p in content.get("prompts") or []:
            if not isinstance(p, dict):
                continue
            ident = str(p.get("identifier") or p.get("name") or "").lower()
            body = str(p.get("content") or "")
            if any(k in ident for k in ("style", "writing", "prose", "文风", "写作")):
                style_bits.append(body[:800])
            if "禁用词" in body or "banned" in ident.lower():
                for line in body.splitlines():
                    if "禁用词" in line:
                        banned += [w.strip() for w in re.split(r"[，,：:\s]+", line.split("禁用词", 1)[-1]) if w.strip()][:30]
        if style_bits:
            draft["config"]["stylePrompt"] = (NL.join(style_bits))[:1200]
        if banned:
            draft.setdefault("styleRules", {})["bannedWords"] = list(dict.fromkeys(banned))[:40]
        prompts = content.get("prompts") or []
        order = content.get("prompt_order") or []
        add_report(name, "采样参数 → 故事配置 sampling：%s" % (json.dumps(sampling, ensure_ascii=False) or "无"),
                   "旧预设的拼装顺序与提示词条目不再迁移（%d 个 prompts / %d 组 order）；文风要求请填到故事配置的 stylePrompt，Agent 提示词在故事配置里逐个调整。" % (len(prompts), len(order)))
    elif kind == "regex":
        items = content if isinstance(content, list) else content.get("regex_scripts") or content.get("scripts") or []
        rules = []
        for item in items:
            if not isinstance(item, dict):
                continue
            rules.append({"name": item.get("scriptName") or item.get("name") or "未命名规则",
                          "find": item.get("findRegex") or "", "replace": item.get("replaceString") or "",
                          "placement": item.get("placement") or [], "disabled": bool(item.get("disabled"))})
        draft["config"]["outputRules"] = rules
        add_report(name, "正则 %d 条 → 声明式输出规则（仅查找/替换）" % len(rules),
                   "依赖酒馆运行时变量、DOM 或事件的正则不会执行；复杂美化请改造成组件沙箱。")
    else:
        add_report(name, "未能自动识别类型", "可以手动选择「角色卡 / 世界书 / 预设 / 正则」再试。")
    return {"ok": True, "kind": kind, "draft": draft, "report": report}


def _lore_entries_from(book: Any, report: List[Dict[str, Any]], name: str) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    entries = _entries_from_book(book)
    scriptish = 0
    for i, e in enumerate(entries):
        title = str(e.get("comment") or e.get("name") or ("条目 %d" % (i + 1)))
        content = str(e.get("content") or "")
        if not content.strip():
            continue
        if re.search(r"<%(?:=|if|\s)|getvar|setvar|stat_data|UpdateVariable|zod", content):
            scriptish += 1
        keys = e.get("key") or e.get("keys") or []
        if isinstance(keys, str):
            keys = [keys]
        out.append({
            "id": "lore-imp-" + uuid.uuid4().hex[:8], "title": title[:60], "content": content,
            "keywords": [str(k) for k in keys if k], "importance": 3 if e.get("constant") else 1,
            "alwaysInject": False, "gate": None, "spoilerLevel": 0, "source": "tavern-worldbook",
            "legacy": {"constant": bool(e.get("constant")), "order": e.get("order"), "depth": e.get("depth"), "position": e.get("position")},
        })
    if out:
        report.append({"source": name, "auto": "世界书 %d 条目 → 设定条目（无门控，可后加门控条件）" % len(out),
                       "manual": "关键词已保留作检索辅助；旧「常驻/深度」触发改为门控+检索。%s" % (
                           ("检测到 %d 条含脚本/变量模板的条目，需要人工改写成普通设定或组件。" % scriptish) if scriptish else "未发现脚本化条目。")})
    return out
