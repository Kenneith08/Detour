const app = document.getElementById('app');
const cfg = {
    mode: 'classic', players: 2, teams: 2, size: 9, big: 15, hex: 5, walls: 8, win: 'one', spawn: 'together',
    p: ['#e5484d', '#3b82f6', '#30a46c', '#f5b800', '#a855f7', '#ec4899', '#14b8a6', '#f97316'].map((c, i) => ({ name: 'Joueur ' + (i + 1), color: c, icon: '', bot: false }))
};
let G;
const count = () => cfg.mode == 'classic' ? cfg.players : cfg.teams * 2;

const opt = (k, l, vals) => `<label class="set">${l}<select data-k="${k}">${vals.map(([v, t]) => `<option value="${v}"${cfg[k] == v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
function lobby() {
    G = null; const sk = count() > 2 ? 'big' : 'size';
    app.innerHTML = `<div class="seg">${[['classic', 'Classique'], ['team', 'Équipes de 2']].map(([m, t]) => `<button data-m="${m}" class="${cfg.mode == m ? 'on' : ''}">${t}</button>`).join('')}</div>
<div class="list">${cfg.mode == 'classic' ? opt('players', 'Joueurs', [[2, 2], [4, 4]]) : ''}
${cfg.mode == 'team' ? opt('teams', 'Équipes', [[2, 2], [3, 3], [4, 4]]) + opt('spawn', 'Départs', [['together', 'Coéquipiers ensemble'], ['mixed', 'Chacun avec un ennemi']]) : ''}
${opt(sk, 'Plateau', (sk == 'big' ? [15, 17, 19, 21] : [9, 11, 13, 15]).map(v => [v, v + '×' + v]))}
${opt('walls', 'Murs par joueur', [3, 5, 8, 10, 12, 15, 20].map(v => [v, v]))}</div>
<div class="list">${cfg.p.slice(0, count()).map((p, i) => `<div class="pl" data-i="${i}">${cfg.mode == 'team' ? '<b>Éq. ' + (i % cfg.teams + 1) + '</b>' : ''}<input class="n" data-f="name" aria-label="Nom" maxlength="14">${cfg.mode != 'team' || i < cfg.teams ? `<input type="color" data-f="color" value="${p.color}" aria-label="Couleur">` : `<i class="sw" style="background:${cfg.p[i % cfg.teams].color}"></i>`}<select data-f="icon" aria-label="Motif">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(x => `<option value="${x}"${p.icon == x ? ' selected' : ''}>${x || 'Uni'}</option>`).join('')}</select><label><input type="checkbox" data-f="bot"${p.bot ? ' checked' : ''}> Bot</label></div>`).join('')}</div>
<button id="go">Lancer la partie</button>`;
    app.querySelectorAll('[data-i]').forEach(d => d.querySelector('.n').value = cfg.p[d.dataset.i].name);
    app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { cfg.mode = b.dataset.m; lobby() });
    app.querySelectorAll('[data-k]').forEach(s => s.onchange = () => { cfg[s.dataset.k] = isNaN(s.value) ? s.value : +s.value; lobby() });
    app.querySelectorAll('[data-f]').forEach(e => { e.oninput = () => { cfg.p[e.closest('[data-i]').dataset.i][e.dataset.f] = e.type == 'checkbox' ? e.checked : e.value }; if (e.type == 'color') e.onchange = lobby });
    document.getElementById('go').onclick = start
}
function start() {
    wallLegalCache.clear();
    const N = count(), team = cfg.mode == 'team', T = cfg.teams, center = N > 2;
    const W = center ? cfg.big : cfg.size, H = W;
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    let spots = N == 2 ? [[cx, H - 1], [cx, 0]] : [[cx, H - 1], [W - 1, cy], [cx, 0], [0, cy]];
    // Équipes : deux pions côte à côte sur chaque point de départ
    if (team) {
        const bases = [[cx, H - 1, 1, 0], [cx, 0, 1, 0], [0, cy, 0, 1], [W - 1, cy, 0, 1]];
        const sh = 1 + Math.floor(Math.random() * (T - 1));
        spots = Array.from({ length: N }, (_, i) => { const t = i % T, second = i >= T, s = second && cfg.spawn == 'mixed' ? (t + sh) % T : t, [x, y, dx, dy] = bases[s], d = second ? 1 : -1; return [x + d * dx, y + d * dy] })
    }
    const pawns = cfg.p.slice(0, N).map((p, i) => ({
        ...p, team: team ? i % T : i, color: team ? cfg.p[i % T].color : p.color, walls: cfg.walls, at: spots[i].join(), done: false,
        goal: center ? id => id == cx + ',' + cy : (y => id => +id.split(',')[1] == y)(i ? H - 1 : 0)
    }));
    G = { W, H, cx, cy, center, pawns, turn: 0, walls: [], blocked: new Set, over: '', msg: '', deadline: Date.now() + 30000 };
    draw(); bot()
}
const edge = (a, b) => a < b ? a + '|' + b : b + '|' + a;
function nb(id) {
    const [x, y] = id.split(',').map(Number);
    return [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]].filter(([a, b]) => a >= 0 && b >= 0 && a < G.W && b < G.H).map(c => c.join()).filter(o => !G.blocked.has(edge(id, o)))
}
function dist(p, from = p.at) {
    const q = [from], d = { [from]: 0 }; for (const id of q) {
        if (p.goal(id)) return d[id];
        for (const o of nb(id)) if (!(o in d)) { d[o] = d[id] + 1; q.push(o) }
    } return null
}
function moves(p) {
    const busy = new Set(G.pawns.filter(x => !x.done && x !== p).map(x => x.at)), result = new Set();
    for (const adjacent of nb(p.at)) {
        if (!busy.has(adjacent)) { result.add(adjacent); continue }
        const [x, y] = p.at.split(',').map(Number), [ax, ay] = adjacent.split(',').map(Number), dx = ax - x, dy = ay - y;
        const behind = `${ax + dx},${ay + dy}`;
        if (nb(adjacent).includes(behind) && !busy.has(behind)) { result.add(behind); continue }
        for (const side of nb(adjacent)) {
            if (side === p.at || busy.has(side)) continue;
            const [sx, sy] = side.split(',').map(Number);
            if ((sx - ax) * dx + (sy - ay) * dy === 0) result.add(side)
        }
    }
    return [...result]
}
// Mur de 2 cases centré sur l'intersection (x,y)
const keys = w => { const { x, y } = w, c = (a, b) => a + ',' + b; return w.o == 'h' ? [edge(c(x - 1, y - 1), c(x - 1, y)), edge(c(x, y - 1), c(x, y))] : [edge(c(x - 1, y - 1), c(x, y - 1)), edge(c(x - 1, y), c(x, y))] };
const wallLegalCache = new Map();
function legal(w) {
    const key = `${w.x},${w.y},${w.o}`; if (wallLegalCache.has(key)) return wallLegalCache.get(key);
    if (w.x < 1 || w.y < 1 || w.x >= G.W || w.y >= G.H) { wallLegalCache.set(key, false); return false }
    if (G.walls.some(m => m.x == w.x && m.y == w.y) || keys(w).some(e => G.blocked.has(e))) { wallLegalCache.set(key, false); return false }
    const added = keys(w); added.forEach(e => G.blocked.add(e)); const ok = G.pawns.every(p => p.done || dist(p) !== null); added.forEach(e => G.blocked.delete(e));
    wallLegalCache.set(key, ok); return ok
}
function place(w) { const p = G.pawns[G.turn]; keys(w).forEach(e => G.blocked.add(e)); G.walls.push({ ...w, color: p.color }); G.fresh = true; p.walls--; wallLegalCache.clear(); next() }
function move(id) {
    const p = G.pawns[G.turn]; G.anim = { i: G.turn, from: p.at }; p.at = id;
    if (p.goal(id)) { p.done = true; G.over = cfg.mode == 'team' ? 'Équipe ' + (p.team + 1) + ' gagne ! (' + G.pawns.filter(x => x.team == p.team).map(x => x.name).join(' et ') + ')' : p.name + ' gagne !' }
    wallLegalCache.clear(); next()
}
// Compte à rebours : à zéro, le tour passe
setInterval(() => {
    if (!G || G.over) return; const left = Math.max(0, G.deadline - Date.now());
    if (!left) { const n = G.pawns[G.turn].name; next(); G.msg = 'Temps écoulé pour ' + n + '.'; const m = app.querySelector('.msg'); if (m) m.textContent = G.msg; return }
    showTime(left)
}, 100);
function showTime(left) { const a = app.querySelector('.pc.act .av'), c = document.getElementById('count'); if (!a || !c || G.over) return; const s = Math.ceil(left / 1000); a.style.setProperty('--t', left / 30000 + 'turn'); a.classList.toggle('low', s <= 5); const v = s <= 5 && s > 0 ? String(s) : ''; if (c.textContent != v) { c.replaceChildren(); if (v) { const b = document.createElement('b'); b.textContent = v; c.append(b) } } }
function next() { G.msg = ''; G.deadline = Date.now() + 30000; if (!G.over) do G.turn = (G.turn + 1) % G.pawns.length; while (G.pawns[G.turn].done); draw(); bot() }
function bot() {
    const g = G, p = g.pawns[g.turn]; if (g.over || !p.bot) return; setTimeout(() => {
        if (G !== g) return;
        const mine = dist(p), [f, fd] = g.pawns.filter(x => x.team != p.team && !x.done).map(x => [x, dist(x)]).sort((a, b) => a[1] - b[1])[0];
        if (p.walls && fd <= mine && Math.random() < .6) {
            let best, gain = 0;
            for (let x = 1; x < g.W; x++)for (let y = 1; y < g.H; y++)for (const o of ['h', 'v']) {
                const w = { x, y, o }; if (!legal(w)) continue; const a = keys(w); a.forEach(e => g.blocked.add(e));
                const score = dist(f) - fd - (dist(p) - mine); a.forEach(e => g.blocked.delete(e)); if (score > gain) { gain = score; best = w }
            }
            if (best) return place(best)
        }
        const m = moves(p).sort((a, b) => dist(p, a) - dist(p, b)); m.length ? move(m[0]) : next()
    }, 500)
}
const bar = (w, col, extra = '') => `<rect x="${w.o == 'h' ? w.x - .94 : w.x - .11}" y="${w.o == 'h' ? w.y - .11 : w.y - .94}" width="${w.o == 'h' ? 1.88 : .22}" height="${w.o == 'h' ? .22 : 1.88}" rx=".11" fill="${col}" ${extra}/>`;
function draw() {
    const p = G.pawns[G.turn], { W, H, cx, cy } = G, human = !G.over && !p.bot, can = human ? moves(p) : [];
    let cells = ''; for (let x = 0; x < W; x++)for (let y = 0; y < H; y++)cells += `<rect data-c="${x},${y}" x="${x + .06}" y="${y + .06}" width=".88" height=".88" rx=".18" fill="var(--cell)"/>`;
    const mid = (x, y) => (x + .5) + ' ' + (y + .5);
    app.innerHTML = `<div class="turn"><b id="who"></b><div><button id="re">Rejouer</button><button id="lb">Salle</button></div></div>
<div class="score">${G.pawns.map(q => `<div class="pc${q == p ? ' act' : ''}" style="--pc:${q.color}"><div class="av"><b></b></div><div class="info"><span></span></div><em aria-label="${q.walls} murs restants"><s></s>${q.walls}</em></div>`).join('')}</div><div id="count" aria-live="assertive"></div>
<svg viewBox="-.3 -.3 ${W + .6} ${H + .6}">${cells}
${G.center ? `<g pointer-events="none"><rect x="${cx + .06}" y="${cy + .06}" width=".88" height=".88" rx=".16" fill="#f5b800" opacity=".5"/><text x="${cx + .5}" y="${cy + .77}" font-size=".76" text-anchor="middle" fill="#17201d">★</text></g>` : `<rect x="0" y="${G.turn ? H - 1 : 0}" width="${W}" height="1" fill="${p.color}" opacity=".16" pointer-events="none"/>`}
${can.map(id => { const [x, y] = id.split(',').map(Number); return `<circle opacity=".55" cx="${x + .5}" cy="${y + .5}" r=".17" fill="${p.color}" pointer-events="none"/>` }).join('')}
${G.walls.map((w, i) => bar(w, w.color, 'class="wall' + (G.fresh && i == G.walls.length - 1 ? ' new' : '') + '"')).join('')}
${G.pawns.filter(q => !q.done || G.over).map(q => { const [x, y] = q.at.split(',').map(Number); return `<g data-p="${G.pawns.indexOf(q)}" pointer-events="none"><g class="ball"><circle cx="${x + .5}" cy="${y + .5}" r=".37" fill="${q.color}" stroke="${q == p ? 'var(--ink)' : '#fff6'}" stroke-width=".09"/><ellipse cx="${x + .38}" cy="${y + .34}" rx=".12" ry=".07" fill="#fff8"/><text x="${x + .5}" y="${y + .66}" font-size=".43" text-anchor="middle" fill="#fff">${q.icon || (cfg.mode == 'team' ? (G.pawns.indexOf(q) < cfg.teams ? 'A' : 'B') : '')}</text></g></g>` }).join('')}
<g id="ghost" pointer-events="none"></g></svg>
<div class="dock">${human && p.walls ? ['h', 'v'].map(o => `<div class="drag" data-o="${o}" aria-label="Mur ${o == 'h' ? 'horizontal' : 'vertical'}"><i class="${o}" style="background:${p.color}"></i></div>`).join('') : ''}</div>
<div class="msg"></div>`;
    app.querySelector('.msg').textContent = G.msg || (human ? 'Touche une case pour avancer, ou glisse un mur sur le plateau.' : '');
    app.querySelectorAll('.pc').forEach((e, i) => { const n = G.pawns[i].name.trim() || '?', w = n.split(/\s+/); e.querySelector('span').textContent = n; e.querySelector('.av b').textContent = (w.length > 1 ? [...w[0]][0] + [...w[w.length - 1]][0] : [...n].slice(0, 2).join('')).toUpperCase() });
    // Une rangée de joueurs de chaque côté du plateau
    const top_ = app.querySelector('.score'), bottom_ = top_.cloneNode(false);[...top_.children].filter((_, i) => i % 2 == 0).forEach(e => bottom_.append(e)); app.querySelector('svg').after(bottom_);
    const nav = app.querySelector('.turn>div'); nav.className = 'nav'; app.append(nav);
    document.getElementById('who').textContent = G.over || 'Au tour de ' + p.name + (cfg.mode == 'team' ? ' (équipe ' + (p.team + 1) + ')' : '');
    document.getElementById('re').onclick = start; showTime(Math.max(0, G.deadline - Date.now()));
    // Glissade avec petit saut
    if (G.anim) {
        const { i, from } = G.anim, g = app.querySelector(`[data-p="${i}"]`); if (g) {
            const [a, b] = from.split(',').map(Number), [c, d] = G.pawns[i].at.split(',').map(Number), o = { duration: 320, easing: 'cubic-bezier(.4,0,.2,1)' };
            g.parentNode.insertBefore(g, g.parentNode.querySelector('#ghost'));
            g.animate([{ transform: `translate(${a - c}px,${b - d}px)` }, { transform: 'translate(0px,0px)' }], o);
            g.firstChild.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: .5 }, { transform: 'scale(1)' }], o)
        }
    }
    G.anim = null; G.fresh = false; document.getElementById('lb').onclick = lobby;
    const svg = app.querySelector('svg'), ghost = svg.querySelector('#ghost');
    svg.onclick = e => { const id = e.target.dataset.c; if (human && can.includes(id)) move(id) };
    app.querySelectorAll('.drag').forEach(d => {
        let w = null;
        const at = e => {
            const m = svg.getScreenCTM(), lift = e.pointerType == 'touch' ? 55 : 0, t = new DOMPoint(e.clientX, e.clientY - lift).matrixTransform(m.inverse());
            if (t.x < 0 || t.y < 0 || t.x > W || t.y > H) return null; return { o: d.dataset.o, x: Math.min(W - 1, Math.max(1, Math.round(t.x))), y: Math.min(H - 1, Math.max(1, Math.round(t.y))) }
        };
        d.onpointerdown = e => { d.setPointerCapture(e.pointerId); e.preventDefault() };
        d.onpointermove = e => { if (!d.hasPointerCapture(e.pointerId)) return; w = at(e); ghost.innerHTML = w ? bar(w, legal(w) ? p.color : '#888', 'opacity=".6"') : '' };
        d.onpointerup = e => { w = at(e); ghost.innerHTML = ''; if (!w) return; if (legal(w)) place(w); else { G.msg = 'Mur impossible ici (il croise un mur ou ferme un chemin).'; draw() } };
        d.onpointercancel = () => { ghost.innerHTML = '' }
    })
}
// Accueil, profil et salon
const me = { name: 'Joueur 1', color: '#e5484d', icon: '', played: 0, wins: 0 };
try {
    const saved = JSON.parse(localStorage.getItem('muraille-profil')) || {};
    if (typeof saved.name == 'string') me.name = saved.name.trim().slice(0, 14) || 'Joueur 1';
    if (typeof saved.color == 'string' && /^#[\da-f]{6}$/i.test(saved.color)) me.color = saved.color;
    if (['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].includes(saved.icon)) me.icon = saved.icon;
    if (Number.isSafeInteger(saved.played) && saved.played >= 0) me.played = saved.played;
    if (Number.isSafeInteger(saved.wins) && saved.wins >= 0) me.wins = Math.min(saved.wins, me.played)
} catch (e) { }
const save = () => { try { localStorage.setItem('muraille-profil', JSON.stringify(me)) } catch (e) { } };
const apply = () => Object.assign(cfg.p[0], { name: me.name, color: me.color, icon: me.icon, bot: false });
const q = s => app.querySelector(s);
function screen(html) { G = null; app.innerHTML = html; const b = q('.back'); if (b) b.onclick = home }
const head = t => `<div class="head"><button class="back" aria-label="Retour">‹</button><b>${t}</b></div>`;
const icons = { online: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3-3-3 15 0 18"/>', robot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 13v2M15 13v2"/>', friends: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-8 12-8 12 0M16 5a3.5 3.5 0 010 6M17 14c3 0 4 3 4 6"/>', room: '<path d="M12 5v14M5 12h14"/>' };
const item = (id, t, d) => `<button class="item" id="${id}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[id]}</svg><b>${t}</b><small>${d}</small></button>`;
function home() {
    screen(`<div class="home"><aside><strong>Muraille</strong><small>Mon profil</small><label>Pseudo<input id="pn" maxlength="14"></label><label>Couleur<input type="color" id="pc" value="${me.color}"></label><label>Motif<select id="pi">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(x => `<option value="${x}"${me.icon == x ? ' selected' : ''}>${x || 'Initiales'}</option>`).join('')}</select></label><small>Statistiques contre robot</small><div class="st"><span><b>${me.played}</b>parties</span><span><b>${me.wins}</b>victoires</span></div></aside><div class="col"><button class="me" id="prof"><i></i><span><b></b><small>${me.wins} victoire${me.wins > 1 ? 's' : ''} sur ${me.played} partie${me.played > 1 ? 's' : ''}</small></span><em>Profil ›</em></button>
<div class="menu">${item('online', 'En ligne', 'Affronter un joueur au hasard')}${item('robot', 'Contre un robot', 'S’entraîner en solo')}${item('friends', 'Avec des amis', 'Sur le même écran')}${item('room', 'Créer un salon', 'Inviter avec un code')}</div><details><summary>Comment jouer ?</summary><p>À ton tour, tu as 30 secondes pour avancer d’une case ou glisser un mur de 2 cases. Un mur ne peut jamais fermer complètement un chemin.</p></details></div></div>`);
    q('#pn').value = me.name;
    for (const [id, k] of [['#pn', 'name'], ['#pc', 'color'], ['#pi', 'icon']]) { q(id).oninput = e => { me[k] = e.target.value; save() }; q(id).onchange = home }
    q('.me b').textContent = me.name; const a = q('.me i'); a.textContent = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase(); a.style.background = me.color;
    q('#prof').onclick = () => matchMedia('(min-width:760px)').matches ? q('#pn').focus() : profile();
    q('#online').onclick = matchmaking;
    q('#room').onclick = () => { apply(); cfg.code = Math.random().toString(36).slice(2, 8).toUpperCase(); cfg.menu = false; salon() }; cfg.salon = false;
    for (const solo of [true, false]) q(solo ? '#robot' : '#friends').onclick = () => { apply(); cfg.solo = solo; cfg.p.forEach((p, i) => { p.bot = solo && i > 0; if (i) p.name = 'Joueur ' + (i + 1) }); lobby() }
}
// Le matchmaking reste indisponible tant qu’un service temps réel n’est pas configuré.
function matchmaking() {
    screen(head('En ligne') + `<div class="mm"><div class="me"><i></i><span><b></b><small>${me.wins} victoire${me.wins > 1 ? 's' : ''}</small></span></div><h2>Matchmaking indisponible</h2><div class="status" role="status">Le jeu en ligne n’est pas encore configuré. Un serveur temps réel est nécessaire pour trouver des joueurs et synchroniser les parties.</div><p class="note">Tu peux déjà jouer contre un robot ou avec des amis sur le même écran.</p></div>`);
    q('.me b').textContent = me.name; const ini = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase();
    q('.me i').textContent = ini; q('.me i').style.background = me.color
}
// Salon privé : l’hôte règle la partie (les invitations nécessitent un serveur)
function salon() {
    const team = cfg.mode == 'team', N = count(), sk = N > 2 ? 'big' : 'size';
    const sel = (id, vals, cur) => `<select id="${id}">${vals.map(([v, t]) => `<option value="${v}"${cur == v ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    const card = i => i ? `<div class="slot wait"><i></i><span>Place libre</span></div>` : `<div class="slot you"><i></i><span></span><em>Hôte</em></div>`;
    const seats = [...Array(N).keys()];
    const players = team ? `<div class="teams">${[...Array(cfg.teams).keys()].map(t => `<section style="--tc:${cfg.p[t].color}"><b>Équipe ${t + 1}</b>${seats.filter(i => i % cfg.teams == t).map(card).join('')}</section>`).join('')}</div>` : `<div class="slots">${seats.map(card).join('')}</div>`;
    screen(head('Salon') + `<div class="salon"><div class="info"><div class="code"><small>Code du salon</small><strong>${cfg.code}</strong></div><button id="gear" aria-label="Paramètres" aria-expanded="${cfg.menu}">⚙</button>
<dl>${[['Type', team ? 'Équipes' : 'Solo'], ['Joueurs', '1 / ' + N], ['Murs', cfg.walls], ['Terrain', cfg[sk] + '×' + cfg[sk]]].map(([a, b]) => `<div><dt>${a}</dt><dd>${b}</dd></div>`).join('')}</dl></div>
${players}
${cfg.menu ? `<div class="menux">
<label>Type de match${sel('mt', [['classic', 'Solo'], ['team', 'Équipes de 2']], cfg.mode)}<small>Chacun pour soi ou à deux.</small></label>
<label>Taille du terrain${sel('mz', (N > 2 ? [15, 17, 19, 21] : [9, 11, 13, 15]).map(v => [v, v + '×' + v]), cfg[sk])}<small>Plus grand, partie plus longue.</small></label>
<label>Nombre de joueurs${sel('mn', (team ? [4, 6, 8] : [2, 4]).map(v => [v, v]), N)}<small>Places dans le salon.</small></label>
<label>Murs par joueur<input id="mw" type="number" min="5" max="20" value="${cfg.walls}"><small>Écris un nombre de 5 à 20.</small></label>
${team ? `<label class="chk"><input id="ms" type="checkbox"${cfg.spawn == 'mixed' ? ' checked' : ''}><span>Alliés séparés<small>Tu démarres à côté d’un ennemi au hasard.</small></span></label>` : ''}</div>` : ''}
<button id="play" class="go">Lancer la partie</button><p class="note">Les invitations ne sont pas encore branchées : les places libres seront jouées par des robots.</p></div>`);
    q('.you span').textContent = me.name; const a = q('.you i'); a.textContent = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase(); a.style.background = team ? cfg.p[0].color : me.color;
    q('#gear').onclick = () => { cfg.menu = !cfg.menu; salon() };
    const on = (id, f) => { const e = q(id); if (e) e.onchange = () => { f(e); salon() } };
    on('#mt', e => cfg.mode = e.value); on('#mz', e => cfg[sk] = +e.value); on('#mn', e => { if (team) cfg.teams = e.value / 2; else cfg.players = +e.value });
    on('#mw', e => cfg.walls = Math.min(20, Math.max(5, Math.round(e.value) || 8))); on('#ms', e => cfg.spawn = e.checked ? 'mixed' : 'together');
    q('#play').onclick = () => { cfg.solo = false; cfg.salon = true; cfg.p.forEach((p, i) => { p.bot = i > 0; if (i) p.name = 'Robot ' + i }); start() }
}
function soon(t, msg) { screen(head(t) + `<div class="list soon"><div>${msg}</div><div>Il faudra un serveur pour relier les joueurs entre eux.</div></div>`) }
function profile() {
    screen(head('Mon profil') + `<div class="list"><label class="set">Pseudo<input id="pn" maxlength="14"></label><label class="set">Couleur<input type="color" id="pc" value="${me.color}"></label><label class="set">Motif<select id="pi">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(x => `<option value="${x}"${me.icon == x ? ' selected' : ''}>${x || 'Initiales'}</option>`).join('')}</select></label></div>
<div class="list"><div>Parties contre robot : ${me.played}</div><div>Victoires : ${me.wins}</div></div>`);
    q('#pn').value = me.name;
    for (const [id, k] of [['#pn', 'name'], ['#pc', 'color'], ['#pi', 'icon']]) q(id).oninput = e => { me[k] = e.target.value; save() }
}
const baseLobby = lobby; lobby = function () { if (cfg.salon) return salon(); baseLobby(); app.insertAdjacentHTML('afterbegin', head(cfg.solo ? 'Contre un robot' : 'Avec des amis')); q('.back').onclick = home };
const baseMove = move; move = function (id) { const g = G; baseMove(id); if (g.over && cfg.solo) { me.played++; if (g.pawns[g.turn].team == g.pawns[0].team) me.wins++; save() } };
home();
