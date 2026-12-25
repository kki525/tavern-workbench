/* Tavern Workbench · 屏幕标注（本地手绘批注）
 * 用法：点页面右下角「✏️ 标注」（或 Alt+A）→ 在页面上直接画/写字 → 「保存标注」。
 * 保存内容：截图 PNG（带手绘批注）+ 同名 .json（笔迹坐标、页面状态、时间），存到本机
 *   ~/Documents/TavernWorkbench标注/  （可用环境变量 WORKBENCH_ANNOT_DIR 改）
 * 截图做法：SVG foreignObject 抓当前页（同源资源），失败时退化为透明笔迹 PNG，笔迹坐标始终在 JSON 里。
 */
'use strict';
(function () {
  if (window.__twAnnotator) return;
  window.__twAnnotator = true;

  const COLORS = [['#ff4d5a', '红'], ['#ffb648', '橙'], ['#4dd8ff', '蓝'], ['#5be584', '绿'], ['#ffffff', '白'], ['#111111', '黑']];
  let active = false, color = COLORS[0][0], size = 4, textMode = false;
  let canvas, ctx, dpr = window.devicePixelRatio || 1;
  let drawing = null, strokes = [], current = null, ui;

  const css = document.createElement('style'); css.id = 'tw-annot-css';
  css.textContent = `
  #twAnnotFab{position:fixed;right:16px;bottom:16px;z-index:99980;border:1px solid var(--fw-line,rgba(150,158,208,.35));background:var(--fw-panel,rgba(22,24,44,.92));color:var(--fw-ink,#e7e3f3);border-radius:999px;padding:8px 14px;font:12px -apple-system,"PingFang SC",sans-serif;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.35);backdrop-filter:blur(8px);display:flex;align-items:center;gap:6px}
  #twAnnotFab:hover{background:var(--fw-accent-soft,rgba(167,149,216,.25))}
  #twAnnotFab.on{outline:2px solid var(--fw-accent,#a795d8)}
  #twAnnotCanvas{position:fixed;inset:0;z-index:99970;cursor:crosshair;touch-action:none}
  #twAnnotBar{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99990;display:none;align-items:center;gap:8px;flex-wrap:wrap;max-width:calc(100vw - 24px);padding:8px 12px;background:var(--fw-panel,rgba(22,24,44,.95));border:1px solid var(--fw-line,rgba(150,158,208,.35));border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.45);color:var(--fw-ink,#e7e3f3);font:12px -apple-system,"PingFang SC",sans-serif;backdrop-filter:blur(10px)}
  #twAnnotBar .sw{width:20px;height:20px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}
  #twAnnotBar .sw.on{border-color:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.25)}
  #twAnnotBar button,#twAnnotBar input[type=range]{font:inherit}
  #twAnnotBar .tb{border:1px solid var(--fw-line,rgba(150,158,208,.3));background:transparent;color:inherit;border-radius:8px;padding:4px 9px;cursor:pointer}
  #twAnnotBar .tb.on{background:var(--fw-accent,#a795d8);color:#14142a;border-color:transparent;font-weight:600}
  #twAnnotBar .tb.primary{background:var(--fw-accent,#a795d8);color:#14142a;font-weight:600;border-color:transparent}
  #twAnnotHint{position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:99990;display:none;padding:6px 12px;border-radius:999px;background:rgba(14,14,26,.9);color:#e7e3f3;font:12px -apple-system,"PingFang SC",sans-serif;border:1px solid rgba(150,158,208,.3)}
  #twAnnotDone{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);z-index:99995;display:none;width:min(520px,92vw);background:var(--fw-panel,#1a1b30);border:1px solid var(--fw-line,rgba(150,158,208,.35));border-radius:14px;padding:16px 18px;color:var(--fw-ink,#e7e3f3);font:13px -apple-system,"PingFang SC",sans-serif;box-shadow:0 16px 50px rgba(0,0,0,.5)}
  #twAnnotDone h3{margin:0 0 8px;font-size:15px}
  #twAnnotDone code{display:block;word-break:break-all;background:rgba(0,0,0,.25);padding:8px 10px;border-radius:8px;margin:8px 0;font:12px/1.5 ui-monospace,Menlo,monospace}
  #twAnnotDone .row{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}
  `;
  document.head.appendChild(css);

  function toastMini(t) { const el = document.getElementById('twAnnotHint'); if (!el) return; el.textContent = t; el.style.display = 'block'; clearTimeout(toastMini.t); toastMini.t = setTimeout(() => el.style.display = 'none', 2600); }

  function resizeCanvas(keep) {
    const w = window.innerWidth, h = window.innerHeight;
    if (keep && canvas.width && canvas.height && strokes.length) {
      const oldW = canvas.width, oldH = canvas.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
      strokes.forEach(s => { s.pts = s.pts.map(p => [p[0] * canvas.width / oldW, p[1] * canvas.height / oldH]); });
      redraw();
    } else {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = w + 'px'; canvas.style.height = h + 'px';
    }
  }

  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const drawStroke = (s) => {
      if (s.type === 'text') {
        ctx.font = '600 ' + (s.size * 4 * dpr) + 'px -apple-system,"PingFang SC",sans-serif';
        ctx.fillStyle = s.color; ctx.textBaseline = 'top';
        ctx.lineWidth = 4 * dpr; ctx.strokeStyle = 'rgba(0,0,0,.55)';
        ctx.strokeText(s.text, s.x, s.y); ctx.fillText(s.text, s.x, s.y);
        return;
      }
      if (!s.pts.length) return;
      ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = s.color; ctx.lineWidth = s.size * dpr;
      ctx.beginPath();
      s.pts.forEach((p, i) => i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]));
      ctx.stroke();
      if (s.pts.length === 1) { const p = s.pts[0]; ctx.beginPath(); ctx.arc(p[0], p[1], s.size * dpr / 2, 0, Math.PI * 2); ctx.fillStyle = s.color; ctx.fill(); }
    };
    strokes.forEach(drawStroke);
    if (current) drawStroke(current);
  }

  function pos(e) { return [e.clientX * dpr, e.clientY * dpr]; }

  function bindCanvas() {
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault(); canvas.setPointerCapture(e.pointerId);
      if (textMode) {
        const t = prompt('标注文字'); textMode = false; if (ui && ui.textBtn) ui.textBtn.classList.remove('on');
        if (t && t.trim()) { strokes.push({type: 'text', text: t.trim(), x: e.clientX, y: e.clientY, color, size: Math.max(3, size)}); redraw(); }
        return;
      }
      current = {type: 'path', color, size, pts: [pos(e)]};
      drawing = true; redraw();
    });
    canvas.addEventListener('pointermove', (e) => { if (!drawing || !current) return; current.pts.push(pos(e)); redraw(); });
    const end = (e) => { if (!drawing) return; drawing = false; if (current) { strokes.push(current); current = null; } redraw(); };
    canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function snapshotPage() {
    // Try SVG foreignObject capture of the live page (same-origin assets only). Falls back to transparent.
    try {
      const app = document.getElementById('app'), top = document.querySelector('.topbar');
      const rect = document.documentElement.getBoundingClientRect();
      const w = window.innerWidth, h = window.innerHeight, sx = window.scrollX, sy = window.scrollY;
      const clone = document.documentElement.cloneNode(true);
      // strip annotator DOM from clone
      clone.querySelectorAll('#twAnnotCanvas,#twAnnotBar,#twAnnotFab,#twAnnotHint,#twAnnotDone,#twAnnotCss').forEach(n => n.remove());
      // inline stylesheets
      let styleText = '';
      for (const ss of Array.from(document.styleSheets)) {
        try { for (const r of Array.from(ss.cssRules)) styleText += r.cssText + '\n'; } catch (err) { /* cross-origin (fonts) skip */ }
      }
      const wrap = document.createElement('div');
      wrap.innerHTML = clone.innerHTML.replace(/<script[\s\S]*?<\/script>/gi, '');
      const holder = document.createElement('div');
      holder.setAttribute('style', 'position:relative;width:' + w + 'px;height:' + h + 'px;overflow:hidden;background:#0e0e1a;color:#e7e3f3');
      const bodyStyle = getComputedStyle(document.body);
      holder.style.font = bodyStyle.font; holder.style.background = bodyStyle.backgroundColor;
      // shift content by scroll
      const inner = document.createElement('div'); inner.setAttribute('style', 'position:absolute;left:' + (-sx) + 'px;top:' + (-sy) + 'px;width:' + document.documentElement.scrollWidth + 'px');
      inner.innerHTML = clone.innerHTML.replace(/<script[\s\S]*?<\/script>/gi, '');
      holder.appendChild(inner);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject x="0" y="0" width="100%" height="100%">' +
        '<div xmlns="http://www.w3.org/1999/xhtml"><style>' + styleText.replace(/</g, '&lt;') + '</style>' + holder.outerHTML + '</div></foreignObject></svg>';
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => { try { resolve(img); } catch (e) { resolve(null); } };
        img.onerror = () => resolve(null);
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
        setTimeout(() => resolve(null), 2500);
      });
    } catch (e) { return Promise.resolve(null); }
  }

  async function composePng() {
    const w = window.innerWidth, h = window.innerHeight;
    const out = document.createElement('canvas'); out.width = Math.round(w * dpr); out.height = Math.round(h * dpr);
    const octx = out.getContext('2d');
    octx.fillStyle = '#0e0e1a'; octx.fillRect(0, 0, out.width, out.height);
    const snap = await snapshotPage();
    if (snap) { try { octx.drawImage(snap, 0, 0, out.width, out.height); } catch (e) {} }
    // overlay strokes rescaled to output size
    const sx = out.width / canvas.width, sy = out.height / canvas.height;
    octx.save(); octx.scale(sx, sy); octx.drawImage(canvas, 0, 0); octx.restore();
    return {dataUrl: out.toDataURL('image/png'), snapOk: !!snap};
  }

  async function save() {
    if (!strokes.length) { toastMini('先画点什么再保存'); return; }
    toastMini('正在生成标注截图…');
    const {dataUrl, snapOk} = await composePng();
    const meta = {
      url: location.href, title: document.title, viewport: [window.innerWidth, window.innerHeight], dpr,
      story: (document.getElementById('storySelect') || {}).value || null,
      tab: (document.querySelector('#mainTabs .on') || {}).dataset ? document.querySelector('#mainTabs .on').dataset.tab : null,
      snapOk, strokes, savedAt: new Date().toISOString(),
    };
    try {
      const r = await fetch('/api/annotations/save', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({image: dataUrl, meta})});
      const d = await r.json();
      if (!d.ok) throw new Error(d.error || '保存失败');
      showDone(d.path, d.jsonPath, d.relative);
    } catch (e) { toastMini('保存失败：' + e.message); }
  }

  function showDone(path, jsonPath, relative) {
    let el = document.getElementById('twAnnotDone');
    if (!el) { el = document.createElement('div'); el.id = 'twAnnotDone'; document.body.appendChild(el); }
    el.innerHTML = '<h3>标注已保存</h3><div class="small">把下面的路径或图片发给 AI，就能指着图说问题了：</div><code>' + esc(path) + '</code><div class="small">笔迹数据：' + esc(jsonPath) + '</div><div class="row"><button class="tb" id="twAnnotCopy">复制路径</button><button class="tb primary" id="twAnnotOk">知道了</button></div>';
    el.style.display = 'block';
    el.querySelector('#twAnnotOk').onclick = () => { el.style.display = 'none'; setActive(false); };
    el.querySelector('#twAnnotCopy').onclick = () => { try { navigator.clipboard.writeText(path); toastMini('已复制路径'); } catch (e) { toastMini('复制失败，请手动选中'); } };
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])); }

  function buildUi() {
    const fab = document.createElement('button'); fab.id = 'twAnnotFab'; fab.type = 'button'; fab.title = '在屏幕上手绘标注（Alt+A）';
    fab.innerHTML = '<span aria-hidden="true">✏️</span><span>标注</span>';
    fab.onclick = () => setActive(!active);
    document.body.appendChild(fab);

    canvas = document.createElement('canvas'); canvas.id = 'twAnnotCanvas'; canvas.style.display = 'none'; document.body.appendChild(canvas); ctx = canvas.getContext('2d');
    bindCanvas();

    const bar = document.createElement('div'); bar.id = 'twAnnotBar';
    bar.innerHTML = COLORS.map((c, i) => '<button type="button" class="sw' + (i === 0 ? ' on' : '') + '" data-color="' + c[0] + '" title="' + c[1] + '" style="background:' + c[0] + '"></button>').join('') +
      '<input type="range" min="2" max="14" value="4" title="笔粗" style="width:70px">' +
      '<button type="button" class="tb" id="twAnnotText">文字</button>' +
      '<button type="button" class="tb" id="twAnnotUndo">撤销</button>' +
      '<button type="button" class="tb" id="twAnnotClear">清空</button>' +
      '<button type="button" class="tb primary" id="twAnnotSave">保存标注</button>' +
      '<button type="button" class="tb" id="twAnnotExit">退出</button>';
    document.body.appendChild(bar);
    ui = {bar, textBtn: bar.querySelector('#twAnnotText')};
    bar.querySelectorAll('.sw').forEach(b => b.onclick = () => { color = b.dataset.color; bar.querySelectorAll('.sw').forEach(x => x.classList.toggle('on', x === b)); });
    bar.querySelector('input[type=range]').oninput = (e) => { size = Number(e.target.value); };
    ui.textBtn.onclick = () => { textMode = !textMode; ui.textBtn.classList.toggle('on', textMode); if (textMode) toastMini('点页面上要写字的位置'); };
    bar.querySelector('#twAnnotUndo').onclick = () => { strokes.pop(); redraw(); };
    bar.querySelector('#twAnnotClear').onclick = () => { strokes = []; redraw(); };
    bar.querySelector('#twAnnotSave').onclick = save;
    bar.querySelector('#twAnnotExit').onclick = () => setActive(false);

    const hint = document.createElement('div'); hint.id = 'twAnnotHint'; document.body.appendChild(hint);
    window.addEventListener('keydown', (e) => { if (e.altKey && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); setActive(!active); } else if (e.key === 'Escape' && active) setActive(false); });
    window.addEventListener('resize', () => { if (active) resizeCanvas(true); });
  }

  function setActive(on) {
    active = on;
    const fab = document.getElementById('twAnnotFab');
    if (on) {
      strokes = []; current = null; drawing = false; textMode = false; if (ui && ui.textBtn) ui.textBtn.classList.remove('on');
      canvas.style.display = 'block'; ui.bar.style.display = 'flex'; fab.classList.add('on');
      resizeCanvas(false); redraw();
      const t = document.getElementById('twAnnotDone'); if (t) t.style.display = 'none';
      toastMini('在页面上直接画；再点一次「标注」或按 Esc 退出');
    } else {
      canvas.style.display = 'none'; ui.bar.style.display = 'none'; fab.classList.remove('on');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildUi); else buildUi();
})();
