/* 微信小游戏 · 微信「+」面板进入，角色陪玩，结算发系统气泡（低权重，不进人物状态本）
 * 6 个玩法：猜拳 rps / 抽卡 card / 答题 quiz / 红包 redpacket / 一起听歌 listen / 位置共享 location
 * 依赖：window.WXGames.render(host, ctx)；ctx = {view, contacts, onPlay(payload)->Promise<{line}>, onSettle(payload)->Promise, onClose}
 * 结算由宿主（app.js）调用后端 /wxgame/settle 落库；本文件只做玩法 UI 与本地兜底台词。
 */
'use strict';
(function (global) {
  const ICON = '/phone/icons/';
  const GAMES = [
    {id: 'rps', name: '猜拳', icon: 'wx-rps.png', desc: '石头剪刀布，输了听一句损的'},
    {id: 'card', name: '抽卡', icon: 'wx-card.png', desc: '比手气，角色陪抽一张'},
    {id: 'quiz', name: '答题', icon: 'wx-quiz.png', desc: '考考你，答错要被念'},
    {id: 'redpacket', name: '红包', icon: 'wx-redpacket.png', desc: '拼手速抢一个'},
    {id: 'listen', name: '一起听歌', icon: 'wx-music-listen.png', desc: '猜歌名，猜对才切歌'},
    {id: 'location', name: '位置共享', icon: 'wx-location.png', desc: '看看彼此此刻在哪'},
  ];
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const pick = a => a[Math.floor(Math.random() * a.length)];

  const CSS = `
.twp-sheet{position:absolute;left:0;right:0;bottom:0;z-index:20;background:rgba(255,247,250,.98);border-radius:calc(40 * var(--u)) calc(40 * var(--u)) 0 0;box-shadow:0 calc(-10 * var(--u)) calc(40 * var(--u)) rgba(150,90,115,.28);padding:calc(22 * var(--u)) calc(30 * var(--u)) calc(40 * var(--u));animation:twp-up .2s ease}
.twp-sheet-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:calc(16 * var(--u))}
.twp-sheet-head b{font-size:calc(32 * var(--u));color:#7d5a66}
.twp-sheet-close{border:0;background:#f3dbe3;color:#a0667a;border-radius:50%;width:calc(52 * var(--u));height:calc(52 * var(--u));font-size:calc(28 * var(--u));cursor:pointer}
.twp-game-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:calc(18 * var(--u))}
.twp-game-card{border:1px solid #f0d3dc;border-radius:calc(24 * var(--u));background:#fff;padding:calc(16 * var(--u)) calc(8 * var(--u));text-align:center;cursor:pointer}
.twp-game-card:active{transform:scale(.96)}
.twp-game-card img{width:calc(120 * var(--u));height:calc(120 * var(--u));object-fit:contain;display:block;margin:0 auto calc(6 * var(--u))}
.twp-game-card b{font-size:calc(25 * var(--u));color:#7d5a66;display:block}
.twp-game-card small{font-size:calc(18 * var(--u));color:#b596a2;display:block;margin-top:calc(4 * var(--u));line-height:1.35}
.twp-game-stage{margin-top:calc(6 * var(--u))}
.twp-who{display:flex;align-items:center;gap:calc(10 * var(--u));margin-bottom:calc(14 * var(--u));font-size:calc(24 * var(--u));color:#a0667a;flex-wrap:wrap}
.twp-who select{border:1px solid #f0d3dc;border-radius:calc(999 * var(--u));padding:calc(8 * var(--u)) calc(20 * var(--u));font-size:calc(24 * var(--u));background:#fff;color:#7d5a66}
.twp-big-btn{border:0;background:#e8a3b8;color:#fff;border-radius:calc(999 * var(--u));padding:calc(16 * var(--u)) calc(44 * var(--u));font-size:calc(28 * var(--u));font-weight:600;cursor:pointer}
.twp-big-btn:disabled{opacity:.5}
.twp-choices{display:grid;grid-template-columns:repeat(3,1fr);gap:calc(14 * var(--u));margin:calc(14 * var(--u)) 0}
.twp-choice{border:1px solid #f0d3dc;background:#fff;border-radius:calc(22 * var(--u));padding:calc(18 * var(--u)) calc(8 * var(--u));font-size:calc(27 * var(--u));color:#7d5a66;cursor:pointer;text-align:center}
.twp-choice:active{transform:scale(.96)}
.twp-choice em{display:block;font-size:calc(64 * var(--u));font-style:normal;line-height:1.2}
.twp-verdict{border:1px dashed #e6bfcd;border-radius:calc(22 * var(--u));background:#fffafb;padding:calc(18 * var(--u)) calc(22 * var(--u));font-size:calc(26 * var(--u));color:#7d5a66;line-height:1.55;margin-top:calc(12 * var(--u));min-height:calc(90 * var(--u))}
.twp-verdict b{display:block;color:#a0667a;font-size:calc(28 * var(--u));margin-bottom:calc(4 * var(--u))}
.twp-game-input{display:flex;gap:calc(10 * var(--u));margin:calc(12 * var(--u)) 0}
.twp-game-input input{flex:1;min-width:0;border:1px solid #f0d3dc;border-radius:calc(999 * var(--u));padding:calc(14 * var(--u)) calc(24 * var(--u));font-size:calc(26 * var(--u));background:#fff;color:#6f545c}
.twp-game-meta{font-size:calc(23 * var(--u));color:#b596a2;margin:calc(6 * var(--u)) 0}
.twp-sysline{text-align:center;font-size:calc(21 * var(--u));color:#b08c98;background:#fbeef2;border-radius:calc(999 * var(--u));padding:calc(6 * var(--u)) calc(18 * var(--u));margin:calc(6 * auto);display:block;width:fit-content}
.twp-item.sys{background:#fbf3f6;border-style:dashed;color:#9a7383;font-size:calc(23 * var(--u))}
.twp-item.sys b{color:#b08c98;font-size:calc(22 * var(--u))}
`;
  function ensureCss() { if (!document.getElementById('twp-wx-css')) { const s = document.createElement('style'); s.id = 'twp-wx-css'; s.textContent = CSS; document.head.appendChild(s); } }

  /* 本地兜底台词（后端失败或未配置网关时） */
  function fallbackLine(game, r, who) {
    const n = (who || '对方');
    if (game === 'rps') return r.result === 'win' ? '就这？再来。' : r.result === 'lose' ? '赢你一局而已。' : '平了。再来。';
    if (game === 'card') return r.rarity === 'SSR' ? '你手气有点邪门。' : r.rarity === 'SR' ? '还行。' : '就这卡，收着吧。';
    if (game === 'quiz') return r.correct ? '算你过关。' : '这都不知道？' + (r.answer ? '答案：' + r.answer : '');
    if (game === 'redpacket') return '抢到了？运气不错。';
    if (game === 'listen') return r.correct ? '耳朵还行。' : '歌名是《' + (r.answer || '') + '》。';
    return '你到了？我也在。';
  }

  function mount(host, ctx) {
    ensureCss();
    ctx = ctx || {};
    host.innerHTML = '';
    const root = document.createElement('div');
    root.className = 'twp-sheet';
    host.appendChild(root);
    const chars = (ctx.contacts || []).map(c => ({id: c.id, name: c.name || c.id}));

    let game = null, charId = chars[0] ? chars[0].id : '';

    function close() { host.innerHTML = ''; if (ctx.onClose) ctx.onClose(); }
    root.addEventListener('click', e => e.stopPropagation());

    function head(title) {
      return '<div class="twp-sheet-head"><b>' + esc(title) + '</b><button class="twp-sheet-close" type="button" data-close>×</button></div>';
    }
    function whoRow() {
      return '<div class="twp-who"><span>陪玩：</span><select data-who>' + (chars.map(c => '<option value="' + esc(c.id) + '"' + (c.id === charId ? ' selected' : '') + '>' + esc(c.name) + '</option>').join('') || '<option value="">（无已解锁联系人）</option>') + '</select></div>';
    }
    function bindCommon() {
      root.querySelectorAll('[data-close]').forEach(b => b.onclick = close);
      const w = root.querySelector('[data-who]');
      if (w) w.onchange = () => { charId = w.value; };
    }

    function showGrid() {
      game = null;
      root.innerHTML = head('微信 · 小游戏') +
        '<div class="twp-game-grid">' + GAMES.map(g => '<button class="twp-game-card" type="button" data-game="' + g.id + '"><img src="' + ICON + g.icon + '" alt=""><b>' + esc(g.name) + '</b><small>' + esc(g.desc) + '</small></button>').join('') + '</div>' +
        '<div class="twp-game-meta" style="margin-top:calc(12*var(--u))">结算会以系统气泡记入对话（低权重，不进人物状态本），只保留最近 10 局摘要防重复。</div>';
      bindCommon();
      root.querySelectorAll('[data-game]').forEach(b => b.onclick = () => { game = GAMES.find(g => g.id === b.dataset.game); showGame(game); });
    }

    async function lineOf(payload) {
      try {
        if (ctx.onPlay) {
          const r = await ctx.onPlay(Object.assign({charId}, payload));
          if (r && r.line) return r.line;
        }
      } catch (e) {}
      return fallbackLine(payload.game, payload, chars.find(c => c.id === charId) ? chars.find(c => c.id === charId).name : '');
    }

    async function settle(payload) {
      const line = payload.line || await lineOf(payload);
      const who = chars.find(c => c.id === charId);
      const full = Object.assign({game: payload.game, charId, charName: who ? who.name : charId, line, result: payload.result || '', summary: payload.summary || ''}, payload);
      try {
        if (ctx.onSettle) await ctx.onSettle(full);
      } catch (e) {}
      // 本地面板里也显示系统气泡（后端刷新后 view.chats 会带上）
      const v = (ctx.getView ? ctx.getView() : global.__twView) || null;
      if (v) {
        v.chats = v.chats || {}; (v.chats[charId] = v.chats[charId] || []).push({from: 'system', text: '[微信' + nameOf(full.game) + '] ' + (full.summary || full.result) + (line ? ' · ' + line : ''), wxgame: true});
      }
      return line;
    }
    function nameOf(id) { const g = GAMES.find(x => x.id === id); return g ? g.name : id; }

    function verdict(title, detail) {
      return '<div class="twp-verdict" data-verdict><b>' + esc(title) + '</b>' + esc(detail) + '</div>';
    }

    /* ---------- 各玩法 ---------- */
    function showGame(g) {
      root.innerHTML = head('微信 · ' + g.name) + '<div class="twp-game-stage">' + whoRow() +
        '<div data-stage></div><div data-result></div></div>';
      bindCommon();
      const stage = root.querySelector('[data-stage]'); const result = root.querySelector('[data-result]');
      const render = () => { ({rps: rpsUI, card: cardUI, quiz: quizUI, redpacket: redpacketUI, listen: listenUI, location: locationUI}[g.id] || locationUI)(stage, result); };
      render();
      root.addEventListener('click', () => { if (!game) showGrid(); });
      // back button
      const hd = root.querySelector('.twp-sheet-head');
      const back = document.createElement('button'); back.type = 'button'; back.className = 'twp-sheet-close'; back.textContent = '‹'; back.style.marginRight = 'calc(8*var(--u))';
      back.onclick = (e) => { e.stopPropagation(); showGrid(); };
      hd.insertBefore(back, hd.firstChild);
    }

    function rpsUI(stage, result) {
      const M = {rock: '✊', scissors: '✌️', paper: '✋'}, NAME = {rock: '石头', scissors: '剪刀', paper: '布'};
      stage.innerHTML = '<div class="twp-game-meta">和 TA 猜一拳</div><div class="twp-choices">' +
        Object.keys(M).map(k => '<button class="twp-choice" data-move="' + k + '"><em>' + M[k] + '</em>' + NAME[k] + '</button>').join('') + '</div>';
      stage.querySelectorAll('[data-move]').forEach(b => b.onclick = async () => {
        stage.querySelectorAll('[data-move]').forEach(x => x.disabled = true);
        const me = b.dataset.move, cm = pick(['rock', 'scissors', 'paper']);
        const win = {rock: 'scissors', scissors: 'paper', paper: 'rock'};
        const res = me === cm ? 'draw' : win[me] === cm ? 'win' : 'lose';
        result.innerHTML = verdict('你出' + NAME[me] + '，TA 出' + NAME[cm], res === 'win' ? '你赢了' : res === 'lose' ? 'TA 赢了' : '平局') + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'rps', playerMove: me, charMove: cm, result: res, summary: '你' + NAME[me] + ' vs TA ' + NAME[cm] + '：' + (res === 'win' ? '你赢' : res === 'lose' ? 'TA赢' : '平局')});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      });
    }

    function cardUI(stage, result) {
      const cards = [
        {n: 'SSR', name: '雨夜里的白花枝', p: 0.08}, {n: 'SR', name: '旧按键机', p: 0.22}, {n: 'R', name: '加班餐券', p: 0.35}, {n: 'N', name: '无名工牌', p: 0.35},
      ];
      stage.innerHTML = '<div class="twp-game-meta">抽一张看看手气</div><button class="twp-big-btn" data-draw>抽卡</button>';
      stage.querySelector('[data-draw]').onclick = async () => {
        const btn = stage.querySelector('[data-draw]'); btn.disabled = true;
        const r = Math.random(); let acc = 0, c = cards[cards.length - 1]; for (const x of cards) { acc += x.p; if (r <= acc) { c = x; break; } }
        result.innerHTML = verdict('你抽到了 ' + c.n, c.name) + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'card', rarity: c.n, cardName: c.name, result: c.n, summary: '抽到 ' + c.n + '「' + c.name + '」'});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      };
    }

    function quizUI(stage, result) {
      const QS = [
        {q: '绩效塔的七日试用期，第一天做什么？', a: ['入职', '加班', '背锅'], ok: 0},
        {q: '林拾化名进第七区时的化名是？', a: ['林七', '林小', '阿拾'], ok: 0},
        {q: '摇篮塔里林拾是几号床？', a: ['三号床', '七号床', '一号床'], ok: 0},
        {q: '老陈的账号名是？', a: ['收废品的', '清运站', '第七区'], ok: 0},
      ];
      const q = pick(QS);
      stage.innerHTML = '<div class="twp-game-meta">' + esc(q.q) + '</div><div class="twp-choices" style="grid-template-columns:repeat(1,1fr)">' + q.a.map((t, i) => '<button class="twp-choice" data-ans="' + i + '" style="font-size:calc(25*var(--u))">' + esc(t) + '</button>').join('') + '</div>';
      stage.querySelectorAll('[data-ans]').forEach(b => b.onclick = async () => {
        stage.querySelectorAll('[data-ans]').forEach(x => x.disabled = true);
        const correct = Number(b.dataset.ans) === q.ok;
        result.innerHTML = verdict(correct ? '答对了' : '答错了', (correct ? '答案：' : '正确答案：') + q.a[q.ok]) + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'quiz', question: q.q, answer: q.a[q.ok], correct, result: correct ? 'correct' : 'wrong', summary: '答题「' + q.q + '」' + (correct ? '答对' : '答错')});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      });
    }

    function redpacketUI(stage, result) {
      const total = (Math.random() * 1.8 + 0.3).toFixed(2);
      stage.innerHTML = '<div class="twp-game-meta">TA 发了个红包，点开看看</div>' +
        '<button class="twp-choice" data-open style="width:100%;padding:calc(30*var(--u))"><em>🧧</em>点开红包</button>';
      stage.querySelector('[data-open]').onclick = async () => {
        stage.querySelector('[data-open]').disabled = true;
        const got = (Math.random() * Number(total)).toFixed(2);
        result.innerHTML = verdict('抢到 ¥' + got, '总和 ¥' + total + (got === total ? '，你手最快' : '，剩下的被 TA 抢回去了')) + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'redpacket', amount: got, total, result: 'got ' + got, summary: '抢红包 ¥' + got + ' / 共 ¥' + total});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      };
    }

    function listenUI(stage, result) {
      const SONGS = [['夜航星', '夜航星'], ['酸雨夜', '酸雨夜'], ['白花枝', '白花枝'], ['下班', '下班']];
      const [title, ans] = pick(SONGS);
      const opts = [ans, '加班', '凌晨三点', '旧工牌'].sort(() => Math.random() - 0.5);
      stage.innerHTML = '<div class="twp-game-meta">🎵 正在一起听：听旋律猜歌名</div><div class="twp-choices" style="grid-template-columns:repeat(2,1fr)">' + opts.map(o => '<button class="twp-choice" data-song="' + esc(o) + '" style="font-size:calc(25*var(--u))">' + esc(o) + '</button>').join('') + '</div>';
      stage.querySelectorAll('[data-song]').forEach(b => b.onclick = async () => {
        stage.querySelectorAll('[data-song]').forEach(x => x.disabled = true);
        const correct = b.dataset.song === ans;
        result.innerHTML = verdict(correct ? '猜对了' : '猜错了', correct ? '答案：' + ans : '答案是《' + ans + '》') + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'listen', title, guess: b.dataset.song, answer: ans, correct, result: correct ? 'correct' : 'wrong', summary: '一起听歌：猜《' + ans + '》' + (correct ? '猜对' : '猜错')});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      });
    }

    function locationUI(stage, result) {
      const spots = ['栖梧公馆·卧室门口', '第七区清运站', '绩效塔·外包组工位', '中环出租屋', '纯化礼堂·后厅'];
      const here = pick(spots), there = pick(spots);
      stage.innerHTML = '<div class="twp-game-meta">看看彼此此刻在哪</div>' +
        '<div class="twp-verdict" style="margin-top:0"><b>你 · ' + esc(here) + '</b>TA · ' + esc(there) + '</div>' +
        '<div style="margin-top:calc(14*var(--u))"><button class="twp-big-btn" data-share>发起位置共享</button></div>';
      stage.querySelector('[data-share]').onclick = async () => {
        stage.querySelector('[data-share]').disabled = true;
        result.innerHTML = verdict('位置共享', '你：' + here + ' ｜ TA：' + there) + '<div class="twp-verdict" data-line>…</div>';
        const line = await settle({game: 'location', place: there, result: 'shared', summary: '位置共享：你在' + here + '，TA 在' + there});
        result.querySelector('[data-line]').textContent = '💬 ' + line;
      };
    }

    showGrid();
    return {el: root, close, showGrid};
  }

  global.WXGames = {GAMES, mount, ICON};
})(window);
