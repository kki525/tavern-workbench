/* Tavern Workbench · Agent 调度版 前端
 * 四个视图：创作台（章节轴 / 设定库 / 资产触发 / 故事状态 / 前端组件 / 故事配置 / 架构 Agent）
 *           试聊（调度·检索·资产触发·校验日志 + 网关）
 *           玩家视图（开场白 / 剧情 / 小手机 / 组件沙箱）
 *           导入迁移（酒馆角色卡 / 世界书 / 预设 / 正则）
 */
'use strict';
const $ = (q, el) => (el || document).querySelector(q);
const $$ = (q, el) => Array.from((el || document).querySelectorAll(q));
const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid = p => p + '-' + Math.random().toString(36).slice(2, 8);
const LS_KEY = 'tavern-workbench:v2:';

const state = {
  stories: [], storyId: null, story: null, registry: [], sources: [],
  saveId: null, save: null, view: null, logs: null, logTab: 'scheduler',
  tab: 'studio', studioTab: 'overview', selectedAsset: null,
  gateway: loadJSON('gateway', {baseUrl: '', apiKey: '', model: ''}),
  busy: false,
};

function loadJSON(key, fallback) { try { return Object.assign({}, fallback, JSON.parse(localStorage.getItem(LS_KEY + key) || 'null') || {}); } catch (e) { return Object.assign({}, fallback); } }
function saveJSON(key, val) { try { localStorage.setItem(LS_KEY + key, JSON.stringify(val)); } catch (e) {} }
function toast(t) { const el = $('#toast'); if (!el) return; el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2200); }
function setSaved(text, busy) { const el = $('#saveState'); if (!el) return; el.textContent = text; el.classList.toggle('busy', !!busy); }

async function api(path, method, body) {
  const opt = {method: method || 'GET', headers: {'Content-Type': 'application/json'}, cache: 'no-store'};
  if (body !== undefined) opt.body = JSON.stringify(body);
  const r = await fetch('/api' + path, opt);
  let d = {};
  try { d = await r.json(); } catch (e) { d = {ok: false, error: '无法解析响应 (HTTP ' + r.status + ')'}; }
  if (!r.ok || d.ok === false) { const err = new Error(d.error || ('HTTP ' + r.status)); err.data = d; throw err; }
  return d;
}
function debounce(fn, ms) { let t; return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(null, a), ms); }; }

/* ------------------------------------------------------------------ story load/save */
async function boot() {
  try {
    if (typeof fwBoot === 'function') await fwBoot();
    const [h, reg, ms] = await Promise.all([api('/health'), api('/components'), api('/model-sources')]);
    state.registry = reg.registry || [];
    state.sources = (ms.sources || []).filter(s => s.id === 'cindy');
    const list = await api('/stories');
    state.stories = list.stories || [];
    if (!state.stories.length) {
      const created = await api('/stories', 'POST', {title: '我的故事', premise: ''});
      state.stories.push(created.story);
    }
    state.storyId = localStorage.getItem(LS_KEY + 'story') || state.stories[0].id;
    if (!state.stories.some(s => s.id === state.storyId)) state.storyId = state.stories[0].id;
    renderStorySelect();
    await loadStory(state.storyId);
    bindChrome();
    switchTab('studio');
    if (typeof setInterval === 'function') setInterval(async () => { if (state.tab === 'chat' && !state.busy) { try { await refreshSave(); if (state.tab === 'chat') { const ta = $('#chatInput'); const typing = ta && (document.activeElement === ta || ta.value); if (typing) { const bar = $('#proBar'); if (bar) bar.innerHTML = proBarHtml(); bindProBar($('#view-chat')); } else renderChat(); } } catch (e) {} } }, 15000);
    setSaved('已连接 · v' + h.version);
  } catch (e) { toast('加载失败：' + e.message); setSaved('离线', false); }
}

function renderStorySelect() {
  const sel = $('#storySelect'); if (!sel) return;
  sel.innerHTML = state.stories.map(s => '<option value="' + esc(s.id) + '"' + (s.id === state.storyId ? ' selected' : '') + '>' + esc(s.title) + '</option>').join('');
}

async function loadStory(id) {
  const d = await api('/stories/' + encodeURIComponent(id));
  state.storyId = id; state.story = d.story;
  localStorage.setItem(LS_KEY + 'story', id);
  state.saveId = localStorage.getItem(LS_KEY + 'save:' + id) || null;
  const saves = (await api('/stories/' + encodeURIComponent(id) + '/saves')).saves || [];
  if (!saves.some(s => s.id === state.saveId)) {
    const created = await api('/stories/' + encodeURIComponent(id) + '/saves', 'POST', {});
    state.saveId = created.save.id;
    localStorage.setItem(LS_KEY + 'save:' + id, state.saveId);
  }
  await refreshSave();
  renderAll();
}

async function refreshSave() {
  if (!state.storyId || !state.saveId) return;
  const base = '/stories/' + encodeURIComponent(state.storyId) + '/saves/' + encodeURIComponent(state.saveId);
  const [s, v, l] = await Promise.all([api(base), api(base + '/view'), api(base + '/logs')]);
  state.save = s.save; state.view = v.view; state.logs = l;
}

const saveStory = debounce(async () => {
  if (!state.story) return;
  setSaved('保存中…', true);
  try { await api('/stories/' + encodeURIComponent(state.storyId), 'PUT', state.story); setSaved('已保存 ' + new Date().toLocaleTimeString().slice(0, 5)); }
  catch (e) { setSaved('保存失败', false); toast('保存失败：' + e.message); }
}, 450);
const mutate = () => { saveStory(); };

/* ------------------------------------------------------------------ chrome */
function bindChrome() {
  $$('#mainTabs [data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('#storySelect').onchange = async (e) => { state.storyId = e.target.value; await loadStory(state.storyId); renderStorySelect(); };
  $('#newStoryBtn').onclick = async () => {
    const title = prompt('新故事标题', '未命名故事'); if (!title) return;
    const d = await api('/stories', 'POST', {title: title.trim(), premise: ''});
    state.stories.push(d.story); state.storyId = d.story.id; renderStorySelect(); await loadStory(d.story.id);
  };
  window.addEventListener('message', (ev) => {
    const d = ev.data || {};
    if (d.type === 'tw-sandbox-event' && state.tab === 'player') toast('组件事件：' + d.kind + ' ' + JSON.stringify(d.payload || {}).slice(0, 60));
  });
}

function switchTab(tab) {
  state.tab = tab;
  $$('#mainTabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.view').forEach(v => { v.classList.remove('on'); v.classList.remove('flex'); v.classList.remove('flexcol'); v.classList.remove('hub'); });
  const view = $('#view-' + tab); view.classList.add('on'); if (tab === 'studio') view.classList.add('flexcol'); if (tab === 'chat' || tab === 'player') view.classList.add('hub');
  renderAll();
}

function renderAll() {
  if (!state.story) return;
  if (typeof fwApplyIcons === 'function') setTimeout(() => fwApplyIcons(document), 0);
  if (state.tab === 'studio') renderStudio();
  else if (state.tab === 'chat') renderChat();
  else if (state.tab === 'player') renderPlayer();
  else if (state.tab === 'import') renderImport();
}

/* ================================================================== STUDIO */
const STUDIO_TABS = [
  ['overview', '总', '总览'], ['axis', '章', '章节轴'], ['characters', '人', '人物'], ['lore', '书', '设定库'],
  ['assets', '图', '资产触发'], ['state', '变', '故事状态'], ['comp', 'UI', '前端组件'], ['settings', '设', '设置'],
];
function renderStudio() {
  const view = $('#view-studio');
  if (view.dataset.tab !== state.studioTab) {
    view.dataset.tab = state.studioTab;
    view.innerHTML = '<div class="studio"><nav>' + STUDIO_TABS.map(t => '<button data-stab="' + t[0] + '" class="' + (t[0] === state.studioTab ? 'on' : '') + '"><b class="fw-glyph" data-fw-icon="' + t[0] + '">' + t[1] + '</b>' + t[2] + '</button>').join('') + '</nav><main id="studioMain"></main></div>';
    $$('nav [data-stab]', view).forEach(b => b.onclick = () => { state.studioTab = b.dataset.stab; view.dataset.tab = ''; renderStudio(); });
  }
  const main = $('#studioMain', view); if (!main) return;
  const scroll = main.scrollTop;
  if (['config', 'agent', 'fw'].includes(state.studioTab)) state.studioTab = 'settings';
  if (state.showFramework && typeof renderFramework === 'function') { renderFramework(main); } else {
  const renderers = {overview: renderOverview, axis: renderAxis, characters: renderCharacters, lore: renderLore, assets: renderAssets, state: renderStatePanel, comp: renderComponents, settings: renderSettings};
  (renderers[state.studioTab] || renderOverview)(main);
  }
  main.scrollTop = scroll;
  if (typeof fwApplyIcons === 'function') fwApplyIcons(main);
}

/* ================================================================== 总览 / 人物 / 设置（① 改造） */
function gateSummary(g) {
  if (!g || !Object.keys(g).length) return '公开（无门控）';
  return '门控：' + gateText(g).replace('变量 chapter', '第').replace(/^全部满足：/, '');
}
function renderOverview(main) {
  const st = state.story; const v = state.view || {}; const cur = Number((state.save && state.save.state || {}).chapter || 1);
  const chars = (v.characters || []); const all = st.characters || [];
  const allNames = all.map(c => c.name);
  const locked = all.filter(c => !chars.some(x => x.id === c.id));
  const assets = (st.assetPacks || []).reduce((n, p) => n + (p.assets || []).length, 0);
  const ops = [['写章节目标', 'axis'], ['编辑人物卡', 'characters'], ['设定库', 'lore'], ['资产触发', 'assets'], ['故事状态', 'state'], ['前端组件', 'comp'], ['设置', 'settings']];
  const h = [];
  h.push('<div class="panel-head"><h2>总览</h2><p>一屏看全这个故事：前提、章节进度、人物、解锁缺口，点卡直达编辑。</p><span class="grow"></span><button class="btn sm" data-ov-go="axis">完整章节轴 →</button></div>');
  h.push('<div class="ov-grid">');
  h.push('<div class="card ov-premise"><h3>前提 <span class="chip">' + esc(st.title || '') + '</span></h3><p class="ov-text">' + esc((st.premise || '').slice(0, 420) || '（还没写前提，去 章节轴 补）') + '</p><div class="ov-meta"><span class="chip accent">第 ' + cur + ' 章 / 共 ' + (st.chapters || []).length + ' 章</span><span class="chip">已解锁人物 ' + chars.length + ' / ' + all.length + '</span>' + (locked.length ? '<span class="chip warn">未解锁 ' + locked.length + ' 人</span>' : '') + '<span class="chip">设定 ' + (st.lore || []).length + ' 条</span><span class="chip">图包资产 ' + assets + ' 张</span></div>' + '<div class="ov-preq"><span class="small muted">还缺的：</span>' + ((cur >= (st.chapters || []).length) ? '<span class="chip ok">章节已到末章</span>' : '<span class="chip warn">下一章 ' + (cur + 1) + '</span>') + (!chars.length ? '<span class="chip warn">还没解锁任何人物</span>' : '') + (!(st.lore || []).some(e => e.gate) ? '<span class="chip warn">设定库没有门控条目</span>' : '') + '</div></div>');
  h.push('<div class="card ov-axis"><h3>章节轴缩略 <span class="chip">当前第 ' + cur + ' 章</span></h3><div class="ov-strip">' + ((st.chapters || []).map(c => {
    const on = Number(c.n) === cur, past = Number(c.n) < cur;
    return '<button class="ov-ch' + (on ? ' on' : '') + (past ? ' past' : '') + '" data-ov-go="axis" data-go-ch="' + esc(c.n) + '"><b>第 ' + esc(c.n) + ' 章</b><span>' + esc(c.name || '') + '</span><small>' + ((c.unlockCharacters || []).length ? '+' + (c.unlockCharacters || []).length + '人' : '无解锁') + ((c.goal || '').length ? ' · 有目标' : ' · 缺目标') + '</small></button>';
  }).join('') || '<div class="empty">还没有章节</div>') + '</div></div>');
  h.push('</div>');
  // people
  h.push('<div class="ov-sec"><div class="panel-head"><h2>人物 <span class="chip accent">' + chars.length + ' 已解锁</span><span class="chip">' + all.length + ' 共</span></h2><span class="grow"></span><button class="btn sm" data-ov-go="characters">人物卡 →</button></div><div class="ov-people">');
  all.forEach(c => {
    const unlocked = chars.some(x => x.id === c.id);
    if (!unlocked) { h.push('<button class="pcard locked" data-ov-go="characters"><span class="pav">？</span><span class="pmeta"><b>' + esc(c.name) + '</b><small>未解锁 · 拖到章节轴对应章节才出现</small></span></button>'); return; }
    h.push('<button class="pcard" data-ov-go="characters" data-go-char="' + esc(c.id) + '"><span class="pav">' + esc((c.name || '?').slice(0, 1)) + '</span><span class="pmeta"><b>' + esc(c.name) + '</b><small>' + esc(c.role || '人物') + ' · ' + esc((c.bio || '').replace(/\n/g, ' ').slice(0, 36)) + '</small></span></button>');
  });
  h.push('</div></div>');
  // actions
  h.push('<div class="card ov-actions"><h3>继续创作</h3><div class="ov-btns">' + ops.map(o => '<button class="btn" data-ov-go="' + o[1] + '">' + esc(o[0]) + '</button>').join('') + '</div><p class="small muted mt">章节轴里拖人物 = 解锁；拖图片 = 该章出现时触发；未解锁人物不会出现在检索/正文/小手机（零剧透）。</p></div>');
  main.innerHTML = h.join('');
  $$('[data-ov-go]', main).forEach(b => b.onclick = () => { state.studioTab = b.dataset.ovGo; if (b.dataset.goChar) state.selectedChar = b.dataset.goChar; if (b.dataset.goCh) state.selectedChapter = b.dataset.goCh; const v2 = $('#view-studio'); if (v2) v2.dataset.tab = ''; renderStudio(); });
}

function renderCharacters(main) {
  const st = state.story; const v = state.view || {}; const all = st.characters || [];
  const chars = v.characters || []; const unlockedIds = chars.map(c => c.id);
  if (!state.selectedChar || !all.some(c => c.id === state.selectedChar)) state.selectedChar = (chars[0] || all[0] || {}).id || null;
  const cur = state.selectedChar ? all.find(c => c.id === state.selectedChar) : null;
  const unlocked = cur ? unlockedIds.includes(cur.id) : false;
  const rel = cur ? ((state.save && state.save.state && state.save.state.relationships || {})[cur.id] || cur.initialRelationship || {}) : {};
  const chOf = cur ? (st.chapters || []).filter(c => (c.unlockCharacters || []).includes(cur.id)).map(c => '第 ' + c.n + ' 章 ' + (c.name || '')) : [];
  const loreOf = cur ? (st.lore || []).filter(e => e.boundCharacter === cur.id || (e.keywords || []).some(k => (cur.name || '').includes(k))) : [];
  let html = '<div class="panel-head"><h2>人物</h2><p>每张角色卡都是结构化字段：头像/姓名/身份/性格/说话方式/关系/秘密/出场章节/关联设定；未解锁人物显示剪影卡。</p><span class="grow"></span><button class="btn sm primary" id="addChar">＋ 人物</button></div>';
  html += '<div class="chars-split"><div class="chars-list">';
  all.forEach(c => {
    const on = c.id === state.selectedChar; const un = unlockedIds.includes(c.id);
    html += '<button class="char-item' + (on ? ' on' : '') + (un ? '' : ' sil') + '" data-char="' + esc(c.id) + '"><span class="pav sm">' + (un ? esc((c.name || '?').slice(0, 1)) : '？') + '</span><span class="grow"><b>' + esc(c.name || c.id) + (c.core ? ' <i class="chip accent">核心</i>' : '') + '</b><small>' + esc(c.role || '') + (un ? '' : ' · 未解锁') + '</small></span></button>';
  });
  html += '</div><div class="char-detail">';
  if (!cur) html += '<div class="empty">还没有人物，点「＋ 人物」新建。</div>';
  else {
    html += '<div class="card"><div class="row"><div class="pav big">' + (unlocked ? esc((cur.name || '?').slice(0, 1)) : '？') + '</div><div class="grow"><div class="row"><label class="f" style="max-width:140px"><span>姓名</span><input type="text" data-cf="name" value="' + esc(cur.name || '') + '"></label><label class="f"><span>身份 / 角色</span><input type="text" data-cf="role" value="' + esc(cur.role || '') + '"></label>' + (unlocked ? '' : '<span class="chip warn">锁住：拖到章节轴对应章节才解锁</span>') + '</div></div></div>' +
      '<div class="row"><label class="f"><span>性格标签（逗号分隔）</span><input type="text" data-cf="personality" value="' + esc(cur.personality || '') + '" placeholder="冷、拧、嘴硬心软"></label><label class="f"><span>说话方式 / 口癖</span><input type="text" data-cf="speech" value="' + esc(cur.speech || '') + '" placeholder="短句，少标点，越急越短"></label></div>' +
      '<label class="f"><span>经历 / 背景（完整经历，给生成 Agent 的人设）</span><textarea data-cf="bio">' + esc(cur.bio || '') + '</textarea></label>' +
      '<div class="row"><label class="f" style="max-width:130px"><span>好感 affection</span><input type="number" data-cf="rel_affection" value="' + esc(rel.affection ?? 0) + '"></label><label class="f" style="max-width:130px"><span>信任 trust</span><input type="number" data-cf="rel_trust" value="' + esc(rel.trust ?? 0) + '"></label>' +
      '<label class="switch"><input type="checkbox" data-cf="core"' + (cur.core ? ' checked' : '') + '> 核心人物（核心设定与核心人设走 L0 常驻）</label></div>' +
      '<label class="f"><span>秘密 / 剧透（放这里或设定库里带门控的条目；未解锁不会进上下文）</span><textarea data-cf="secret" placeholder="示例：真正的身份是……（第 N 章才揭示）">' + esc(cur.secret || '') + '</textarea></label></div>';
    html += '<div class="grid2 mt"><div class="card"><h3>出场章节</h3>' + (chOf.length ? chOf.map(x => '<span class="chip accent">' + esc(x) + '</span>').join(' ') : '<span class="muted small">尚未排入章节（去 章节轴 把人物拖到章节 → 自动生成门控 chapter&gt;=n）</span>') + '<p class="small muted mt">已在 <b>' + (state.save && state.save.state && state.save.state.unlocked && (state.save.state.unlocked.characters || []).includes(cur.id) ? '当前存档已解锁' : '当前存档未解锁') + '</b>' + (unlocked ? '' : '（未解锁：正文检索/小手机都不会出现该人物）') + '</p></div>' +
      '<div class="card"><h3>关联设定</h3>' + (loreOf.length ? loreOf.map(e => '<div class="row small"><span class="chip">' + esc(e.title) + '</span><span class="muted">' + esc(gateSummary(e.gate)) + '</span></div>').join('') : '<span class="muted small">没有绑定该人物的设定条目</span>') + '</div></div>' +
      '<div class="row mt"><button class="btn danger sm" id="delChar">删除人物</button><span class="small muted">保存是自动的；删人物不删章节轴里对它的引用。</span></div>';
  }
  html += '</div></div>';
  main.innerHTML = html;
  $$('[data-char]', main).forEach(b => b.onclick = () => { state.selectedChar = b.dataset.char; renderCharacters(main); });
  if (cur) {
    $$('[data-cf]', main).forEach(el => el.addEventListener('change', () => {
      const f = el.dataset.cf;
      if (f === 'rel_affection' || f === 'rel_trust') { const st2 = state.save && state.save.state; if (st2) { st2.relationships = st2.relationships || {}; st2.relationships[cur.id] = Object.assign({affection: 0, trust: 0, notes: []}, st2.relationships[cur.id] || {}); st2.relationships[cur.id][f === 'rel_affection' ? 'affection' : 'trust'] = Number(el.value) || 0; } }
      else if (f === 'core') cur.core = el.checked;
      else cur[f] = el.value;
      mutate();
    }));
    const del = $('#delChar', main); if (del) del.onclick = () => { if (!confirm('删除人物「' + (cur.name || cur.id) + '」？')) return; const i = st.characters.indexOf(cur); st.characters.splice(i, 1); state.selectedChar = null; mutate(); renderStudio(); };
  }
  const add = $('#addChar', main); if (add) add.onclick = () => {
    const id = uid('char'); st.characters.push({id, name: '新人物', role: '', bio: '', personality: '', speech: '', secret: '', core: false, initialRelationship: {affection: 0, trust: 0}});
    state.selectedChar = id; mutate(); renderCharacters(main); toast('已新增人物，拖到章节轴对应章节即可解锁');
  };
}

function renderSettings(main) {
  const st = state.story;
  let html = '<div class="panel-head"><h2>设置</h2><p>网关只在这里配一处；高级里收着架构 Agent、界面框架、生成参数与流水线开关。</p></div>';
  const gw = state.gateway || {};
  html += '<div class="card"><h3>模型网关 <span class="chip ' + (gw.baseUrl && gw.model ? 'accent' : 'warn') + '">' + (gw.baseUrl && gw.model ? '已配置' : '未配置（本地模拟）') + '</span></h3><div class="row"><label class="f"><span>OpenAI 兼容 Base URL</span><input id="setBase" type="url" value="' + esc(gw.baseUrl || '') + '" placeholder="http://127.0.0.1:8791/v1"></label><label class="f" style="max-width:140px"><span>模型</span><input id="setModel" type="text" value="' + esc(gw.model || '') + '" placeholder="deepseek-flash"></label><label class="f"><span>API Key（可空；只存浏览器）</span><input id="setKey" type="password" value="' + esc(gw.apiKey || '') + '"></label></div><div class="row mt"><button class="btn primary" id="setGwSave">保存网关</button><button class="btn" id="setGwProbe">测试连通</button><span id="setGwRes" class="small muted"></span></div></div>';
  html += '<details class="adv mt"><summary>高级 · 架构 Agent 与界面框架</summary><div class="card mt"><h3>架构 Agent</h3><p class="small muted">一句话描述故事 → 生成章节/人物/设定骨架，再落成表单让你改。</p><div class="row"><input id="setArchPrompt" type="text" placeholder="例如：一个雨夜电台城，女主找失踪的姐姐…" style="flex:1"><button class="btn" id="setArchGo">生成骨架</button></div><pre class="json mt" id="setArchOut" style="display:none"></pre></div><div class="card mt"><h3>界面框架（配色/字体/图标）</h3><div class="row"><button class="btn sm" id="setGoFw">打开界面框架</button><span class="small muted">当前：' + esc((typeof fwCurrent === "function" && fwCurrent().name) || '废土·打捞星海') + '</span></div></div></details>';
  html += '<details class="adv mt"><summary>高级 · 生成参数 / 流水线 / Agent 提示词</summary><div id="setConfigMount" class="mt"></div></details>';
  main.innerHTML = html;
  $('#setGwSave', main).onclick = () => { state.gateway = {baseUrl: $('#setBase', main).value.trim(), model: $('#setModel', main).value.trim(), apiKey: $('#setKey', main).value.trim()}; saveJSON('gateway', state.gateway); toast('网关已保存'); renderSettings(main); };
  $('#setGwProbe', main).onclick = async () => { const res = $('#setGwRes', main); res.textContent = '测试中…'; try { const d = await api('/gateway/probe', 'POST', {baseUrl: $('#setBase', main).value.trim(), model: $('#setModel', main).value.trim(), apiKey: $('#setKey', main).value.trim()}); res.textContent = d.ok ? '连通 OK：' + (d.reply || '') : '失败：' + d.error; } catch (e) { res.textContent = '失败：' + e.message; } };
  $('#setGoFw', main).onclick = () => { const box = $('#setConfigMount', main); state.studioTab = 'settings'; const old = state.showFramework; state.showFramework = true; renderStudio(); state.showFramework = old; };
  const archGo = $('#setArchGo', main); if (archGo) archGo.onclick = async () => {
    const p = $('#setArchPrompt', main).value.trim(); if (!p) return toast('先写一句描述'); const out = $('#setArchOut', main); out.style.display = 'block'; out.textContent = '生成中…';
    try { const d = await api('/creatives/architect', 'POST', Object.assign({prompt: p}, state.gateway)); out.textContent = JSON.stringify(d.draft, null, 1); out.dataset.draft = JSON.stringify(d.draft); toast(d.simulated ? '已生成本地骨架' : '已生成骨架'); } catch (e) { out.textContent = '失败：' + e.message; }
  };
  const cfgMount = $('#setConfigMount', main); if (cfgMount) renderConfig(cfgMount);
}

/* ---------- 章节轴 ---------- */
function chapterOf(n) { return (state.story.chapters || []).find(c => Number(c.n) === Number(n)); }
function charName(id) { const c = (state.story.characters || []).find(x => x.id === id); return c ? c.name : id; }
function assetName(id) { for (const p of state.story.assetPacks || []) for (const a of p.assets || []) if (a.id === id) return a.title || id; return id; }

function renderAxis(main) {
  const st = state.story;
  const cur = Number((state.save && state.save.state || {}).chapter || 1);
  const chapters = st.chapters || [];
  const chars = st.characters || [];
  const assets = [];
  for (const p of st.assetPacks || []) for (const a of p.assets || []) assets.push(a);
  let html = '<div class="panel-head"><h2>章节轴</h2><p>章节是解锁与资产触发的唯一节点：拖人物卡 → 解锁人物；拖图片 → 设为该章节点触发。当前试聊进度：第 ' + cur + ' 章</p><span class="grow"></span><button class="btn sm" id="addChapter">＋ 章节</button></div>';
  html += '<div class="axis-side"><div><div class="axis">';
  for (const c of chapters) {
    const chAssets = assets.filter(a => a.trigger && a.trigger.kind === 'chapter_node' && Number(a.trigger.chapter) === Number(c.n));
    html += '<div class="chapter ' + (Number(c.n) === cur ? 'cur' : '') + '" data-ch="' + c.n + '">' +
      '<div class="row"><span class="num">第 ' + esc(c.n) + ' 章</span><span class="grow"></span><button class="btn sm ghost" data-del-ch="' + c.n + '" title="删除章节">×</button></div>' +
      '<input type="text" data-ch-field="name" value="' + esc(c.name || '') + '" placeholder="章节名">' +
      '<label class="lbl">章节目标（给生成 Agent 的 generation_brief 默认值）</label><textarea data-ch-field="goal">' + esc(c.goal || '') + '</textarea>' +
      '<div><span class="lbl">解锁人物（拖到下方卡池，或点 × 移除）</span><div class="chip-pool" data-drop-ch="' + c.n + '">' + (c.unlockCharacters || []).map(id => '<span class="chip accent">' + esc(charName(id)) + '<button data-unchar="' + esc(id) + '" data-ch="' + c.n + '">×</button></span>').join('') + '</div></div>' +
      '<div><span class="lbl">解锁设定</span><div class="chip-pool" data-drop-lore-ch="' + c.n + '">' + (c.unlockLore || []).map(id => '<span class="chip">' + esc((st.lore || []).find(e => e.id === id)?.title || id) + '<button data-unlore="' + esc(id) + '" data-ch="' + c.n + '">×</button></span>').join('') + '</div></div>' +
      '<div><span class="lbl">本章节点资产</span><div class="chip-pool">' + (chAssets.map(a => '<span class="chip warn">' + esc(a.title) + '</span>').join('') || '<span class="muted small">把右侧图片拖到这里</span>') + '</div></div>' +
      '</div>';
  }
  html += '</div></div><aside><h3>可拖拽卡池</h3><p>人物：拖到章节里的「解锁人物」框，系统自动生成门控条件（chapter&gt;=n 并绑定该人物全部条目）。</p>';
  for (const ch of chars) html += '<div class="reg-item" draggable="true" data-drag-char="' + esc(ch.id) + '"><div class="grow"><b>' + esc(ch.name) + '</b><small>' + esc(ch.role || '') + '</small></div><span class="chip">' + (ch.id === 'player' ? '玩家' : '人物') + '</span></div>';
  html += '<h3 style="margin-top:14px">故事里的图片资产</h3><p>拖到右侧任一章节卡片 = 该章出现时触发该图（chapter_node）。</p>';
  for (const a of assets) html += '<div class="reg-item" draggable="true" data-drag-asset="' + esc(a.id) + '"><div class="grow"><b>' + esc(a.title) + '</b><small>' + esc((a.trigger && a.trigger.kind) || '') + '</small></div></div>';
  html += '</aside></div>';
  main.innerHTML = html;

  $('#addChapter', main).onclick = () => {
    const n = chapters.reduce((m, c) => Math.max(m, Number(c.n) || 0), 0) + 1;
    st.chapters.push({n, name: '第 ' + n + ' 章', goal: '', unlockCharacters: [], unlockLore: [], unlockLocations: []});
    mutate(); renderStudio();
  };
  $$('[data-del-ch]', main).forEach(b => b.onclick = () => {
    if (!confirm('删除第 ' + b.dataset.delCh + ' 章？')) return;
    st.chapters = st.chapters.filter(c => Number(c.n) !== Number(b.dataset.delCh)); mutate(); renderStudio();
  });
  $$('[data-ch]', main).forEach(el => el.addEventListener('input', e => { if (!e.target.dataset.chField) return; const c = chapterOf(el.dataset.ch); c[e.target.dataset.chField] = e.target.value; mutate(); }));
  $$('[data-unchar]', main).forEach(b => b.onclick = () => { const c = chapterOf(b.dataset.ch); c.unlockCharacters = (c.unlockCharacters || []).filter(x => x !== b.dataset.unchar); mutate(); renderStudio(); });
  $$('[data-unlore]', main).forEach(b => b.onclick = () => { const c = chapterOf(b.dataset.ch); c.unlockLore = (c.unlockLore || []).filter(x => x !== b.dataset.unlore); mutate(); renderStudio(); });

  // drag & drop
  let dragData = null;
  $$('[draggable]', main).forEach(el => {
    el.addEventListener('dragstart', e => {
      dragData = el.dataset.dragChar ? {type: 'char', id: el.dataset.dragChar} : {type: 'asset', id: el.dataset.dragAsset};
      e.dataTransfer.setData('text/plain', JSON.stringify(dragData));
      e.dataTransfer.effectAllowed = 'copy';
    });
  });
  $$('.chapter', main).forEach(card => {
    card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('drop-on'); });
    card.addEventListener('dragleave', () => card.classList.remove('drop-on'));
    card.addEventListener('drop', e => {
      e.preventDefault(); card.classList.remove('drop-on');
      let data = dragData; try { data = JSON.parse(e.dataTransfer.getData('text/plain')) || dragData; } catch (err) {}
      if (!data) return;
      const c = chapterOf(card.dataset.ch);
      if (data.type === 'char') {
        if (data.id === 'player' && Number(c.n) !== 1) { toast('玩家身份默认在第 1 章'); }
        c.unlockCharacters = c.unlockCharacters || [];
        if (!c.unlockCharacters.includes(data.id)) c.unlockCharacters.push(data.id);
        // bound lore entries become unlocked at the same chapter
        c.unlockLore = c.unlockLore || [];
        (state.story.lore || []).forEach(e => { if (e.boundCharacter === data.id && !c.unlockLore.includes(e.id)) c.unlockLore.push(e.id); });
        toast('已排入第 ' + c.n + ' 章解锁：' + charName(data.id));
      } else if (data.type === 'asset') {
        const a = findAsset(data.id); if (!a) return;
        a.trigger = {kind: 'chapter_node', chapter: Number(c.n), scene: ''};
        toast('图片「' + a.title + '」触发节点 → 第 ' + c.n + ' 章');
      }
      mutate(); renderStudio();
    });
  });
}

function findAsset(id) { for (const p of state.story.assetPacks || []) for (const a of p.assets || []) if (a.id === id) return a; return null; }

/* ---------- 设定库（门控世界书） ---------- */
function gateText(g) {
  if (!g || !Object.keys(g).length) return '无门控（公开）';
  if (g.all) return '全部满足：' + g.all.map(gateText).join(' 且 ');
  if (g.any) return '任一满足：' + g.any.map(gateText).join(' 或 ');
  if (g.not) return '非（' + gateText(g.not) + '）';
  if (g.var) return '变量 ' + g.var + ' ' + g.op + ' ' + g.value;
  if (g.unlocked) return '已解锁 ' + g.unlocked;
  if (g.flag) return (g.value === false ? '事件未发生 ' : '事件已发生 ') + g.flag;
  if (g.chapter) return '章节 ≥ ' + g.chapter;
  return JSON.stringify(g);
}
function renderLore(main) {
  const st = state.story; const lore = st.lore || [];
  let html = '<div class="panel-head"><h2>设定库（带门控的世界书）</h2><p>每条设定先过门控条件再进检索池；没过门控的内容生成 Agent 根本拿不到，从源头防剧透。</p><span class="grow"></span><button class="btn sm primary" id="addLore">＋ 设定条目</button></div>';
  if (!lore.length) html += '<div class="empty">还没有设定条目。点右上角新增，或去「导入迁移」导入酒馆世界书。</div>';
  lore.forEach((e, i) => {
    html += '<details class="lore-row" data-lore="' + i + '"><summary><strong class="lore-title">' + esc(e.title || '未命名') + '<small>' + esc(gateText(e.gate)) + (e.boundCharacter ? ' · 绑定人物 ' + esc(charName(e.boundCharacter)) : '') + ' · ' + (e.content || '').length + ' 字</small></strong>' +
      (e.alwaysInject ? '<span class="chip warn">常驻</span>' : '') + '<span class="chip">重要度 ' + esc(e.importance || 1) + '</span><button class="btn sm ghost" data-del-lore="' + i + '">删除</button></summary>' +
      '<div class="mt"><div class="row"><label class="f"><span>标题</span><input type="text" data-lf="title" value="' + esc(e.title || '') + '"></label>' +
      '<label class="f"><span>关键词（逗号分隔，检索加权）</span><input type="text" data-lf="keywords" value="' + esc((e.keywords || []).join('，')) + '"></label>' +
      '<label class="f" style="max-width:90px"><span>重要度</span><input type="number" data-lf="importance" value="' + esc(e.importance || 1) + '"></label>' +
      '<label class="f"><span>绑定人物（未解锁则该条不可用）</span><select data-lf="boundCharacter"><option value="">不绑定</option>' + (st.characters || []).map(c => '<option value="' + esc(c.id) + '"' + (e.boundCharacter === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') + '</select></label></div>' +
      '<label class="f"><span>内容（给生成 Agent 的设定文本）</span><textarea data-lf="content">' + esc(e.content || '') + '</textarea></label>' +
      '<div class="row"><label class="switch"><input type="checkbox" data-lf="alwaysInject"' + (e.alwaysInject ? ' checked' : '') + '> 通过门控后总是注入</label><span class="grow"></span><span class="muted small">门控 JSON（在下方高级里改）</span></div>' +
      '<details><summary class="small muted" style="cursor:pointer;margin-top:8px">高级：门控条件 JSON（all / any / not / var / unlocked / flag）</summary><textarea data-lf="gateJson" class="mono mt">' + esc(JSON.stringify(e.gate || null, null, 1)) + '</textarea><button class="btn sm mt" data-save-gate="' + i + '">应用门控</button> <span class="small muted">例：{"all":[{"var":"chapter","op":">=","value":3},{"not":{"flag":"truth_revealed"}}]}</span></details>' +
      '</div></details>';
  });
  main.innerHTML = html;
  $('#addLore', main).onclick = () => { st.lore.push({id: uid('lore'), title: '新设定', content: '', keywords: [], gate: null, importance: 1, spoilerLevel: 0}); mutate(); renderStudio(); };
  $$('[data-del-lore]', main).forEach(b => b.onclick = e => { e.preventDefault(); st.lore.splice(Number(b.dataset.delLore), 1); mutate(); renderStudio(); });
  $$('[data-lore]', main).forEach(el => {
    const e = lore[Number(el.dataset.lore)];
    el.addEventListener('input', ev => {
      const f = ev.target.dataset.lf; if (!f || f === 'gateJson') return;
      if (f === 'keywords') e.keywords = ev.target.value.split(/[，,]/).map(s => s.trim()).filter(Boolean);
      else if (f === 'importance') e.importance = Number(ev.target.value) || 1;
      else if (f === 'alwaysInject') e.alwaysInject = ev.target.checked;
      else if (f === 'boundCharacter') e.boundCharacter = ev.target.value || undefined;
      else e[f] = ev.target.value;
      mutate();
      const small = el.querySelector('summary small'); if (small) small.textContent = gateText(e.gate);
    });
    el.addEventListener('change', ev => { if (ev.target.tagName === 'SELECT') renderStudio(); });
  });
  $$('[data-save-gate]', main).forEach(b => b.onclick = () => {
    const idx = Number(b.dataset.saveGate); const ta = $('[data-save-gate="' + idx + '"]', main.parentElement) || b.closest('details').querySelector('[data-lf=gateJson]');
    try { const v = JSON.parse(ta.value || 'null'); st.lore[idx].gate = v; mutate(); renderStudio(); toast('门控已更新'); }
    catch (err) { toast('门控 JSON 格式错误：' + err.message); }
  });
}

/* ---------- 图包资产 ---------- */
function renderAssets(main) {
  const st = state.story;
  let html = '<div class="panel-head"><h2>资产触发（图包）</h2><p>图不塞世界书、不塞变量：独立资产库 + 声明式触发，由规则引擎裁决并插入主楼。</p><span class="grow"></span><button class="btn sm" id="addPack">＋ 图包</button><button class="btn sm primary" id="addAsset">＋ 图片资产</button></div>';
  (st.assetPacks || []).forEach((pack, pi) => {
    html += '<div class="card mt"><h3><span>' + esc(pack.name || pack.id) + '</span><span class="chip">' + (pack.assets || []).length + ' 项</span><span class="grow"></span><button class="btn sm ghost" data-del-pack="' + pi + '">删除图包</button></h3>';
    (pack.assets || []).forEach((a, ai) => {
      const t = a.trigger || {};
      html += '<div class="asset-row"><div><div class="thumb" style="' + (a.url ? 'background-image:url(\'' + esc(a.url) + '\')' : '') + '">' + esc(a.type || 'image') + '</div></div><div>' +
        '<div class="row"><label class="f"><span>标题（场景名）</span><input type="text" data-af="title" value="' + esc(a.title || '') + '"></label>' +
        '<label class="f" style="max-width:120px"><span>类型</span><select data-af="type"><option' + (a.type === 'image' ? ' selected' : '') + '>image</option><option' + (a.type === 'video' ? ' selected' : '') + '>video</option><option' + (a.type === 'audio' ? ' selected' : '') + '>audio</option></select></label>' +
        '<label class="f"><span>图片 URL / 资源</span><input type="text" data-af="url" value="' + esc(a.url || '') + '" placeholder="留空则显示占位画面"></label></div>' +
        '<label class="f"><span>画面描述（语义触发与无障碍用）</span><textarea data-af="description" style="min-height:38px">' + esc(a.description || '') + '</textarea></label>' +
        '<div class="row"><label class="f"><span>触发方式</span><select data-af="triggerKind">' + [['chapter_node', '章节节点'], ['keyword', '关键词'], ['event', '事件 flag'], ['state', '状态条件'], ['semantic', '语义匹配（近似）']].map(o => '<option value="' + o[0] + '"' + ((t.kind || 'chapter_node') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
        '<label class="f"><span>插入位置</span><select data-af="placement">' + [['after_text', '正文后'], ['before_text', '正文前']].map(o => '<option value="' + o[0] + '"' + ((a.placement || 'after_text') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></label>' +
        '<label class="f" style="max-width:70px"><span>一次性</span><select data-af="once"><option value="1"' + (a.once !== false ? ' selected' : '') + '>是</option><option value="0"' + (a.once === false ? ' selected' : '') + '>否</option></select></label>' +
        '<label class="switch"><input type="checkbox" data-af="album"' + (a.album ? ' checked' : '') + '> 进相册</label><span class="grow"></span><button class="btn sm ghost" data-del-asset="' + pi + ',' + ai + '">删除</button></div>' +
        '<div class="row mt">' + triggerField(a, t, pi, ai) + '<label class="f"><span>额外门控（可选）</span><input type="text" data-af="gate" value="' + esc(a.gate ? JSON.stringify(a.gate) : '') + '" placeholder=\'如 {"unlocked":"character:trader"}\'></label></div>' +
        '</div></div>';
    });
    html += '</div>';
  });
  if (!(st.assetPacks || []).length) html += '<div class="empty">还没有图包资产。点「＋ 图片资产」新建。</div>';
  main.innerHTML = html;

  $('#addPack', main).onclick = () => { st.assetPacks.push({id: uid('pack'), name: '新图包', assets: []}); mutate(); renderStudio(); };
  $('#addAsset', main).onclick = () => {
    if (!st.assetPacks.length) st.assetPacks.push({id: uid('pack'), name: '默认图包', assets: []});
    st.assetPacks[0].assets.push({id: uid('asset'), type: 'image', title: '新场景图', url: '', description: '', trigger: {kind: 'keyword', keywords: []}, placement: 'after_text', once: true, album: true});
    mutate(); renderStudio();
  };
  $$('[data-del-pack]', main).forEach(b => b.onclick = () => { if (confirm('删除整个图包？')) { st.assetPacks.splice(Number(b.dataset.delPack), 1); mutate(); renderStudio(); } });
  $$('[data-del-asset]', main).forEach(b => b.onclick = () => { const [pi, ai] = b.dataset.delAsset.split(',').map(Number); st.assetPacks[pi].assets.splice(ai, 1); mutate(); renderStudio(); });
  $$('[data-af]', main).forEach(el => el.addEventListener('change', () => {
    const row = el.closest('.asset-row'); const all = Array.from(main.querySelectorAll('.asset-row')); const idx = all.indexOf(row);
    let pi = 0, cur = 0; // locate by walking packs
    outer: for (pi = 0; pi < st.assetPacks.length; pi++) { for (cur = 0; cur < st.assetPacks[pi].assets.length; cur++) { if (idx === 0) break outer; idx--; } }
    const a = st.assetPacks[pi].assets[cur]; const f = el.dataset.af;
    if (f === 'triggerKind') { a.trigger = Object.assign({kind: el.value}, emptyTrigger(el.value)); mutate(); renderStudio(); return; }
    if (f === 'once') a.once = el.value === '1';
    else if (f === 'album') a.album = el.checked;
    else if (f === 'gate') { try { a.gate = el.value.trim() ? JSON.parse(el.value) : undefined; } catch (e) { toast('门控 JSON 错误'); return; } }
    else if (f === 'triggerChapter' || f === 'triggerThreshold') a.trigger[f === 'triggerChapter' ? 'chapter' : 'threshold'] = Number(el.value);
    else if (f === 'triggerKeywords') a.trigger.keywords = el.value.split(/[，,]/).map(s => s.trim()).filter(Boolean);
    else if (f === 'triggerEvent') a.trigger.eventId = el.value.trim();
    else if (f === 'triggerScene') a.trigger.scene = el.value.trim();
    else if (f === 'triggerDesc') a.trigger.description = el.value;
    else a[f] = el.value;
    mutate();
  }));
}
function emptyTrigger(kind) {
  if (kind === 'chapter_node') return {chapter: 1, scene: ''};
  if (kind === 'keyword') return {keywords: []};
  if (kind === 'event') return {eventId: ''};
  if (kind === 'state') return {condition: {}};
  return {description: '', threshold: 0.3};
}
function triggerField(a, t, pi, ai) {
  const k = t.kind || 'chapter_node';
  if (k === 'chapter_node') return '<label class="f" style="max-width:110px"><span>章节</span><input type="number" data-af="triggerChapter" value="' + esc(t.chapter || 1) + '"></label><label class="f" style="max-width:160px"><span>场景名（可选）</span><input type="text" data-af="triggerScene" value="' + esc(t.scene || '') + '"></label>';
  if (k === 'keyword') return '<label class="f"><span>触发关键词（逗号分隔）</span><input type="text" data-af="triggerKeywords" value="' + esc((t.keywords || []).join('，')) + '"></label>';
  if (k === 'event') return '<label class="f"><span>事件 flag</span><input type="text" data-af="triggerEvent" value="' + esc(t.eventId || '') + '" placeholder="如 truth_revealed"></label>';
  if (k === 'state') return '<label class="f"><span>状态条件 JSON</span><input type="text" data-af="triggerDesc" value="' + esc(JSON.stringify(t.condition || {})) + '" placeholder=\'{"flag":"night_rain"}\'></label>';
  return '<label class="f"><span>语义描述</span><input type="text" data-af="triggerDesc" value="' + esc(t.description || '') + '"></label><label class="f" style="max-width:90px"><span>阈值</span><input type="number" step="0.05" data-af="triggerThreshold" value="' + esc(t.threshold || 0.3) + '"></label>';
}

/* ---------- 故事状态（变量定义 + 当前存档） ---------- */
function renderStatePanel(main) {
  const st = state.story; const vars = (state.view && state.view.vars) || [];
  let html = '<div class="panel-head"><h2>故事状态（替代 MVU）</h2><p>结构化数据入库，模型只通过工具调用提案、规则校验后落库；可回滚。</p></div>';
  html += '<div class="card"><h3>当前存档状态 <span class="chip accent">第 ' + esc(state.save ? state.save.state.chapter : '-') + ' 章</span><span class="grow"></span></h3><div class="grid3">';
  html += '<div><b class="small">变量（可手动修正）</b>' + vars.map(v => '<div class="row mt"><span style="min-width:76px">' + esc(v.label || v.key) + '</span><input type="number" data-var-edit="' + esc(v.key) + '" value="' + esc(v.value) + '" style="max-width:90px"><span class="muted small">' + esc(v.text) + '</span></div>').join('') + '</div>';
  html += '<div><b class="small">已解锁人物</b><div class="chip-pool mt">' + ((state.save.state.unlocked || {}).characters || []).map(id => '<span class="chip accent">' + esc(charName(id)) + '</span>').join('') + '</div><b class="small" style="display:block;margin-top:8px">事件 flags</b><div class="chip-pool mt">' + (Object.keys(state.save.state.flags || {}).map(k => '<span class="chip ' + (state.save.state.flags[k] ? 'warn' : '') + '">' + esc(k) + '</span>').join('') || '<span class="muted small">尚无</span>') + '</div></div>';
  html += '<div><b class="small">关系</b>' + Object.entries(state.save.state.relationships || {}).filter(([k]) => ((state.save.state.unlocked || {}).characters || []).includes(k)).map(([k, r]) => '<div class="small mt">' + esc(charName(k)) + '：好感 ' + esc(r.affection) + ' / 信任 ' + esc(r.trust) + '</div>').join('') + '</div>';
  html += '</div></div>';
  html += '<div class="panel-head mt"><h2 style="font-size:14px">变量定义</h2><span class="grow"></span><button class="btn sm primary" id="addVar">＋ 变量</button></div>';
  (st.varDefs || []).forEach((d, i) => {
    html += '<div class="card mt" style="padding:9px 11px"><div class="row"><label class="f"><span>key</span><input type="text" data-vf="key" value="' + esc(d.key || '') + '"></label><label class="f"><span>显示名</span><input type="text" data-vf="label" value="' + esc(d.label || '') + '"></label>' +
      '<label class="f" style="max-width:96px"><span>类型</span><select data-vf="type">' + ['number', 'string', 'boolean', 'enum'].map(t => '<option' + ((d.type || 'number') === t ? ' selected' : '') + '>' + t + '</option>').join('') + '</select></label>' +
      '<label class="f" style="max-width:74px"><span>min</span><input type="number" data-vf="min" value="' + esc(d.min ?? 0) + '"></label><label class="f" style="max-width:74px"><span>max</span><input type="number" data-vf="max" value="' + esc(d.max ?? 100) + '"></label>' +
      '<label class="f" style="max-width:74px"><span>初始</span><input type="text" data-vf="initial" value="' + esc(d.initial ?? 0) + '"></label><label class="f"><span>显示格式</span><input type="text" data-vf="format" value="' + esc((d.display || {}).format || '{label} {value}') + '"></label><button class="btn sm ghost" data-del-var="' + i + '">删</button></div></div>';
  });
  html += '<div class="card mt"><h3>变更日志（最近 40 条）</h3><table class="tb"><tr><th>时间</th><th>路径</th><th>操作</th><th>值</th><th>原因</th></tr>' + ((state.save.changeLog || []).slice(-40).reverse().map(c => '<tr><td>' + esc((c.at || '').slice(11, 19)) + '</td><td class="mono">' + esc(c.path) + '</td><td>' + esc(c.op) + '</td><td>' + esc(JSON.stringify(c.value)) + '</td><td>' + esc(c.reason || '') + '</td></tr>').join('')) + '</table></div>';
  main.innerHTML = html;
  $('#addVar', main).onclick = () => { st.varDefs.push({key: 'var_' + (st.varDefs.length + 1), label: '新变量', type: 'number', min: 0, max: 100, initial: 0, display: {inStatusBar: true, format: '{label} {value}'}}); mutate(); renderStudio(); };
  $$('[data-vf]', main).forEach(el => el.addEventListener('change', () => {
    const idx = $$('.card.mt .row', main).indexOf(el.closest('.row')); const d = st.varDefs[idx]; const f = el.dataset.vf;
    if (f === 'format') { d.display = d.display || {}; d.display.format = el.value; }
    else if (f === 'min' || f === 'max') d[f] = Number(el.value);
    else if (f === 'initial') d.initial = (d.type || 'number') === 'number' ? Number(el.value) : el.value;
    else d[f] = el.value;
    mutate();
  }));
  $$('[data-del-var]', main).forEach(b => b.onclick = () => { st.varDefs.splice(Number(b.dataset.delVar), 1); mutate(); renderStudio(); });
  $$('[data-var-edit]', main).forEach(el => el.onchange = async () => {
    try { const d = await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/manual', 'POST', {path: 'vars.' + el.dataset.varEdit, value: Number(el.value)}); await refreshSave(); renderStudio(); toast('已手动修正'); }
    catch (e) { toast(e.message); }
  });
}

/* ---------- 前端组件 ---------- */
function renderComponents(main) {
  const st = state.story; const comps = st.components || [];
  let html = '<div class="panel-head"><h2>前端组件（开场白 / 小手机 / 状态栏）</h2><p>拖用预制组件、改参数即可；高级用户可粘贴 HTML 沙箱（iframe + CSP + 白名单 API）。</p></div>';
  html += '<div class="grid3">';
  state.registry.forEach(r => { html += '<div class="card"><h3>' + esc(r.name) + '</h3><div class="small muted mono">' + esc(r.id) + '</div><div class="mt"><button class="btn sm primary" data-use-comp="' + esc(r.id) + '">用到故事里</button></div></div>'; });
  html += '</div>';
  html += '<div class="panel-head mt"><h2 style="font-size:14px">故事里的组件（' + comps.length + '）</h2><span class="grow"></span><button class="btn sm" id="addSandbox">＋ 新建沙箱组件</button></div>';
  comps.forEach((c, i) => {
    const reg = state.registry.find(r => r.id === c.componentId);
    html += '<div class="card mt comp-card" data-comp-idx="' + i + '"><h3><span>' + esc(c.name || reg && reg.name || c.componentId) + '</span><span class="chip">' + esc(c.kind || reg && reg.kind || '') + '</span><span class="chip accent">' + esc(c.componentId || 'sandbox') + '</span><span class="grow"></span><button class="btn sm ghost" data-preview-comp="' + i + '">预览</button><button class="btn sm ghost" data-del-comp="' + i + '">删除</button></h3>' +
      '<div class="row"><label class="f"><span>组件名</span><input type="text" data-cf="name" value="' + esc(c.name || '') + '"></label><label class="f"><span>标题 props.title</span><input type="text" data-cf="title" value="' + esc((c.props || {}).title || '') + '"></label><label class="f"><span>副标题 props.subtitle</span><input type="text" data-cf="subtitle" value="' + esc((c.props || {}).subtitle || '') + '"></label>' +
      '<label class="f"><span>门控 JSON（何时解锁）</span><input type="text" data-cf="gate" value="' + esc(c.gate ? JSON.stringify(c.gate) : '') + '" placeholder="留空=总是显示"></label></div>' +
      (c.sandboxCode !== undefined ? '<label class="f"><span>沙箱 HTML / CSS / JS（只能用 acquireTwApi 白名单读 state）</span><textarea class="mono" data-cf="sandboxCode" style="min-height:130px">' + esc(c.sandboxCode || '') + '</textarea></label>' : '') +
      '<div class="comp-preview" style="display:none"></div></div>';
  });
  main.innerHTML = html;
  $$('[data-use-comp]', main).forEach(b => b.onclick = () => {
    const r = state.registry.find(x => x.id === b.dataset.useComp); if (!r) return;
    st.components.push({id: uid('comp'), componentId: r.id, name: r.name, kind: r.kind, props: {title: r.name}, gate: null}); mutate(); renderStudio(); toast('已添加「' + r.name + '」');
  });
  $$('[data-del-comp]', main).forEach(b => b.onclick = () => { st.components.splice(Number(b.dataset.delComp), 1); mutate(); renderStudio(); });
  $('#addSandbox', main).onclick = () => { st.components.push({id: uid('comp'), componentId: 'sandbox', name: '沙箱组件', kind: 'phone_app', props: {title: '沙箱组件'}, gate: null, sandboxCode: '<style>body{font:12px sans-serif;padding:12px}</style><div id="x">loading</div>\n<script>window.acquireTwApi(function(api){ function r(){var s=api.getState();document.getElementById("x").textContent="第 "+s.chapter+" 章 "+s.chapterName;} r(); api.on("turn", r); })</script>'}); mutate(); renderStudio(); };
  mountCompPreviews(main);
  // auto-open preview for first phone.mini/opening card to make previews discoverable
  const firstMini = $$('.comp-card', main).find(x => (x.querySelector('[data-preview-comp]') || {}).dataset && state.story.components[Number(x.querySelector('[data-preview-comp]').dataset.previewComp)].componentId === 'phone.mini');
  if (firstMini) { const btn = firstMini.querySelector('[data-preview-comp]'); const box = firstMini.querySelector('.comp-preview'); if (box && btn) { box.style.display = 'block'; box.innerHTML = compPreviewHtml(state.story.components[Number(btn.dataset.previewComp)]); } }
  $$('[data-cf]', main).forEach(el => el.addEventListener('change', () => {
    const card = el.closest('.card'); const idx = $$('#studioMain .card', main).indexOf(card) - state.registry.length;
    const c = st.components[$$('[data-del-comp]', main).map(x => card.contains(x)).indexOf(true)];
    if (!c) return;
    const f = el.dataset.cf;
    if (f === 'title' || f === 'subtitle') { c.props = c.props || {}; c.props[f] = el.value; }
    else if (f === 'gate') { try { c.gate = el.value.trim() ? JSON.parse(el.value) : null; } catch (e) { toast('门控 JSON 错误'); return; } }
    else if (f === 'sandboxCode') c.sandboxCode = el.value;
    else c[f] = el.value;
    mutate();
  }));
}

function compPreviewHtml(c) {
  const title = (c.props || {}).title || c.name || '';
  const sub = (c.props || {}).subtitle || '';
  const v = state.view || {};
  const kind = (state.registry.find(r => r.id === c.componentId) || {}).kind || c.kind || '';
  const av = (name) => '<span class="pav sm">' + esc((name || '?').slice(0, 1)) + '</span>';
  if (c.componentId === 'opening.flashcards' || c.componentId === 'opening.bookshelf') {
    return '<div class="cpv-open"><b>' + esc(title || '开场白') + '</b><span>' + esc(sub) + '</span><div class="cpv-cards">' + (v.characters || []).map(ch => '<div class="cpv-fcard"><b>' + esc(ch.name) + '</b><small>' + esc(ch.role || '') + '</small></div>').join('') + '</div></div>';
  }
  if (c.componentId === 'status.bar') return '<div class="cpv-bar"><span>' + esc(title || '状态') + '</span>' + (v.vars || []).filter(x => x.inStatusBar).map(x => '<span class="cpv-chip">' + esc(x.text) + '</span>').join('') + '</div>';
  if (c.componentId === 'phone.moments') return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '朋友圈') + '</div>' + (v.moments || []).slice(0, 3).map(m => '<div class="cpv-item"><b>' + esc(m.author) + '</b>' + esc(m.text) + '<small>' + esc(m.time || '') + '</small></div>').join('') + '</div>';
  if (c.componentId === 'phone.album') return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '相册') + '</div><div class="cpv-thumbs">' + (v.album || []).slice(0, 6).map(a => '<div class="cpv-thumb" style="' + (a.url ? 'background-image:url(\'' + esc(a.url) + '\')' : '') + '">' + esc(a.title || '') + '</div>').join('') + '</div></div>';
  if (c.componentId === 'phone.chat') { const ids = Object.keys(v.chats || {}).slice(0, 1); return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '聊天') + '</div>' + ids.map(cid => (v.chats[cid] || []).slice(-3).map(m => '<div class="cpv-msg ' + ((m.from === 'player' || m.from === 'me') ? 'me' : '') + '">' + esc(m.text) + '</div>').join('')).join('') + '</div>'; }
  if (c.componentId === 'phone.contacts') return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '通讯录') + '</div>' + (v.contacts || []).map(x => '<div class="cpv-item"><b>' + esc(x.name) + '</b>' + esc(x.role || '') + '</div>').join('') + '</div>';
  if (c.componentId === 'phone.forum') return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '论坛') + '</div>' + (v.forum || []).map(p2 => '<div class="cpv-item"><b>' + esc(p2.title) + '</b>' + esc(p2.body || '') + '</div>').join('') + '</div>';
  if (c.componentId === 'phone.music') return '<div class="cpv-phone"><div class="cpv-ptitle">' + esc(title || '音乐') + '</div><div class="cpv-item"><b>正在播放</b>暂无音源（在「资产触发」接入音频资产）</div></div>';
  if (c.componentId === 'phone.mini') return '<div class="cpv-mini"><div class="cpv-mini-title">小手机 · 废土小手机</div><div class="cpv-mini-phone"><div class="cpv-mini-bg"></div><div class="cpv-mini-status">真实时间 · 🐩 踢球</div><div class="cpv-mini-grid">' + ['微信', '论坛', '相片', '照相机', '电话', '音乐', '派单'].map(n => '<span>' + n + '</span>').join('') + '</div><div class="cpv-mini-ai">AI</div></div><small class="muted">实时预览在「玩家视图」；这里显示占位小手机</small></div>';
  if (c.sandboxCode !== undefined) return '<iframe class="cpv-sandbox" sandbox="allow-scripts" src="sandbox.html" data-preview-sandbox="' + state.story.components.indexOf(c) + '"></iframe>';
  return '<div class="cpv-empty">这个组件暂无内置预览' + (kind ? '（' + esc(kind) + '）' : '') + '</div>';
}
function mountCompPreviews(main) {
  // sandbox previews: send state once loaded
  $$('iframe[data-preview-sandbox]', main).forEach(fr => {
    const idx = Number(fr.dataset.previewSandbox); const c = state.story.components[idx]; if (!c) return;
    const send = () => { try { fr.contentWindow.postMessage({type: 'tw-sandbox-init', code: c.sandboxCode || '', state: sandboxState()}, '*'); } catch (e) {} };
    fr.addEventListener('load', () => setTimeout(send, 150));
  });
  $$('[data-preview-comp]', main).forEach(b => b.onclick = () => {
    const idx = Number(b.dataset.previewComp); const c = state.story.components[idx]; if (!c) return;
    const box = b.closest('.card').querySelector('.comp-preview'); if (!box) return;
    box.innerHTML = compPreviewHtml(c); box.style.display = box.style.display === 'none' ? 'block' : 'none'; if (box.style.display !== 'none') mountCompPreviews({ querySelectorAll: (q) => box.querySelectorAll(q) });
  });
}

/* ---------- 故事配置 ---------- */
function renderConfig(main) {
  const st = state.story; const cfg = st.config || (st.config = {});
  const smp = cfg.sampling || {}; const rules = st.styleRules || (st.styleRules = {bannedWords: []});
  main.innerHTML = '<div class="panel-head"><h2>故事配置（替代旧预设）</h2><p>拼装顺序由固定流水线决定；这里只放文风指令与生成参数，按 Agent 职责分开。</p></div>' +
    '<div class="card"><h3>基础</h3><label class="f"><span>标题</span><input type="text" data-cfg="title" value="' + esc(st.title || '') + '"></label><label class="f"><span>故事前提 premise</span><textarea data-cfg="premise">' + esc(st.premise || '') + '</textarea></label>' +
    '<div class="row"><label class="f" style="max-width:110px"><span>起始章节</span><input type="number" data-cfg="startChapter" value="' + esc(st.startChapter || 1) + '"></label><label class="f"><span>推进关键词（本地模拟用，逗号分隔）</span><input type="text" data-cfg="advanceKeywords" value="' + esc((cfg.advanceKeywords || []).join('，')) + '"></label></div></div>' +
    '<div class="card mt"><h3>生成 Agent · 文风与参数</h3><label class="f"><span>stylePrompt（文风指令，只作用于生成 Agent）</span><textarea data-cfg="stylePrompt">' + esc(cfg.stylePrompt || '') + '</textarea></label>' +
    '<label class="f"><span>禁用词（逗号分隔；规则文风检查）</span><input type="text" data-cfg="bannedWords" value="' + esc((rules.bannedWords || []).join('，')) + '"></label>' +
    '<div class="row"><label class="f"><span>temperature</span><input type="number" step="0.05" data-cfg="temperature" value="' + esc(smp.temperature ?? 0.8) + '"></label><label class="f"><span>max_tokens</span><input type="number" data-cfg="max_tokens" value="' + esc(smp.max_tokens ?? 1400) + '"></label><label class="f"><span>历史回合数</span><input type="number" data-cfg="historyTurns" value="' + esc(cfg.historyTurns ?? 8) + '"></label><label class="f"><span>检索预算（字符）</span><input type="number" data-cfg="budgetChars" value="' + esc((cfg.retrieval || {}).budgetChars ?? 2400) + '"></label><label class="f"><span>记忆摘要间隔（轮）</span><input type="number" data-cfg="memEvery" value="' + esc((cfg.memory || {}).every ?? 4) + '"></label></div>' +
    '<div class="row mt"><label class="switch"><input type="checkbox" data-cfg="modelCheck"' + (rules.modelCheck ? ' checked' : '') + '> 长回复时启用文风模型检查（抽检）</label><label class="switch"><input type="checkbox" data-cfg="polishRewrite"' + (rules.polishRewrite ? ' checked' : '') + '> 允许轻改写（diff 相似度低于阈值则放弃、保留原文）</label></div>' +
    '<div class="row mt"><label class="f" style="max-width:120px"><span>模型检查最小字数</span><input type="number" data-cfg="modelCheckMinChars" value="' + esc(rules.modelCheckMinChars ?? 600) + '"></label><label class="f" style="max-width:120px"><span>轻改写最低相似度</span><input type="number" step="0.02" data-cfg="maxDiff" value="' + esc(rules.maxDiff ?? 0.72) + '"></label></div></div>' +
    '<div class="card mt"><h3>流水线开关（§9.2 省钱版默认：每轮 1 次大模型调用）</h3><div class="row">' +
    '<label class="switch"><input type="checkbox" data-cfg="ragEnabled"' + ((st.pipeline || {}).ragEnabled !== false ? ' checked' : '') + '> 开启 L3 RAG 检索（关掉仍可靠 L0+L1+L2 玩）</label>' +
    '<label class="switch"><input type="checkbox" data-cfg="modelJudge"' + ((st.pipeline || {}).modelJudge ? ' checked' : '') + '> 主 Agent 语义调度（小模型，按需）</label>' +
    '<label class="switch"><input type="checkbox" data-cfg="memoryAsync"' + ((st.pipeline || {}).memoryAsync !== false ? ' checked' : '') + '> 异步记忆摘要</label></div>' +
    '<div class="row mt"><label class="f"><span>生成 Agent 模型（留空=网关默认）</span><input type="text" data-cfg="agentWriter" value="' + esc((st.agentModels || {}).writer || '') + '" placeholder="如 deepseek-chat"></label>' +
    '<label class="f"><span>调度 Agent 模型（小模型）</span><input type="text" data-cfg="agentScheduler" value="' + esc((st.agentModels || {}).scheduler || '') + '" placeholder="可留空"></label>' +
    '<label class="f" style="max-width:130px"><span>上下文 token 预算</span><input type="number" data-cfg="contextTokens" value="' + esc(cfg.contextTokens ?? 8000) + '"></label></div>' +
    '<div class="row mt"><span class="small muted">预算占比 L0/L1/L2/L3/对话/尾部：</span>' + ['L0', 'L1', 'L2', 'L3', 'history', 'tail'].map(k => '<label class="f" style="max-width:62px"><span>' + k + '</span><input type="number" step="0.01" data-cfg="budget_' + k + '" value="' + esc((cfg.budget || {})[k] ?? ({L0: 0.15, L1: 0.10, L2: 0.15, L3: 0.25, history: 0.30, tail: 0.05})[k]) + '"></label>').join('') + '</div></div>' +
    '<div class="card mt"><h3>默认测试网关 <span class="chip">密钥只保存在本机浏览器，不写入故事 JSON</span></h3><div class="row"><label class="f"><span>OpenAI 兼容 Base URL</span><input type="url" id="cfgBase" value="' + esc(state.gateway.baseUrl) + '" placeholder="http://127.0.0.1:8791/v1"></label><label class="f"><span>模型</span><input type="text" id="cfgModel" value="' + esc(state.gateway.model) + '" placeholder="deepseek-flash"></label><label class="f"><span>API Key</span><input type="password" id="cfgKey" value="' + esc(state.gateway.apiKey) + '" placeholder="可留空（本地代理）"></label></div>' +
    '<div class="row mt"><button class="btn primary" id="cfgSave">保存网关</button><button class="btn" id="cfgProbe">测试连通</button><span id="cfgProbeRes" class="small muted"></span></div></div>' +
    '<div class="card mt"><h3>高级：各 Agent 提示词模板</h3><p class="small muted">给高手的逃生口：按职责拆分，而不是一锅预设拼装。留空使用内置默认。</p><label class="f"><span>生成 Agent 追加规则（会加在系统提示末尾）</span><textarea data-cfg="extraWriterRules">' + esc(cfg.extraWriterRules || '') + '</textarea></label></div>';
  $$('[data-cfg]', main).forEach(el => el.addEventListener('change', () => {
    const f = el.dataset.cfg;
    if (f === 'title' || f === 'premise' || f === 'startChapter') st[f] = f === 'startChapter' ? Number(el.value) : el.value;
    else if (f === 'advanceKeywords') cfg.advanceKeywords = el.value.split(/[，,]/).map(s => s.trim()).filter(Boolean);
    else if (f === 'stylePrompt' || f === 'extraWriterRules') cfg[f] = el.value;
    else if (f === 'bannedWords') rules.bannedWords = el.value.split(/[，,]/).map(s => s.trim()).filter(Boolean);
    else if (f === 'temperature' || f === 'max_tokens') { cfg.sampling = cfg.sampling || {}; cfg.sampling[f] = Number(el.value); }
    else if (f === 'historyTurns') cfg.historyTurns = Number(el.value);
    else if (f === 'budgetChars') { cfg.retrieval = cfg.retrieval || {}; cfg.retrieval.budgetChars = Number(el.value); }
    else if (f === 'memEvery') { cfg.memory = cfg.memory || {}; cfg.memory.every = Number(el.value); }
    else if (f === 'modelCheck') rules.modelCheck = el.checked;
    else if (f === 'polishRewrite') rules.polishRewrite = el.checked;
    else if (f === 'modelCheckMinChars') rules.modelCheckMinChars = Number(el.value);
    else if (f === 'maxDiff') rules.maxDiff = Number(el.value);
    else if (f === 'ragEnabled' || f === 'modelJudge' || f === 'memoryAsync') { st.pipeline = st.pipeline || {}; st.pipeline[f] = el.checked; }
    else if (f === 'agentWriter' || f === 'agentScheduler') { st.agentModels = st.agentModels || {}; const k = f === 'agentWriter' ? 'writer' : 'scheduler'; if (el.value.trim()) st.agentModels[k] = el.value.trim(); else delete st.agentModels[k]; }
    else if (f === 'contextTokens') cfg.contextTokens = Number(el.value) || 8000;
    else if (f.startsWith('budget_')) { cfg.budget = cfg.budget || {}; cfg.budget[f.slice(7)] = Number(el.value); }
    mutate();
  }));
  $('#cfgSave', main).onclick = () => { state.gateway = {baseUrl: $('#cfgBase').value.trim(), model: $('#cfgModel').value.trim(), apiKey: $('#cfgKey').value.trim()}; saveJSON('gateway', state.gateway); toast('网关已保存到本机'); };
  $('#cfgProbe', main).onclick = async () => {
    const res = $('#cfgProbeRes'); res.textContent = '测试中…';
    try { const d = await api('/gateway/probe', 'POST', {baseUrl: $('#cfgBase').value.trim(), model: $('#cfgModel').value.trim(), apiKey: $('#cfgKey').value.trim()}); res.textContent = d.ok ? '连通 OK：' + (d.reply || (d.models || []).slice(0, 5).join(', ')) : '失败：' + d.error; }
    catch (e) { res.textContent = '失败：' + e.message; }
  };
}

/* ---------- 架构 Agent ---------- */
function renderArchitect(main) {
  main.innerHTML = '<div class="panel-head"><h2>架构 Agent</h2><p>用一句话描述故事 → 生成可编辑的骨架（章节、人物、设定、变量）；生成后不直接发布，先落成表单让你改。</p></div>' +
    '<div class="card"><label class="f"><span>一句话描述</span><textarea id="archPrompt" style="min-height:90px" placeholder="例如：一个雨夜电台城，女主找失踪的姐姐，三章后遇到黑市线人"></textarea></label><div class="row"><button class="btn primary" id="archGo">生成故事骨架</button><span class="small muted" id="archNote"></span></div><pre class="json mt" id="archOut" style="display:none"></pre></div>';
  $('#archGo', main).onclick = async () => {
    const prompt = $('#archPrompt').value.trim(); if (!prompt) return toast('先写一句描述');
    $('#archNote').textContent = '生成中…';
    try {
      const d = await api('/creatives/architect', 'POST', Object.assign({prompt}, state.gateway));
      const out = $('#archOut'); out.style.display = 'block'; out.textContent = JSON.stringify(d.draft, null, 1);
      $('#archNote').textContent = (d.note || '') + (d.simulated ? '（本地骨架）' : '（模型生成）');
      out.dataset.draft = JSON.stringify(d.draft);
      if (!$('#archApply', main)) { const b = document.createElement('button'); b.id = 'archApply'; b.className = 'btn primary mt'; b.textContent = '应用到当前故事（替换章节/人物/设定）'; b.onclick = () => applyArchitect(JSON.parse(out.dataset.draft)); main.querySelector('.card').append(b); }
    } catch (e) { $('#archNote').textContent = '失败：' + e.message; }
  };
}
function applyArchitect(draft) {
  if (!confirm('用生成的骨架替换当前故事的章节 / 人物 / 设定？此操作不可撤销。')) return;
  const st = state.story;
  if (draft.title) st.title = draft.title;
  if (draft.premise) st.premise = draft.premise;
  if (Array.isArray(draft.chapters)) st.chapters = draft.chapters;
  if (Array.isArray(draft.characters)) st.characters = draft.characters;
  if (Array.isArray(draft.lore)) st.lore = draft.lore;
  if (Array.isArray(draft.varDefs)) st.varDefs = draft.varDefs;
  mutate(); toast('骨架已应用，去「章节轴」继续拖拽解锁'); renderStorySelect(); renderStudio();
}

/* ================================================================== CHAT (试聊) */
const sleep = ms => new Promise(r => setTimeout(r, ms));
function renderChat() {
  const view = $('#view-chat'); if (!view) return;
  const msgs = (state.view && state.view.messages) || [];
  const turns = (state.save && state.save.turns) || [];
  let logHtml = '';
  if (state.logTab === 'scheduler') {
    const entries = (state.logs && state.logs.schedulerLog) || [];
    logHtml = entries.slice().reverse().slice(0, 3).map(e => {
      const t = turns.find(x => x.id === e.turnId);
      return '<div class="kv"><dt>回合</dt><dd>' + esc(t ? t.userText.slice(0, 22) : e.turnId) + '</dd>' + e.schedule.map(s => '<dt>' + esc(s.agent) + '</dt><dd>' + esc(s.mode) + ' · ' + esc(s.note) + '</dd>').join('') + '</div>';
    }).join('') || '<div class="empty">还没有回合</div>';
  } else if (state.logTab === 'retrieval') {
    const entries = (state.logs && state.logs.retrievalLog) || [];
    logHtml = entries.slice().reverse().slice(0, 5).map(e => {
      const t = turns.find(x => x.id === e.turnId);
      return '<div class="kv"><dt>回合</dt><dd>' + esc(t ? t.userText.slice(0, 22) : '') + '</dd><dt>查询</dt><dd class="small">' + esc((t && t.retrieval.queries || []).join(' / ').slice(0, 90)) + '</dd></div>' +
        '<table class="tb"><tr><th>条目</th><th>分数</th><th>选中</th></tr>' + e.log.filter(r => r.id !== '__excluded__').map(r => '<tr><td>' + esc(r.title) + '</td><td>' + esc(r.score) + '</td><td class="' + (r.selected ? 'ok">✓' : 'muted">') + '</td></tr>').join('') + '</table>' +
        (e.log.find(r => r.id === '__excluded__') ? '<div class="small warn mt">' + esc(e.log.find(r => r.id === '__excluded__').title) + '</div>' : '');
    }).join('') || '<div class="empty">还没有检索日志</div>';
  } else if (state.logTab === 'triggers') {
    const entries = (state.logs && state.logs.triggerLog) || [];
    logHtml = entries.slice().reverse().slice(0, 5).map(e => '<table class="tb"><tr><th>资产</th><th>方式</th><th>结果</th></tr>' + e.log.map(r => '<tr><td>' + esc(r.title) + '</td><td>' + esc(r.kind) + '</td><td class="' + (r.matched ? 'ok">' : 'muted">') + esc(r.reason) + '</td></tr>').join('') + '</table>').join('') || '<div class="empty">还没有触发日志</div>';
  } else if (state.logTab === 'validation') {
    const last = turns[turns.length - 1];
    logHtml = last ? '<div class="small muted">上一回合校验（' + esc(last.at || '') + '）</div><div class="kv mt"><dt>接受</dt><dd>' + ((last.validation.accepted || []).map(c => esc(c.path + ' ' + c.op + ' ' + JSON.stringify(c.value))).join('<br>') || '无') + '</dd><dt>拒绝</dt><dd class="bad">' + ((last.validation.rejected || []).map(c => esc(c.reason + ' (' + c.change.path + ')')).join('<br>') || '无') + '</dd><dt>泄露告警</dt><dd class="' + ((last.validation.leaks || []).length ? 'warn' : 'ok') + '">' + ((last.validation.leaks || []).join('、') || '无') + '</dd><dt>文风问题</dt><dd>' + ((last.styleIssues || []).join('；') || '无') + '</dd></div>' : '<div class="empty">还没有回合</div>';
  } else if (state.logTab === 'budget') {
    const b = (state.logs && state.logs.budget) || {};
    const last = turns[turns.length - 1];
    const asm = last && last.assemble;
    const tb = last && last.toolBudget;
    const ms = (state.logs && state.logs.memoryStruct) || {};
    let asmHtml = '';
    if (asm) {
      const rows = [['L0', '常驻核心（永不砍）'], ['L1', '结构化状态（永不砍）'], ['L2', '滚动摘要'], ['L3', 'RAG 检索（先砍）'], ['history', '近期对话原文'], ['tail', '尾部文风/门控']];
      asmHtml = '<div class="small muted mt">上一轮 Assemble 分层（总预算 ' + esc(asm.totalBudget) + ' tokens）</div><table class="tb"><tr><th>层</th><th>tokens</th><th>预算占比</th></tr>' + rows.map(([k, name]) => '<tr><td>' + name + '</td><td>' + esc((asm[k] || {}).tokens ?? 0) + '</td><td>' + esc(Math.round(((asm[k] || {}).share || 0) * 100)) + '%</td></tr>').join('') + '</table>' +
        ((asm.truncated || []).length ? '<div class="small warn mt">截断：' + esc(asm.truncated.join('；')) + '</div>' : '') +
        (tb ? '<div class="small mt ' + (tb.withinCap ? 'ok' : 'warn') + '">工具返回预算：' + esc(tb.tokens) + ' / ' + esc(tb.cap) + ' tokens（占上下文 ' + esc(tb.pct) + '%' + (tb.withinCap ? '' : '，超 30% 上限') + '）· 完整 detail 只在日志</div>' : '');
    }
    logHtml = '<div class="kv"><dt>网关调用累计</dt><dd>' + esc(b.gatewayCalls || 0) + ' 次（上一轮 ' + esc(b.lastTurnCalls ?? 0) + ' 次）</dd><dt>L2 全局摘要</dt><dd class="small">' + esc(ms.globalSummary || state.logs?.memory || '（尚无）') + '</dd><dt>L2 章节摘要</dt><dd class="small">' + esc((ms.chapterSummaries || []).slice(-3).map(c => '第' + c.chapter + '章：' + c.summary).join(' / ') || '（尚无）') + '</dd><dt>未回收伏笔</dt><dd class="small">' + esc((ms.openPromises || []).join('、') || '无') + '</dd><dt>待处理失败</dt><dd class="small bad">' + (state.logs && state.logs.pending ? esc(state.logs.pending.error) : '无') + '</dd></div>' + asmHtml;
  } else if (state.logTab === 'assemble') {
    const last = turns[turns.length - 1];
    logHtml = '<div class="small muted">上一轮实际送入 Assemble 的分层内容（固定层序：L0 → L1 → L2 → L3 → 对话原文 → 玩家输入 → 尾部指令）</div>';
    const dump = last && last.generation && last.generation.messages;
    if (dump && dump.length) dump.forEach(m => { logHtml += '<div class="small mono mt" style="font-weight:600">[' + esc(m.role) + ']</div><pre class="json">' + esc(String(m.content).slice(0, 1600)) + '</pre>'; });
    else logHtml += '<div class="empty">还没有真实生成回合（本地模拟不组装消息）</div>';
  }

  view.innerHTML =
    '<div class="chat-col"><div class="col-head"><strong>试聊</strong><span class="chip accent">第 ' + esc(state.save.state.chapter) + ' 章 ' + esc(chapterOf(state.save.state.chapter)?.name || '') + '</span><span class="grow"></span><button class="btn sm ghost" id="resetSave">新存档</button></div>' +
    '<div class="probar" id="proBar">' + proBarHtml() + '</div>' +
    '<div class="scroll" id="chatScroll"><div class="turn-meta">第 1 章开场已解锁：' + esc(((state.view && state.view.characters) || []).map(c => c.name).join('、')) + '。发一句话推进剧情；状态由规则引擎校验落库。</div>' +
    msgs.map(m => {
      if (m.kind === 'wxgame') return '<div class="sysbubble">🎲 ' + esc(m.text || '') + '</div>';
      if (m.kind === 'asset') return '<div class="asset-card"><div class="pic" style="' + (m.url ? 'background-image:url(\'' + esc(m.url) + '\')' : '') + '">' + (m.url ? '' : '〔' + esc(m.type || 'image') + ' · ' + esc(m.title) + '〕') + '</div><div class="cap">📎 ' + esc(m.title) + ' · ' + esc(m.placement === 'before_text' ? '正文前' : '正文后') + (m.caption ? ' — ' + esc(m.caption) : '') + '</div></div>';
      const turn = turns.find(t => t.id === m.turnId);
      if (m.role === 'user') return '<div class="msg user"><div class="who">玩家</div><div class="bubble">' + esc(m.text) + '</div></div>';
      return '<div class="msg ai"><div class="who">生成 Agent' + (turn && turn.generation && turn.generation.simulated ? ' · 本地模拟' : '') + '</div><div class="bubble">' + esc(m.text) + '</div></div>' +
        (turn ? '<div class="turn-tools"><button class="btn sm ghost" data-regen="' + esc(turn.id) + '">↻ 重 roll（回滚后重来）</button><button class="btn sm ghost" data-rollback="' + esc(turn.id) + '">⤺ 回滚到此回合前</button></div><div class="turn-meta">本章已解锁：' + esc(((state.view && state.view.characters) || []).map(c => c.name).join('、')) + ' · 检索命中：' + esc((turn.retrieval.selected || []).join('、') || '无') + ' · 资产触发：' + esc((turn.assets || []).map(a => a.title).join('、') || '无') + ((turn.followups || []).length ? ' · AI 预约：' + esc(turn.followups.map(f => f.ok ? (f.characterId + ' ' + Math.round(f.afterMinutes) + '分后') : (f.characterId + ' 拒:' + f.reason)).join('、')) : '') + '</div>' : '');
    }).join('') + '</div>' +
    '<div class="compose"><textarea id="chatInput" placeholder="输入你的行动或对白（Ctrl/⌘ + Enter 发送）"></textarea><div class="row"><span class="small muted">用「下一章」等推进词会由本地模拟提案章节；真实模型通过 propose_state_change 工具提案。</span><span class="grow"></span><button class="btn primary" id="chatSend"' + (state.busy ? ' disabled' : '') + '>发送</button></div></div></div>' +
    '<div class="side-col"><div class="col-head"><strong>流水线日志</strong><span class="chip">本轮调用 ' + esc((state.logs && state.logs.budget && state.logs.budget.gatewayCalls) || 0) + ' 次</span></div>' +
    '<div class="logtabs">' + [['scheduler', '调度单'], ['retrieval', '检索'], ['triggers', '资产触发'], ['validation', '校验'], ['budget', '成本/记忆'], ['assemble', '原文']].map(t => '<button data-log="' + t[0] + '" class="' + (state.logTab === t[0] ? 'on' : '') + '">' + t[1] + '</button>').join('') + '</div><div class="logbox">' + logHtml + '</div></div>';

  const sc = $('#chatScroll'); if (sc) sc.scrollTop = sc.scrollHeight;
  bindProBar(view);
  /* gateway config moved to 设置 → 网关 */
  $('#resetSave').onclick = async () => {
    if (!confirm('新建一个存档？当前进度会保留在旧存档中。')) return;
    const d = await api('/stories/' + state.storyId + '/saves', 'POST', {});
    state.saveId = d.save.id; localStorage.setItem(LS_KEY + 'save:' + state.storyId, state.saveId); await refreshSave(); renderAll(); toast('新存档已创建');
  };
  $$('[data-log]', view).forEach(b => b.onclick = () => { state.logTab = b.dataset.log; renderChat(); });
  $$('[data-rollback]', view).forEach(b => b.onclick = async () => { try { await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/rollback', 'POST', {turnId: b.dataset.rollback}); await refreshSave(); renderAll(); toast('已回滚'); } catch (e) { toast(e.message); } });
  $$('[data-regen]', view).forEach(b => b.onclick = async () => { if (state.busy) return; await runRegenerate(b.dataset.regen); });
  const send = () => sendMessage();
  $('#chatSend').onclick = send;
  $('#chatInput').onkeydown = e => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') send(); };
}

async function sendMessage() {
  const input = $('#chatInput'); const text = (input && input.value || '').trim();
  if (!text || state.busy) return;
  state.busy = true; setSaved('生成中…', true);
  try {
    const base = '/stories/' + encodeURIComponent(state.storyId) + '/saves/' + encodeURIComponent(state.saveId);
    const payload = Object.assign({message: text, gateway: state.gateway}, {});
    const d = await api(base + '/turn', 'POST', payload);
    await refreshSave(); state.busy = false; setSaved('已保存 ' + new Date().toLocaleTimeString().slice(0, 5));
    renderChat();
    if (d.simulated) toast('本轮为本地模拟（未配置网关）');
    // operationally: stream the freshly added assistant bubble by revealing characters progressively
    await revealLastAssistant(d.turn);
    setTimeout(() => refreshMemory(base), 350);
  } catch (e) {
    state.busy = false; setSaved('失败', false); toast('生成失败：' + e.message);
    renderChat();
  }
}

async function revealLastAssistant(turn) {
  const bubbles = $$('#chatScroll .msg.ai .bubble'); const el = bubbles[bubbles.length - 1];
  if (!el || !turn || !turn.text) return;
  const full = turn.text; el.textContent = '';
  for (let i = 0; i < full.length; i += 6) { el.textContent = full.slice(0, i + 6); await sleep(8); }
  el.textContent = full;
}

async function refreshMemory(base) {
  try { const l = await api(base + '/logs'); state.logs = l; if (state.tab === 'chat') { const lb = $('#view-chat .logbox'); if (lb && state.logTab === 'budget') renderChat(); } } catch (e) {}
}

async function runRegenerate(turnId) {
  state.busy = true; setSaved('重 roll 中…', true); renderChat();
  try {
    const base = '/stories/' + encodeURIComponent(state.storyId) + '/saves/' + encodeURIComponent(state.saveId);
    const d = await api(base + '/regenerate', 'POST', {turnId, payload: {gateway: state.gateway}});
    await refreshSave(); state.busy = false; setSaved('已保存 ' + new Date().toLocaleTimeString().slice(0, 5)); renderChat(); toast('已回滚并重新生成');
  } catch (e) { state.busy = false; setSaved('失败', false); toast('重 roll 失败：' + e.message); renderChat(); }
}

/* ---------------- proactive bar（§15 主动消息：后端调度；页面开着时每 15s 轮询） ---------------- */
function proChars() { return ((state.view && state.view.characters) || []).map(c => c); }
function proBarHtml() {
  const v = state.view || {}; const chars = proChars();
  const jobs = (v.proactiveJobs || []).map(j => '<span class="pj" title="到期由后端 worker 生成并落库">⏰ ' + esc((chars.find(c => c.id === j.characterId) || {}).name || j.characterId || '任意角色') + ' @ ' + esc((j.fireAtIso || '').slice(11, 16)) + '</span>').join('');
  const log = (v.proactive || []).slice(-3).reverse().map(x => '<span class="pl ' + (x.simulated ? 'sim' : '') + '">✓ ' + esc((chars.find(c => c.id === x.characterId) || {}).name || x.characterId) + ' ' + esc((x.at || '').slice(11, 16)) + (x.simulated ? ' 模拟' : '') + '</span>').join('');
  const unread = Number(v.unreadProactive || 0);
  return '<span class="ptitle">主动消息' + (unread ? ' <b class="reddot">' + unread + '</b>' : '') + '</span>' +
    '<select id="proChar">' + (chars.map(c => '<option value="' + esc(c.id) + '">' + esc(c.name) + '</option>').join('') || '<option value="">（无已解锁人物）</option>') + '</select>' +
    '<input id="proMin" type="number" min="1" max="1440" value="60" title="多少分钟后"><span class="small">分后</span>' +
    '<input id="proBrief" type="text" placeholder="消息方向（可空，如：半夜发条广播残句）" value="">' +
    '<button class="btn sm" id="proSched">预约</button>' +
    '<button class="btn sm" id="proNow">立即发（模拟触发）</button>' +
    '<span class="pjlist">' + jobs + log + '</span>';
}
function bindProBar(view) {
  const sched = $('#proSched', view), now = $('#proNow', view);
  if (sched) sched.onclick = async () => {
    const cid = $('#proChar', view).value; if (!cid) return toast('先解锁一个人物');
    const mins = Number($('#proMin', view).value) || 60; const brief = $('#proBrief', view).value.trim();
    try {
      const d = await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/proactive/schedule', 'POST', {afterMinutes: mins, characterId: cid, channel: 'phone', brief, dedupeKey: cid + '-' + mins + '-' + Date.now()});
      await refreshSave(); renderChat(); toast('已预约：' + (d.job.fireAtIso || '').slice(5, 16) + '（到点后端自动发）');
    } catch (e) { toast('预约失败：' + e.message); }
  };
  if (now) now.onclick = async () => {
    const cid = $('#proChar', view).value; if (!cid) return toast('先解锁一个人物');
    const brief = $('#proBrief', view).value.trim();
    setSaved('主动消息生成中…', true); now.disabled = true;
    try {
      const d = await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/proactive/fire', 'POST', {characterId: cid, brief, force: true, gateway: state.gateway});
      await refreshSave(); setSaved('已保存 ' + new Date().toLocaleTimeString().slice(0, 5)); renderChat();
      toast(d.skipped ? ('未发送：' + d.skipped) : ('已落库（' + (d.simulated ? '本地模拟' : '真实模型') + '）'));
    } catch (e) { setSaved('失败', false); toast('发送失败：' + e.message); }
  };
}

/* ================================================================== PLAYER VIEW */
function renderPlayer() {
  const view = $('#view-player'); if (!view || !state.view) return;
  const v = state.view;
  let html = '<div class="player"><div class="player-head"><h2>' + esc(v.storyTitle) + '</h2><span class="chip accent">第 ' + esc(v.chapter) + ' 章 ' + esc(v.chapterName || '') + '</span><span class="chip">' + esc(v.messages.length) + ' 条消息</span></div>';
  const openings = (v.openings || []).filter(o => o.unlocked);
  for (const o of openings) {
    html += '<div class="opening" style="margin-bottom:12px"><h3>' + esc(o.props.title || o.title) + '</h3><p>' + esc(o.props.subtitle || '') + '</p>' + (o.props.text ? '<p>' + esc(String(o.props.text).slice(0, 280)) + '</p>' : '') +
      '<div class="cards">' + v.characters.map(c => '<div class="fcard"><small>' + esc(c.role || '') + '</small><b>' + esc(c.name) + '</b><small>' + esc((c.personality || c.bio || '').slice(0, 36)) + '</small></div>').join('') + '</div></div>';
  }
  html += '<div class="storylog"><div class="small muted" style="margin-bottom:4px">主楼（按回合：正文 + 图包资产插入）</div>';
  v.messages.forEach(m => {
    if (m.kind === 'wxgame') html += '<div class="sysbubble">🎲 ' + esc(m.text || '') + '</div>';
    else if (m.kind === 'text') html += '<div class="sline ' + (m.role === 'user' ? 'u' : '') + '">' + (m.role === 'user' ? '▸ 你：' : '') + esc(m.text) + '</div>';
    else if (m.kind === 'asset') html += '<div class="asset-card"><div class="pic" style="' + (m.url ? 'background-image:url(\'' + esc(m.url) + '\')' : '') + '">' + (m.url ? '' : '〔图包资产 · ' + esc(m.title) + '〕') + '</div><div class="cap">' + esc(m.title) + (m.caption ? ' — ' + esc(m.caption) : '') + '</div></div>';
  });
  if (!v.messages.length) html += '<div class="empty">还没有对话。去「试聊」发送第一句。</div>';
  html += '</div>';

  // phone
  const comps = (v.components || []).filter(c => c.unlocked);
  const sandboxes = comps.filter(c => c.sandboxCode);
  const builtin = comps.filter(c => !c.sandboxCode);
  // 小手机（miniphone-final-package）内置组件：整屏粉白格子 + 状态栏小狗踢球 + 7 个 App + AI 悬浮按钮
  const useMini = comps.some(c => c.componentId === 'phone.mini' || c.componentId === 'phone.miniphone');
  if (useMini) {
    html += '<div class="mini-wrap"><div class="mini-left"><div id="miniPhoneHost"></div><div class="small muted" style="text-align:center;margin-top:6px">小手机 · 拖动右下角女孩可移动，点她打开 AI；点任意 App 图标上方会弹出圣诞角标</div></div><div class="components-col" id="sandboxMount"></div></div>';
  } else {
    html += '<div class="phone-wrap"><div><div class="phone"><div class="top"><span>21:10</span><span>▮▮▮ ⌁</span></div><div class="title">小手机</div><div class="body" id="phoneBody"></div><div class="nav" id="phoneNav"></div></div></div><div class="components-col" id="sandboxMount"></div></div>';
  }
  html += '</div>';
  view.innerHTML = html;
  if (useMini && window.PhoneShell) {
    const host = $('#miniPhoneHost');
    state.miniPhone = PhoneShell.mount(host, {
      view: Object.assign({}, v, {flags: (state.save && state.save.state && Object.keys(state.save.state.flags || {}).filter(k => state.save.state.flags[k])) || []}),
      onAi: () => { switchTab('chat'); const inp = $('#chatInput'); if (inp) { inp.focus(); inp.placeholder = '跟 AI 说你想做什么（例如：帮我把这段剧情写下去）'; } toast('已切到试聊，和 AI 对话'); },
      onEvent: (ev) => toast('小手机事件：' + ev.kind + (ev.text ? ' · ' + ev.text : '')),
      onPlay: async (payload) => { try { const d = await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/wxgame/play', 'POST', Object.assign({gateway: state.gateway}, payload)); return d; } catch (e) { return {}; } },
      onSettle: async (payload) => { try { const d = await api('/stories/' + state.storyId + '/saves/' + state.saveId + '/wxgame/settle', 'POST', payload); await refreshSave(); const host = $('#miniPhoneHost'); if (host && state.miniPhone && state.miniPhone.el) { const v = Object.assign({}, state.view, {chats: Object.assign({}, state.view.chats)}); state.miniPhone.update(v); } return d; } catch (e) { return {}; } },
    });
  }
  if (useMini) { if (!comps.some(c => c.sandboxCode)) return; }
  // phone apps from component registry present in story
  const apps = [];
  if (builtin.some(c => c.componentId === 'phone.moments')) apps.push({key: 'moments', label: '朋友圈'});
  if (builtin.some(c => c.componentId === 'phone.album')) apps.push({key: 'album', label: '相册'});
  if (builtin.some(c => c.componentId === 'phone.chat')) apps.push({key: 'chat', label: '聊天'});
  if (builtin.some(c => c.componentId === 'phone.contacts')) apps.push({key: 'contacts', label: '通讯录'});
  if (builtin.some(c => c.componentId === 'phone.forum')) apps.push({key: 'forum', label: '论坛'});
  if (builtin.some(c => c.componentId === 'status.bar')) apps.push({key: 'status', label: '状态'});
  const nav = $('#phoneNav'); const body = $('#phoneBody'); if (!nav || !body) { mountSandboxes(); return; }
  const drawApp = key => {
    if (key === 'moments') body.innerHTML = v.moments.map(m => '<div class="moment"><b>' + esc(m.author) + '</b>' + esc(m.text) + '<br><small>' + esc(m.time || '') + '</small></div>').join('') || '<div class="empty">暂无动态</div>';
    else if (key === 'album') body.innerHTML = v.album.length ? '<div class="album-grid">' + v.album.map(a => '<div class="pic" style="' + (a.url ? 'background-image:url(\'' + esc(a.url) + '\')' : '') + '">' + esc(a.title) + '</div>').join('') + '</div>' : '<div class="empty">相册里还没有已解锁的照片（CG 触发后出现）</div>';
    else if (key === 'chat') { const cids = Object.keys(v.chats || {}); body.innerHTML = cids.map(cid => '<div class="small" style="margin:4px 0 2px"><b>' + esc(charName(cid)) + '</b></div>' + (v.chats[cid] || []).map(m => '<div class="chatb ' + (m.from === 'player' || m.from === 'me' ? 'me' : '') + '"><span>' + esc(m.text) + '</span></div>').join('')).join('') || '<div class="empty">暂无可聊天的联系人</div>'; }
    else if (key === 'contacts') body.innerHTML = v.contacts.map(c => '<div class="moment"><b>' + esc(c.name) + '</b><small>' + esc(c.role || '') + '</small></div>').join('') || '<div class="empty">暂无联系人</div>';
    else if (key === 'forum') body.innerHTML = v.forum.map(p => '<div class="mail"><b>' + esc(p.title) + '</b><br>' + esc(p.body) + '<br><small>' + esc(p.author || '匿名') + '</small></div>').join('') || '<div class="empty">论坛暂无帖子</div>';
    else if (key === 'status') body.innerHTML = v.vars.filter(x => x.inStatusBar).map(x => '<div class="moment">' + esc(x.text) + '</div>').join('') || '<div class="empty">状态栏为空</div>';
    $$('button', nav).forEach(b => b.classList.toggle('on', b.dataset.app === key));
  };
  nav.innerHTML = apps.map(a => '<button data-app="' + a.key + '">' + a.label + '</button>').join('');
  $$('button', nav).forEach(b => b.onclick = () => drawApp(b.dataset.app));
  if (apps.length) drawApp(apps[0].key); else body.innerHTML = '<div class="empty">故事里还没有添加小手机组件</div>';

  mountSandboxes();
  function mountSandboxes() {
  const mount = $('#sandboxMount'); if (!mount) return;
  sandboxes.forEach(c => {
    const card = document.createElement('div'); card.className = 'compcard';
    card.innerHTML = '<h4>' + esc(c.props.title || c.name) + ' · 沙箱组件</h4>';
    const frame = document.createElement('iframe'); frame.setAttribute('sandbox', 'allow-scripts'); frame.style.height = '220px'; frame.src = 'sandbox.html';
    card.appendChild(frame); mount.appendChild(card);
    const sendState = () => frame.contentWindow && frame.contentWindow.postMessage({type: 'tw-sandbox-init', code: c.sandboxCode, state: sandboxState()}, '*');
    frame.onload = () => setTimeout(sendState, 120);
    frame.addEventListener('load', () => { frame.dataset.ready = '1'; });
  });
  }
}
function sandboxState() {
  const v = state.view || {};
  return {chapter: v.chapter, chapterName: v.chapterName, scene: v.scene, vars: v.vars || [], characters: v.characters || [], album: v.album || []};
}

/* ================================================================== IMPORT / MIGRATE */
function renderImport() {
  const view = $('#view-import');
  view.innerHTML = '<div class="import-grid"><div class="card"><h3>导入酒馆资料 → 迁移预览</h3><p class="small muted" style="line-height:1.6">粘贴角色卡 JSON / PNG 里的 JSON、世界书 JSON、预设 JSON、正则 JSON。能自动的自动迁移，不能的写进迁移报告，绝不静默丢设定。</p>' +
    '<label class="f"><span>类型（自动识别）</span><select id="impKind"><option value="auto">自动识别</option><option value="card">角色卡</option><option value="worldbook">世界书</option><option value="preset">预设</option><option value="regex">正则</option></select></label>' +
    '<label class="f"><span>资料名（写进迁移报告）</span><input type="text" id="impName" value="粘贴资料.json"></label>' +
    '<label class="f"><span>内容（JSON）</span><textarea id="impContent" placeholder=\'{"spec":"chara_card_v2","data":{"name":"...","description":"...","character_book":{"entries":[...]}}}\'></textarea></label>' +
    '<div class="row"><button class="btn primary" id="impPreview">生成迁移预览</button><span class="small muted" id="impStatus"></span></div></div>' +
    '<div class="card"><h3>迁移报告与草稿</h3><div id="impReport"><div class="empty">先粘贴资料并点「生成迁移预览」</div></div></div></div>';

  $('#impPreview', view).onclick = async () => {
    const content = $('#impContent').value.trim(); if (!content) return toast('先粘贴 JSON 内容');
    $('#impStatus').textContent = '解析中…';
    try {
      const d = await api('/import/migrate/preview', 'POST', {kind: $('#impKind').value, name: $('#impName').value || '粘贴资料', content});
      renderMigration(d);
      $('#impStatus').textContent = '识别为：' + d.kind;
    } catch (e) { $('#impStatus').textContent = '失败：' + e.message; }
  };
}
function renderMigration(d) {
  const box = $('#impReport'); const draft = d.draft || {};
  let html = '<ul class="report small">' + (d.report || []).map(r => '<li><b>' + esc(r.source) + '</b><br><span class="ok">自动：</span>' + esc(r.auto) + '<br><span class="warn">需人工：</span>' + esc(r.manual) + '</li>').join('') + '</ul>';
  const parts = [['人物', draft.characters], ['设定条目', draft.lore], ['变量定义', draft.varDefs], ['组件', draft.components], ['配置', draft.config && Object.keys(draft.config).length ? draft.config : null]];
  html += '<details><summary class="small" style="cursor:pointer">查看草稿内容</summary><pre class="json mt">' + esc(JSON.stringify(parts.reduce((o, [k, v]) => { if (v) o[k] = v; return o; }, {}), null, 1)) + '</pre></details>';
  html += '<div class="mt"><button class="btn primary" id="impApply">应用到当前故事（追加）</button> <span class="small muted">不会覆盖已有设定；同 id 自动改名。</span></div>';
  box.innerHTML = html;
  $('#impApply').onclick = async () => {
    try { const r = await api('/stories/' + state.storyId + '/import/apply', 'POST', {draft, report: d.report}); state.story = r.story; renderImport(); toast('已应用迁移'); }
    catch (e) { toast('应用失败：' + e.message); }
  };
}

/* go */
boot();
