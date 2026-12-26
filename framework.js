/* Tavern Workbench · 界面框架（主题 + 图标 + 字体）
 * 默认 = 酒馆皮肤「废土·打捞星海」：深靛夜幕 + 淡紫星光 + 废土余烬。
 * 所有颜色 / 字体 / 圆角 / 图标槽位都可在「创作台 → 界面框架」里改，改动存 server 的 framework/ 目录。
 */
'use strict';

const FW_LS = 'tavern-workbench:framework:v1';
const FW_SLOTS = [
  ['brand', '品牌标记'], ['studio', '创作台'], ['chat', '试聊'], ['player', '玩家视图'], ['import', '导入迁移'],
  ['axis', '章节轴'], ['lore', '设定库'], ['assets', '资产触发'], ['state', '故事状态'], ['comp', '前端组件'],
  ['config', '故事配置'], ['agent', '架构 Agent'], ['fw', '界面框架'], ['status', '状态栏'],
];
const FW_PALETTE_KEYS = [
  ['bg', '夜空底色'], ['panel', '面板'], ['panelDim', '面板暗'], ['line', '描边'], ['accent', '主色 · 淡紫星辉'],
  ['accentBright', '亮星'], ['accentSoft', '主色柔光'], ['ink', '正文'], ['muted', '次要文字'],
  ['star', '最亮的星'], ['ember', '废土余烬'],
];
const FW_FALLBACK_GLYPH = { brand: '◈', studio: '台', chat: '聊', player: '视', import: '入', axis: '轴', lore: '书', assets: '图', state: '变', comp: 'UI', config: '⚙', agent: '✦', fw: '框', status: '态' };

const FW = { active: 'feitu-wasteland', def: null, files: [], themes: null, draft: null, dirty: false };

function fwHex(v) {
  const m = String(v || '').match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (m) { let h = m[1]; if (h.length === 3) h = h.split('').map(c => c + c).join(''); return '#' + h.toLowerCase(); }
  const r = String(v || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (r) { const h = n => Math.max(0, Math.min(255, Math.round(Number(n)))).toString(16).padStart(2, '0'); return '#' + h(r[1]) + h(r[2]) + h(r[3]); }
  return '#000000';
}

function fwMerge(...objs) {
  const out = {};
  for (const o of objs) { if (!o) continue; for (const k of Object.keys(o)) { if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) out[k] = Object.assign(out[k] || {}, o[k]); else out[k] = o[k]; } }
  return out;
}

function fwCurrent() { return fwMerge(FW.def || {}, FW.draft || {}); }

async function fwBoot() {
  try {
    const d = await fetch('/api/framework', {cache: 'no-store'}).then(r => r.json());
    if (d && d.ok) {
      FW.def = d.framework; FW.files = d.icons || []; FW.themes = d.themes;
      // localStorage 里未提交的草稿优先（离线/刚改完还没保存）
      try { const local = JSON.parse(localStorage.getItem(FW_LS) || 'null'); if (local && local.__draft) { FW.draft = local.draft; FW.dirty = true; } } catch (e) {}
    }
  } catch (e) { /* offline: use defaults */ }
  fwApply();
}

function fwApplyIcons(root) {
  const fw = fwCurrent(); const icons = fw.icons || {};
  $$('[data-fw-icon]', root || document).forEach(el => {
    const slot = el.dataset.fwIcon;
    const name = icons[slot] || FW_FALLBACK_GLYPH[slot] && '';
    const f = name && FW.files.find(x => x.name === name);
    if (f) {
      const url = '/api/framework/icon/' + encodeURIComponent(f.file);
      el.style.backgroundImage = 'url("' + url + '")';
      el.classList.add('has-icon');
      el.textContent = '';
      el.removeAttribute('data-fallback');
    } else {
      el.style.backgroundImage = '';
      el.classList.remove('has-icon');
      if (!el.textContent) el.textContent = FW_FALLBACK_GLYPH[slot] || '◈';
      el.dataset.fallback = '1';
    }
  });
}

function fwApply() {
  const fw = fwCurrent(); const p = fw.palette || {}; const r = fw.radius || {}; const f = fw.fonts || {};
  const root = document.documentElement.style;
  const set = (k, v) => { if (v != null) root.setProperty(k, v); };
  set('--fw-bg', p.bg); set('--fw-panel', p.panel); set('--fw-panel-dim', p.panelDim); set('--fw-line', p.line);
  set('--fw-accent', p.accent); set('--fw-accent-bright', p.accentBright); set('--fw-accent-soft', p.accentSoft);
  set('--fw-ink', p.ink); set('--fw-muted', p.muted); set('--fw-star', p.star); set('--fw-ember', p.ember);
  set('--fw-radius', (r.card != null ? r.card : 18) + 'px'); set('--fw-radius-sm', (r.small != null ? r.small : 12) + 'px');
  set('--fw-font-body', f.body ? f.body + ', -apple-system, "PingFang SC", sans-serif' : '');
  set('--fw-font-display', f.display ? f.display + ', "Noto Serif SC", serif' : '');
  set('--fw-font-mono', f.mono || '');
  document.body.classList.toggle('fw-themed', true);
  // 图标：等字体/CSS 就绪后再刷一次
  fwApplyIcons(document);
  // 中文字体（在线；失败不影响布局）
  if (!document.getElementById('fwFontLink')) {
    const link = document.createElement('link'); link.id = 'fwFontLink'; link.rel = 'stylesheet';
    link.href = 'https://fonts.googleapis.com/css2?family=Long+Cang&family=Ma+Shan+Zheng&family=Noto+Serif+SC:wght@400;600&display=swap';
    document.head.appendChild(link);
  }
}

function fwPersistDraft() {
  if (FW.dirty) { try { localStorage.setItem(FW_LS, JSON.stringify({__draft: true, draft: FW.draft})); } catch (e) {} }
  else { try { localStorage.removeItem(FW_LS); } catch (e) {} }
}

async function fwSave() {
  const fw = fwCurrent();
  try {
    const d = await api('/framework', 'PUT', {id: FW.active, framework: fw});
    if (d.ok) { FW.def = d.framework; FW.draft = null; FW.dirty = false; fwPersistDraft(); fwApply(); toast('框架已保存并应用'); renderStudio(); }
  } catch (e) { toast('保存失败：' + e.message); }
}

async function fwReset() {
  if (!confirm('恢复默认「废土·打捞星海」框架？自定义配色/图标会回到初始值。')) return;
  try { const d = await api('/framework/reset', 'POST', {id: FW.active}); if (d.ok) { FW.def = d.framework; FW.draft = null; FW.dirty = false; fwPersistDraft(); fwApply(); toast('已恢复默认框架'); renderStudio(); } }
  catch (e) { toast('重置失败：' + e.message); }
}

function fwDraftSet(path, value) {
  FW.draft = FW.draft || {};
  const ks = path.split('.'); let cur = FW.draft;
  for (let i = 0; i < ks.length - 1; i++) cur = cur[ks[i]] = cur[ks[i]] || {};
  cur[ks[ks.length - 1]] = value;
  FW.dirty = true; fwPersistDraft(); fwApply();
}

async function fwUploadIcon(slot, file) {
  if (!file) return;
  const name = 'custom-' + slot;
  try {
    let d;
    if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) d = await api('/framework/icon', 'POST', {slot, name, svg: await file.text()});
    else if (file.size > 600 * 1024) { toast('图片请小于 600KB'); return; }
    else d = await api('/framework/icon', 'POST', {slot, name, dataUrl: await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(file); })});
    if (!d.ok) { toast(d.error || '上传失败'); return; }
    if (!FW.files.some(f => f.name === d.name)) FW.files.push({name: d.name, file: d.file, type: d.type});
    fwDraftSet('icons.' + slot, d.name);
    toast('图标已换：' + d.name); renderStudio();
  } catch (e) { toast('上传失败：' + e.message); }
}

function fwIconPreview(name, size) {
  const f = FW.files.find(x => x.name === name);
  if (!f) return '<span class="fw-slot" style="width:' + size + 'px;height:' + size + 'px"></span>';
  return '<span class="fw-slot" style="width:' + size + 'px;height:' + size + 'px;background-image:url(\'/api/framework/icon/' + encodeURIComponent(f.file) + '\')"></span>';
}

function renderFramework(main) {
  const fw = fwCurrent(); const p = fw.palette || {}; const f = fw.fonts || {}; const r = fw.radius || {}; const icons = fw.icons || {};
  let html = '<div class="panel-head"><button class="btn sm" id="fwBack">‹ 设置</button><h2>界面框架 <span class="chip accent fw-name">' + esc(fw.name || fw.id || '') + '</span></h2><p>工作台整套 UI 的配色、字体、圆角与图标。默认是「废土·打捞星海」；改这里等于换框架，改完点「保存并应用」。</p><span class="grow"></span>' +
    (FW.dirty ? '<span class="chip warn">有未保存的改动</span>' : '') + '<button class="btn sm" id="fwExport">导出框架 JSON</button><button class="btn sm" id="fwReset">恢复默认</button><button class="btn sm primary" id="fwSave">保存并应用</button></div>';
  html += '<div class="grid2"><div class="card"><h3>配色</h3>';
  FW_PALETTE_KEYS.forEach(([k, label]) => {
    const val = p[k] || '';
    html += '<div class="row fw-row"><input type="color" data-fw-color="' + k + '" value="' + fwHex(val) + '" title="取色"><label class="f"><span>' + label + ' <code>' + k + '</code></span><input type="text" data-fw-pal="' + k + '" value="' + esc(val) + '"></label><span class="fw-swatch" style="background:' + esc(val || 'transparent') + '" data-fw-swatch="' + k + '"></span></div>';
  });
  html += '</div><div><div class="card"><h3>字体与圆角</h3>' +
    '<label class="f"><span>正文字体 body</span><input type="text" data-fw-font="body" value="' + esc(f.body || '') + '"></label>' +
    '<label class="f"><span>标题 / 展示字体 display</span><input type="text" data-fw-font="display" value="' + esc(f.display || '') + '"></label>' +
    '<label class="f"><span>等宽字体 mono</span><input type="text" data-fw-font="mono" value="' + esc(f.mono || '') + '"></label>' +
    '<div class="row"><label class="f" style="max-width:110px"><span>卡片圆角 px</span><input type="number" data-fw-radius="card" value="' + esc(r.card ?? 18) + '"></label><label class="f" style="max-width:110px"><span>小圆角 px</span><input type="number" data-fw-radius="small" value="' + esc(r.small ?? 12) + '"></label></div></div>' +
    '<div class="card mt"><h3>框架说明</h3><p class="small muted" style="line-height:1.7;margin:0">颜色是 CSS 变量（--fw-*）：改这里后工作台所有面板、按钮、气泡、章节轴、小手机外壳与状态栏一起变。<br>图标走「图标槽位」：每个功能位可以点「换」，上传 PNG / SVG；SVG 里不允许 script。<br><b>高手</b>：导出 JSON 后放进 <code>framework/&lt;id&gt;.json</code> 即新增一套主题，左侧「界面框架」会记住当前激活的那套。</p></div></div></div>';
  html += '<div class="card mt"><h3>图标槽位</h3><div class="fw-icon-grid">';
  FW_SLOTS.forEach(([slot, label]) => {
    const cur = icons[slot] || '';
    html += '<div class="fw-icon-card"><div class="fw-icon-big">' + fwIconPreview(cur, 40) + '</div><div class="fw-icon-meta"><b>' + label + '</b><small>' + (cur || '默认字形') + '</small></div>' +
      '<select data-fw-icon-select="' + slot + '"><option value="">默认字形</option>' + FW.files.map(x => '<option value="' + esc(x.name) + '"' + (x.name === cur ? ' selected' : '') + '>' + esc(x.name) + '（' + esc(x.type) + '）</option>').join('') + '</select>' +
      '<label class="btn sm fw-upload">换…<input type="file" accept="image/png,image/webp,image/svg+xml,image/jpeg" data-fw-icon-upload="' + slot + '" hidden></label></div>';
  });
  html += '</div></div>';
  main.innerHTML = html;

  $$('[data-fw-color]', main).forEach(el => el.addEventListener('input', () => {
    const k = el.dataset.fwColor; const t = $('[data-fw-pal="' + k + '"]', main); if (t) t.value = el.value;
    const sw = $('[data-fw-swatch="' + k + '"]', main); if (sw) sw.style.background = el.value;
    fwDraftSet('palette.' + k, el.value);
  }));
  $$('[data-fw-pal]', main).forEach(el => el.addEventListener('change', () => {
    const k = el.dataset.fwPal; const c = $('[data-fw-color="' + k + '"]', main); if (c) c.value = fwHex(el.value);
    const sw = $('[data-fw-swatch="' + k + '"]', main); if (sw) sw.style.background = el.value;
    fwDraftSet('palette.' + k, el.value.trim());
  }));
  $$('[data-fw-font]', main).forEach(el => el.addEventListener('change', () => fwDraftSet('fonts.' + el.dataset.fwFont, el.value.trim())));
  $$('[data-fw-radius]', main).forEach(el => el.addEventListener('change', () => fwDraftSet('radius.' + el.dataset.fwRadius, Number(el.value))));
  $$('[data-fw-icon-select]', main).forEach(el => el.addEventListener('change', () => { fwDraftSet('icons.' + el.dataset.fwIconSelect, el.value); renderStudio(); }));
  $$('[data-fw-icon-upload]', main).forEach(el => el.addEventListener('change', () => { const f = el.files && el.files[0]; if (f) fwUploadIcon(el.dataset.fwIconUpload, f); }));
  const _back = $('#fwBack', main); if (_back) _back.onclick = () => { state.showFramework = false; state.studioTab = 'settings'; const v = $('#view-studio'); if (v) v.dataset.tab = ''; renderStudio(); };
  $('#fwSave', main).onclick = fwSave;
  $('#fwReset', main).onclick = fwReset;
  $('#fwExport', main).onclick = () => { const blob = new Blob([JSON.stringify(fwCurrent(), null, 2)], {type: 'application/json'}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'framework-' + (fw.id || 'custom') + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 500); };
}
