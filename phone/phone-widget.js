/* 小手机（miniphone-final-package）——工作台内置前端组件：一组可嵌入的「组件 App」
 *
 * 设计基准 1008 × 2224（9:19.5）；真实渲染用 CSS 变量 --u 等比缩放（1u = 屏宽/1008）。
 * 组装：PhoneShell.mount(el, options) → 渲染整屏（背景 + 状态栏 + App 图标网格 + AI 悬浮按钮 + 圣诞角标）
 * 状态数据来自工作台 /api/stories/:id/saves/:sid/view（只含已解锁内容）：
 *   view.moments / view.forum / view.album / view.chats / view.contacts / view.vars / view.chapter
 * 每个 App 打开后在屏内展示对应面板；点 AI 女孩 = 打开 AI 对话（触发宿主回调）。
 */
'use strict';

(function (global) {
  const BASE = '/phone/';
  const APPS = [
    {id: 'wechat', name: '微信', icon: 'icons/wechat.png', kind: 'chat'},
    {id: 'forum', name: '论坛', icon: 'icons/forum.png', kind: 'forum'},
    {id: 'photos', name: '相片', icon: 'icons/photos.png', kind: 'album'},
    {id: 'camera', name: '照相机', icon: 'icons/camera.png', kind: 'camera'},
    {id: 'phone', name: '电话', icon: 'icons/phone.png', kind: 'contacts'},
    {id: 'music', name: '音乐', icon: 'icons/music.png', kind: 'music'},
    {id: 'dispatch', name: '派单', icon: 'icons/dispatch.png', kind: 'dispatch'},
  ];
  const XMAS = [
    ['santa-hat.png', '圣诞帽'], ['tree.png', '圣诞树'], ['candy.png', '糖果'], ['stocking.png', '圣诞袜'], ['snowman.png', '雪人'], ['gift.png', '礼物'],
  ];

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])); }
  function pick(arr, rnd) { return arr[Math.floor((rnd == null ? Math.random() : rnd) * arr.length) % arr.length]; }

  /* 手机组件 CSS：全部尺寸以「基准 1008 宽」的 u 为单位 */
  const STYLE_ID = 'tw-phone-widget-style';
  const CSS = `
.twp-host{container-type:inline-size;width:100%}
.twp-screen{position:relative;width:100%;aspect-ratio:1008/2224;max-width:100%;overflow:hidden;border-radius:0;background:#f6e8ec;--u:calc(100cqw / 1008);font-family:-apple-system,"PingFang SC","Noto Sans SC",sans-serif;color:#8a6a72;user-select:none}
.twp-screen *{box-sizing:border-box}
.twp-bg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0}
.twp-status{position:absolute;left:0;right:0;top:calc(18 * var(--u));height:calc(96 * var(--u));z-index:3;display:flex;align-items:center;justify-content:space-between;padding:0 calc(36 * var(--u));pointer-events:none}
.twp-time{font-size:calc(26 * var(--u));font-weight:700;letter-spacing:.02em;color:#7d5d66}
.twp-dog{position:relative;width:calc(236 * var(--u));height:calc(152 * var(--u));margin-top:calc(-24 * var(--u))}
.twp-dog .twp-dog-img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;transform-origin:50% 100%;animation:twp-bob 1.6s ease-in-out infinite}
.twp-dog .twp-ball{position:absolute;left:64.9%;top:61.9%;width:25.6%;height:33.6%;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffffff 0%,#f1f1f1 42%,#c9c9c9 100%);box-shadow:inset 0 0 calc(3 * var(--u)) rgba(0,0,0,.16),0 calc(2 * var(--u)) calc(4 * var(--u)) rgba(0,0,0,.18);animation:twp-ball 1.2s linear infinite;opacity:.92}
.twp-ball i{position:absolute;left:50%;top:50%;width:30%;height:30%;margin:-15% 0 0 -15%;border-radius:50%;background:#8f9399;opacity:.75}
.twp-ball:before,.twp-ball:after{content:"";position:absolute;left:50%;top:50%;width:22%;height:22%;margin:-11% 0 0 -11%;border-radius:50%;background:#8f9399;transform:translate(-50%,-50%) rotate(0) translateY(-88%);opacity:.75}
.twp-ball:before{display:none}
@keyframes twp-bob{0%,100%{transform:translateY(0) rotate(0)}50%{transform:translateY(calc(-6 * var(--u))) rotate(-1.4deg)}}
@keyframes twp-ball{0%{transform:translate(0,0) rotate(0deg)}25%{transform:translate(calc(9 * var(--u)),calc(-6 * var(--u))) rotate(90deg)}50%{transform:translate(calc(3 * var(--u)),calc(-13 * var(--u))) rotate(180deg)}75%{transform:translate(calc(-7 * var(--u)),calc(-7 * var(--u))) rotate(270deg)}100%{transform:translate(0,0) rotate(360deg)}}
.twp-sys{display:flex;align-items:center;gap:calc(10 * var(--u));font-size:calc(24 * var(--u));color:#7d5d66;font-weight:600}
.twp-bars{display:flex;align-items:flex-end;gap:calc(3 * var(--u));height:calc(24 * var(--u))}
.twp-bars i{width:calc(5 * var(--u));background:#7d5d66;border-radius:2px;display:block}
.twp-wifi,.twp-bat{width:calc(28 * var(--u));height:calc(20 * var(--u));display:inline-block;border:calc(3 * var(--u)) solid #7d5d66;border-radius:calc(6 * var(--u));position:relative}
.twp-bat:after{content:"";position:absolute;right:calc(-8 * var(--u));top:25%;width:calc(4 * var(--u));height:50%;background:#7d5d66;border-radius:0 3px 3px 0}
.twp-bat i{position:absolute;left:2px;top:2px;bottom:2px;right:2px;background:#7d5d66;border-radius:2px;transform-origin:left}
.twp-apps{position:absolute;left:calc(36 * var(--u));top:calc(420 * var(--u));width:calc(936 * var(--u));display:grid;grid-template-columns:repeat(4,calc(210 * var(--u)));column-gap:calc(33 * var(--u));row-gap:calc(150 * var(--u));z-index:2}
.twp-app{position:relative;width:calc(210 * var(--u));text-align:center;cursor:pointer;background:none;border:0;padding:0;color:inherit}
.twp-app img{display:block;width:calc(210 * var(--u));height:calc(210 * var(--u));object-fit:contain;transition:transform .16s ease}
.twp-app:hover img{transform:translateY(calc(-6 * var(--u))) scale(1.04)}
.twp-app:active img{transform:scale(.96)}
.twp-app span{display:block;margin-top:calc(-6 * var(--u));font-size:calc(26 * var(--u));color:#8f6f78;letter-spacing:.04em}
.twp-xmas{position:absolute;left:0;top:0;width:calc(105 * var(--u));height:calc(105 * var(--u));object-fit:contain;pointer-events:none;z-index:6;opacity:0;transform-origin:50% 100%}
.twp-xmas.pop{animation:twp-pop 1.7s ease forwards}
@keyframes twp-pop{0%{opacity:0;transform:scale(.2) rotate(-12deg)}18%{opacity:1;transform:scale(1.1) rotate(-6deg)}30%{transform:scale(1) rotate(-4deg)}78%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(.92) translateY(calc(-20 * var(--u)))}}
.twp-ai{position:absolute;right:calc(36 * var(--u));bottom:calc(180 * var(--u));width:calc(190 * var(--u));height:calc(190 * var(--u));z-index:7;cursor:grab;touch-action:none;border:0;background:none;padding:0;filter:drop-shadow(0 calc(6 * var(--u)) calc(10 * var(--u)) rgba(150,100,120,.25))}
.twp-ai img{width:100%;height:100%;object-fit:contain;pointer-events:none;display:block}
.twp-ai:active{cursor:grabbing}
.twp-ai-tip{position:absolute;right:calc(40 * var(--u));bottom:calc(384 * var(--u));z-index:7;background:#fff5f8;color:#a06f80;border:1px solid #f0d3dc;border-radius:calc(24 * var(--u));padding:calc(10 * var(--u)) calc(20 * var(--u));font-size:calc(24 * var(--u));box-shadow:0 4px 15px rgba(180,120,140,.18);display:none}
.twp-ai-tip.show{display:block}
.twp-panel{position:absolute;inset:calc(130 * var(--u)) 0 0 0;z-index:5;background:rgba(255,246,249,.96);border-radius:calc(52 * var(--u)) calc(52 * var(--u)) 0 0;box-shadow:0 calc(-8 * var(--u)) calc(30 * var(--u)) rgba(160,110,130,.16);display:flex;flex-direction:column;animation:twp-up .22s ease}
@keyframes twp-up{from{transform:translateY(40 * var(--u));opacity:.4}to{transform:none;opacity:1}}
.twp-panel-head{flex:none;display:flex;align-items:center;gap:calc(16 * var(--u));padding:calc(26 * var(--u)) calc(34 * var(--u)) calc(14 * var(--u))}
.twp-panel-head img{width:calc(64 * var(--u));height:calc(64 * var(--u));object-fit:contain}
.twp-panel-head b{font-size:calc(34 * var(--u));color:#7d5a66;flex:1}
.twp-close{border:0;background:#f3dbe3;color:#a0667a;border-radius:50%;width:calc(56 * var(--u));height:calc(56 * var(--u));font-size:calc(32 * var(--u));line-height:1;cursor:pointer}
.twp-panel-body{flex:1;overflow:auto;padding:calc(6 * var(--u)) calc(34 * var(--u)) calc(30 * var(--u));display:flex;flex-direction:column;gap:calc(16 * var(--u))}
.twp-item{background:#fff;border:1px solid #f3dbe3;border-radius:calc(24 * var(--u));padding:calc(20 * var(--u)) calc(24 * var(--u));font-size:calc(27 * var(--u));line-height:1.55;color:#6f545c;box-shadow:0 calc(3 * var(--u)) calc(10 * var(--u)) rgba(190,140,160,.08)}
.twp-item b{display:block;font-size:calc(29 * var(--u));color:#7d5a66;margin-bottom:calc(4 * var(--u))}
.twp-item small{display:block;font-size:calc(21 * var(--u));color:#b08c98;margin-top:calc(6 * var(--u))}
.twp-item.me{margin-left:calc(120 * var(--u));background:#fde7ee}
.twp-thumbs{display:grid;grid-template-columns:repeat(3,1fr);gap:calc(14 * var(--u))}
.twp-thumb{aspect-ratio:1;border-radius:calc(18 * var(--u));overflow:hidden;border:1px solid #f0d3dc;background:#fbeef2;display:flex;align-items:flex-end;justify-content:center;font-size:calc(20 * var(--u));color:#a87f8c;background-size:cover;background-position:center;position:relative}
.twp-thumb span{position:relative;z-index:1;background:rgba(255,255,255,.82);padding:calc(2 * var(--u)) calc(10 * var(--u));border-radius:calc(10 * var(--u));margin:calc(8 * var(--u));max-width:90%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.twp-chip{display:inline-block;padding:calc(6 * var(--u)) calc(18 * var(--u));border-radius:calc(999 * var(--u));background:#fbe3ea;color:#a0667a;font-size:calc(22 * var(--u));margin:0 calc(10 * var(--u)) calc(10 * var(--u)) 0}
.twp-empty{text-align:center;color:#b596a2;font-size:calc(26 * var(--u));padding:calc(80 * var(--u)) 0}
.twp-compose{display:flex;gap:calc(10 * var(--u));padding:calc(14 * var(--u)) calc(34 * var(--u)) calc(28 * var(--u))}
.twp-compose input{flex:1;min-width:0;border:1px solid #f0d3dc;border-radius:calc(999 * var(--u));padding:calc(14 * var(--u)) calc(26 * var(--u));font-size:calc(26 * var(--u));background:#fff;color:#6f545c;outline:none}
.twp-compose input:focus{border-color:#e6a9be}
.twp-compose button{border:0;background:#e8a3b8;color:#fff;border-radius:calc(999 * var(--u));padding:0 calc(30 * var(--u));font-size:calc(26 * var(--u));cursor:pointer}
.twp-cam{display:flex;flex-direction:column;align-items:center;gap:calc(26 * var(--u));padding-top:calc(30 * var(--u))}
.twp-cam-view{width:calc(420 * var(--u));height:calc(420 * var(--u));border-radius:calc(36 * var(--u));border:calc(4 * var(--u)) solid #f0d3dc;background:#fbeef2;display:flex;align-items:center;justify-content:center;font-size:calc(64 * var(--u));color:#c9a3b0}
.twp-cam-shut{width:calc(120 * var(--u));height:calc(120 * var(--u));border-radius:50%;border:calc(8 * var(--u)) solid #f3c6d4;background:#fff;font-size:calc(26 * var(--u));color:#a0667a;cursor:pointer}
.twp-vars{display:flex;flex-wrap:wrap;gap:calc(12 * var(--u))}
.twp-plus{position:absolute;right:calc(30 * var(--u));bottom:calc(250 * var(--u));z-index:15;width:calc(88 * var(--u));height:calc(88 * var(--u));border-radius:50%;border:calc(3 * var(--u)) solid #f0d3dc;background:#fff;color:#c98aa0;font-size:calc(48 * var(--u));line-height:1;cursor:pointer;box-shadow:0 calc(4 * var(--u)) calc(16 * var(--u)) rgba(160,110,130,.25);display:flex;align-items:center;justify-content:center}
.twp-games{position:absolute;left:0;right:0;bottom:0;top:0;z-index:20;display:none}
.twp-games.show{display:block;background:rgba(20,12,20,.35)}
`;
  function ensureStyle() { if (!document.getElementById(STYLE_ID)) { const s = document.createElement('style'); s.id = STYLE_ID; s.textContent = CSS; document.head.appendChild(s); } }

  /* 状态栏时间：真实时间 */
  function nowTime() { const d = new Date(); return d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0'); }

  /* ---------- 面板渲染：只吃 view 快照（已解锁数据） ---------- */
  function panelHtml(app, view) {
    view = view || {};
    const name = view.persona && view.persona.name || '你';
    if (app.id === 'wechat') {
      const cids = Object.keys(view.chats || {});
      const chars = view.characters || [];
      const byId = {}; chars.forEach(c => { byId[c.id] = c; });
      let body = '';
      cids.forEach(cid => {
        const c = byId[cid] || {name: cid};
        (view.chats[cid] || []).forEach(m => {
          const me = m.from === 'player' || m.from === 'me';
          body += '<div class="twp-item' + (me ? ' me' : '') + '">' + (me ? '' : '<b>' + esc(c.name || cid) + '</b>') + esc(m.text) + '</div>';
        });
      });
      if (!body) body = '<div class="twp-empty">还没有聊天记录</div>';
      return {app, bodyHtml: body};
    }
    if (app.id === 'forum') {
      const list = view.forum || [];
      return {app, bodyHtml: list.length ? list.map(p => '<div class="twp-item"><b>' + esc(p.title) + '</b>' + esc(p.body || '') + '<small>' + esc(p.author || '匿名') + '</small></div>').join('') : '<div class="twp-empty">论坛暂时没有新帖</div>'};
    }
    if (app.id === 'photos') {
      const list = view.album || [];
      return {app, bodyHtml: list.length ? '<div class="twp-thumbs">' + list.map(a => '<div class="twp-thumb" style="' + (a.url ? 'background-image:url(\'' + esc(a.url) + '\')' : '') + '"><span>' + esc(a.title || '') + '</span></div>').join('') + '</div>' : '<div class="twp-empty">相册里还没有照片</div>'};
    }
    if (app.id === 'camera') {
      return {app, bodyHtml: '<div class="twp-cam"><div class="twp-cam-view">◉</div><button class="twp-cam-shut" data-tw-shutter>拍照</button><div class="twp-empty">拍下的照片会先存放在手机相册里</div></div>'};
    }
    if (app.id === 'phone') {
      const list = view.contacts || [];
      return {app, bodyHtml: list.length ? list.map(c => '<div class="twp-item"><b>' + esc(c.name) + '</b>' + esc(c.role || '') + '</div>').join('') : '<div class="twp-empty">通讯录里还没有联系人</div>'};
    }
    if (app.id === 'music') {
      return {app, bodyHtml: '<div class="twp-item"><b>正在播放</b>暂无音源 · 可在「资产触发」的音频资产里接入<small>— 小手机音乐组件</small></div><div class="twp-item"><b>歌单</b>（空）</div>'};
    }
    if (app.id === 'dispatch') {
      const vars = (view.vars || []).filter(v => v.inStatusBar);
      const flags = view.flags || [];
      return {app, bodyHtml: '<div class="twp-item"><b>当前章节</b>' + esc((view.chapter || '') + ' · ' + (view.chapterName || '')) + '</div><div class="twp-item"><b>状态</b><div class="twp-vars">' + (vars.map(v => '<span class="twp-chip">' + esc(v.text) + '</span>').join('') || '<span class="twp-chip">暂无状态</span>') + '</div></div>' + (flags.length ? '<div class="twp-item"><b>已发生事件</b>' + flags.map(f => '<span class="twp-chip">' + esc(f) + '</span>').join('') + '</div>' : '')};
    }
    return {app, bodyHtml: '<div class="twp-empty">这个 App 还没有内容</div>'};
  }

  /* ---------- 核心挂载 ---------- */
  function mount(host, opts) {
    ensureStyle();
    opts = opts || {};
    const state = {view: opts.view || {}, onAi: opts.onAi || null, onEvent: opts.onEvent || null, onPlay: opts.onPlay || null, onSettle: opts.onSettle || null, xmasTimer: null, openApp: null};
    host.classList.add('twp-host');
    host.innerHTML = '';
    const root = document.createElement('div');
    root.className = 'twp-screen';
    root.innerHTML =
      '<img class="twp-bg" src="' + BASE + 'background-plaid.png" alt="">' +
      '<div class="twp-status"><span class="twp-time" data-tw-time>' + nowTime() + '</span>' +
      '<div class="twp-dog" aria-hidden="true"><img class="twp-dog-img" src="' + BASE + 'status-dog-kick-white-ball.png" alt=""><span class="twp-ball"><i></i></span></div>' +
      '<span class="twp-sys"><span class="twp-bars"><i style="height:35%"></i><i style="height:55%"></i><i style="height:75%"></i><i style="height:100%"></i></span><span class="twp-wifi">⌒</span><span class="twp-bat"><i style="right:45%"></i></span></span></div>' +
      '<div class="twp-apps" data-tw-apps></div>' +
      '<img class="twp-xmas" data-tw-xmas alt="">' +
      '<div class="twp-ai-tip" data-tw-tip>有事可以点我</div>' +
      '<button class="twp-ai" data-tw-ai aria-label="AI"><img src="' + BASE + 'ai-float-pixel-girl-soft.png" alt="AI"></button>' +
      '<div class="twp-panel" data-tw-panel style="display:none"></div>';
    host.appendChild(root);

    // Apps grid（4 列，坐标按 SPEC）
    const appsBox = root.querySelector('[data-tw-apps]');
    APPS.forEach(app => {
      const b = document.createElement('button'); b.className = 'twp-app'; b.dataset.app = app.id; b.type = 'button';
      b.innerHTML = '<img src="' + BASE + app.icon + '" alt=""><span>' + esc(app.name) + '</span>';
      // 事件优先级：dragging 期间 pointerup 不触发 click；改用 pointerup 里判断位移，避免页面滚动/合成点击被吞
      let pressed = null;
      b.addEventListener('pointerdown', (ev) => { pressed = {x: ev.clientX, y: ev.clientY}; });
      b.addEventListener('pointerup', (ev) => {
        ev.stopPropagation();
        if (!pressed) return;
        const moved = Math.abs(ev.clientX - pressed.x) + Math.abs(ev.clientY - pressed.y);
        pressed = null;
        if (moved > 12) return;
        triggerXmas(app, b);
        openApp(app);
      });
      b.addEventListener('click', (ev) => { ev.stopPropagation(); });
      b.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); triggerXmas(app, b); openApp(app); } });
      appsBox.appendChild(b);
    });

    const panel = root.querySelector('[data-tw-panel]');
    function closePanel() { panel.style.display = 'none'; panel.innerHTML = ''; state.openApp = null; }
    function openApp(app) {
      state.openApp = app;
      const p = panelHtml(app, state.view);
      panel.style.display = 'flex';
      panel.innerHTML = '<div class="twp-panel-head"><img src="' + BASE + app.icon + '" alt=""><b>' + esc(app.name) + '</b><button class="twp-close" data-tw-close aria-label="返回">×</button></div><div class="twp-panel-body" data-tw-body>' + p.bodyHtml + '</div>' + (app.id === 'wechat' ? '<button class="twp-plus" id="twpPlus" type="button" aria-label="微信+号 · 小游戏">＋</button>' : '') + (p.compose ? '<div class="twp-compose" data-tw-compose>' + p.compose + '</div>' : '');
      panel.querySelector('[data-tw-close]').onclick = (e) => { e.stopPropagation(); closePanel(); };
      if (app.id === 'wechat') {
        const plus = panel.querySelector('#twpPlus');
        if (plus) plus.onclick = (e) => { e.stopPropagation(); openGames(plus); };
      }
      if (app.id === 'camera') { const sh = panel.querySelector('[data-tw-shutter]'); if (sh) sh.onclick = () => { state.view.album = state.view.album || []; state.view.album.unshift({title: '新拍的照片', url: '', caption: ''}); if (state.onEvent) state.onEvent({kind: 'camera-shutter'}); openApp(app); }; }
    }
    panel.addEventListener('click', e => e.stopPropagation());
    root.addEventListener('click', (e) => { if (e.target.closest('.twp-games,.twp-sheet')) return; if (state.openApp && !e.target.closest('.twp-app,.twp-panel,.twp-ai')) closePanel(); });

    // 圣诞角标：点 App 图标时随机弹出 1 个（角标贴图标右上角；AI 按钮上方弹出由 triggerXmas 的 second 参数控制）
    const xmas = root.querySelector('[data-tw-xmas]');
    function triggerXmas(app, btn, forAi) {
      const [file, label] = pick(XMAS);
      xmas.src = BASE + 'christmas/' + file;
      xmas.alt = label;
      xmas.classList.remove('pop');
      const rr = root.getBoundingClientRect(); const u = rr.width / 1008;
      const br = (forAi ? root.querySelector('[data-tw-ai]') : btn).getBoundingClientRect();
      const x = br.left - rr.left, y = br.top - rr.top; // px inside the screen
      if (forAi) { xmas.style.left = (x + (190 - 105) / 2 * u) + 'px'; xmas.style.top = (y - 140 * u) + 'px'; }
      else { xmas.style.left = (x + 150 * u) + 'px'; xmas.style.top = (y - 35 * u) + 'px'; }
      void xmas.offsetWidth; xmas.classList.add('pop');
      clearTimeout(state.xmasTimer); state.xmasTimer = setTimeout(() => xmas.classList.remove('pop'), 1800);
    }

    // AI 悬浮按钮：可拖拽（右下 right:36 bottom:180），拖拽结束贴边回弹；轻点 = 打开 AI
    const ai = root.querySelector('[data-tw-ai]');
    let drag = null;
    ai.addEventListener('pointerdown', e => {
      const rr = root.getBoundingClientRect(); const ar = ai.getBoundingClientRect();
      drag = {x: e.clientX, y: e.clientY, ox: ar.left - rr.left, oy: ar.top - rr.top, moved: false, u: rr.width / 1008};
      ai.setPointerCapture(e.pointerId);
      e.preventDefault(); e.stopPropagation();
    });
    ai.addEventListener('pointermove', e => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) drag.moved = true;
      if (!drag.moved) return;
      ai.style.right = 'auto'; ai.style.bottom = 'auto';
      ai.style.left = Math.max(0, Math.min(root.clientWidth - ai.clientWidth, drag.ox + dx)) + 'px';
      ai.style.top = Math.max(0, Math.min(root.clientHeight - ai.clientHeight, drag.oy + dy)) + 'px';
    });
    ai.addEventListener('pointerup', e => {
      if (!drag) return; const moved = drag.moved; drag = null;
      if (moved) { // 松手后回弹到最近的右下角（保持可拖拽状态）；不触发 AI
        ai.style.left = ''; ai.style.top = ''; ai.style.right = ''; ai.style.bottom = ''; ai.style.transition = 'right .25s, bottom .25s';
        setTimeout(() => { ai.style.transition = ''; }, 260);
        return;
      }
      triggerXmas(null, ai, true);
      if (state.onAi) state.onAi();
    });
    ai.addEventListener('pointercancel', () => { drag = null; });
    // 提示气泡：首次加载 3 秒
    const tip = root.querySelector('[data-tw-tip]'); tip.classList.add('show'); setTimeout(() => tip.classList.remove('show'), 3200);

    // 微信小游戏面板宿主（点微信面板右下 ＋ 打开）
    let gamesLayer = null, gamesInst = null;
    function openGames(plusBtn) {
      if (!global.WXGames) { if (state.onEvent) state.onEvent({kind: 'wxgames-missing'}); return; }
      if (!gamesLayer) { gamesLayer = document.createElement('div'); gamesLayer.className = 'twp-games'; gamesLayer.innerHTML = '<div class="twp-games-host" style="position:absolute;inset:0"></div>'; root.appendChild(gamesLayer); }
      gamesLayer.classList.add('show');
      const hostEl = gamesLayer.querySelector('.twp-games-host'); hostEl.style.position = 'absolute'; hostEl.style.inset = '0';
      gamesInst = global.WXGames.mount(hostEl, {
        contacts: (state.view.contacts || []).map(c => ({id: c.id, name: c.name || c.id})),
        getView: () => state.view,
        onPlay: (payload) => state.onPlay ? state.onPlay(payload) : Promise.resolve({}),
        onSettle: (payload) => state.onSettle ? state.onSettle(payload) : Promise.resolve({}),
        onClose: () => { gamesLayer.classList.remove('show'); },
      });
    }
    root.querySelectorAll('[data-tw-close]').forEach(b => b.onclick = (e) => { e.stopPropagation(); closePanel(); });

    // 时钟
    const timeEl = root.querySelector('[data-tw-time]');
    const tick = setInterval(() => { timeEl.textContent = nowTime(); }, 15000);

    return {
      el: root,
      update(view) { state.view = view || {}; if (state.openApp) openApp(state.openApp); },
      triggerXmas() { triggerXmas(null, ai, true); },
      destroy() { clearInterval(tick); clearTimeout(state.xmasTimer); host.innerHTML = ''; },
    };
  }

  global.PhoneShell = {mount, APPS, XMAS, panelHtml};
})(window);
