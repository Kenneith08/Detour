import '../style.css';

type PlayerConfig = { name: string; color: string; icon: string; bot: boolean };
type Config = {
    mode: 'classic' | 'team'; players: number; teams: number; size: number; big: number; hex: number; walls: number;
    win: string; spawn: 'together' | 'mixed'; p: PlayerConfig[]; code?: string; menu?: boolean; solo?: boolean; salon?: boolean;
};
type Pawn = PlayerConfig & {
    team: number; walls: number; at: string; done: boolean; goal: (id: string) => boolean;
};
type Wall = { x: number; y: number; o: 'h' | 'v'; color?: string };
type GameState = {
    W: number; H: number; cx: number; cy: number; center: boolean; pawns: Pawn[]; turn: number;
    walls: Wall[]; blocked: Set<string>; over: string; msg: string; deadline: number;
    fresh?: boolean; anim?: { i: number; from: string };
};

const app = document.getElementById('app')!;
const cfg: Config = {
    mode: 'classic', players: 2, teams: 2, size: 9, big: 15, hex: 5, walls: 8, win: 'one', spawn: 'together',
    p: ['#e5484d', '#3b82f6', '#30a46c', '#f5b800', '#a855f7', '#ec4899', '#14b8a6', '#f97316'].map((color, i) => ({ name: 'Joueur ' + (i + 1), color, icon: '', bot: false }))
};
let G: GameState = null!;
let audioContext: AudioContext | undefined;
const count = (): number => cfg.mode === 'classic' ? cfg.players : cfg.teams * 2;

function prepareAudio(): void {
    try {
        audioContext ??= new AudioContext();
        if (audioContext.state === 'suspended') void audioContext.resume().catch(() => undefined);
    } catch {
        audioContext = undefined;
    }
}

function playSound(kind: 'move' | 'wall', pawnIndex = 0): void {
    if (!audioContext || audioContext.state !== 'running') return;
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const volume = audioContext.createGain();
    const isMove = kind === 'move';
    const moveTones = [
        [480, 700],
        [360, 520],
        [270, 390],
        [200, 290]
    ];
    const [startFrequency, endFrequency] = moveTones[pawnIndex % moveTones.length];
    oscillator.type = isMove ? 'sine' : 'triangle';
    oscillator.frequency.setValueAtTime(isMove ? startFrequency : 150, now);
    oscillator.frequency.exponentialRampToValueAtTime(isMove ? endFrequency : 82, now + (isMove ? .11 : .14));
    volume.gain.setValueAtTime(.0001, now);
    volume.gain.exponentialRampToValueAtTime(isMove ? .100 : .45, now + .012);
    volume.gain.exponentialRampToValueAtTime(.0001, now + (isMove ? .13 : .19));
    oscillator.connect(volume);
    volume.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + .2);
}

const opt = (k: keyof Config, label: string, vals: [string | number, string][]): string => `<label class="set">${label}<select data-k="${k}">${vals.map(([v, t]) => `<option value="${v}"${cfg[k] == v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
let lobby = (): void => {
    G = null!;
    const sk = count() > 2 ? 'big' : 'size';
    app.innerHTML = `<div class="seg">${[['classic', 'Classique'], ['team', 'Équipes de 2']].map(([m, t]) => `<button data-m="${m}" class="${cfg.mode === m ? 'on' : ''}">${t}</button>`).join('')}</div>
<div class="list">${cfg.mode === 'classic' ? opt('players', 'Joueurs', [[2, '2'], [4, '4']]) : ''}
${cfg.mode === 'team' ? opt('teams', 'Équipes', [[2, '2'], [3, '3'], [4, '4']]) + opt('spawn', 'Départs', [['together', 'Coéquipiers ensemble'], ['mixed', 'Chacun avec un ennemi']]) : ''}
${opt(sk, 'Plateau', (sk === 'big' ? [15, 17, 19, 21] : [9, 11, 13, 15]).map(v => [v, v + '×' + v]))}
${opt('walls', 'Murs par joueur', [3, 5, 8, 10, 12, 15, 20].map(v => [v, String(v)]))}</div>
<div class="list">${cfg.p.slice(0, count()).map((p, i) => `<div class="pl" data-i="${i}">${cfg.mode === 'team' ? '<b>Éq. ' + (i % cfg.teams + 1) + '</b>' : ''}<input class="n" data-f="name" aria-label="Nom" maxlength="14">${cfg.mode !== 'team' || i < cfg.teams ? `<input type="color" data-f="color" value="${p.color}" aria-label="Couleur">` : `<i class="sw" style="background:${cfg.p[i % cfg.teams].color}"></i>`}<select data-f="icon" aria-label="Motif">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(x => `<option value="${x}"${p.icon === x ? ' selected' : ''}>${x || 'Uni'}</option>`).join('')}</select><label><input type="checkbox" data-f="bot"${p.bot ? ' checked' : ''}> Bot</label></div>`).join('')}</div>
<button id="go">Lancer la partie</button>`;
    app.querySelectorAll<HTMLElement>('[data-i]').forEach(row => {
        row.querySelector<HTMLInputElement>('.n')!.value = cfg.p[Number(row.dataset.i)].name;
    });
    app.querySelectorAll<HTMLButtonElement>('[data-m]').forEach(button => button.onclick = () => { cfg.mode = button.dataset.m as Config['mode']; lobby(); });
    app.querySelectorAll<HTMLSelectElement>('[data-k]').forEach(select => select.onchange = () => {
        const key = select.dataset.k as keyof Config;
        const value = Number.isNaN(Number(select.value)) ? select.value : Number(select.value);
        Object.assign(cfg, { [key]: value });
        lobby();
    });
    app.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-f]').forEach(input => {
        input.oninput = () => {
            const row = input.closest<HTMLElement>('[data-i]');
            if (!row) return;
            const player = cfg.p[Number(row.dataset.i)];
            const key = input.dataset.f as keyof PlayerConfig;
            Object.assign(player, { [key]: input instanceof HTMLInputElement && input.type === 'checkbox' ? input.checked : input.value });
        };
        if (input instanceof HTMLInputElement && input.type === 'color') input.onchange = () => lobby();
    });
    document.getElementById('go')!.onclick = start;
};
function start(): void {
    prepareAudio();
    wallLegalCache.clear();
    const N = count(), team = cfg.mode === 'team', T = cfg.teams, center = N > 2;
    const W = center ? cfg.big : cfg.size, H = W;
    const cx = (W - 1) / 2, cy = (H - 1) / 2;
    let spots: [number, number][] = N === 2 ? [[cx, H - 1], [cx, 0]] : [[cx, H - 1], [W - 1, cy], [cx, 0], [0, cy]];
    // Équipes : deux pions côte à côte sur chaque point de départ
    if (team) {
        const bases: [number, number, number, number][] = [[cx, H - 1, 1, 0], [cx, 0, 1, 0], [0, cy, 0, 1], [W - 1, cy, 0, 1]];
        const sh = 1 + Math.floor(Math.random() * (T - 1));
        spots = Array.from({ length: N }, (_, i) => {
            const t = i % T, second = i >= T, s = second && cfg.spawn === 'mixed' ? (t + sh) % T : t;
            const [x, y, dx, dy] = bases[s], d = second ? 1 : -1;
            return [x + d * dx, y + d * dy];
        });
    }
    const pawns: Pawn[] = cfg.p.slice(0, N).map((player, i) => ({
        ...player, team: team ? i % T : i, color: team ? cfg.p[i % T].color : player.color, walls: cfg.walls,
        at: spots[i].join(), done: false,
        goal: center ? id => id === cx + ',' + cy : (y => id => Number(id.split(',')[1]) === y)(i ? H - 1 : 0)
    }));
    G = { W, H, cx, cy, center, pawns, turn: 0, walls: [], blocked: new Set<string>(), over: '', msg: '', deadline: Date.now() + 30000 };
    draw(); bot();
}
const edge = (a: string, b: string): string => a < b ? a + '|' + b : b + '|' + a;
function nb(id: string): string[] {
    const [x, y] = id.split(',').map(Number);
    return [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]
        .filter(([a, b]) => a >= 0 && b >= 0 && a < G.W && b < G.H)
        .map(cell => cell.join()).filter(other => !G.blocked.has(edge(id, other)));
}
function dist(p: Pawn, from = p.at): number | null {
    const queue = [from], distances: Record<string, number> = { [from]: 0 };
    for (const id of queue) {
        if (p.goal(id)) return distances[id];
        for (const other of nb(id)) if (!(other in distances)) { distances[other] = distances[id] + 1; queue.push(other); }
    }
    return null;
}
function moves(p: Pawn): string[] {
    const busy = new Set(G.pawns.filter(other => !other.done && other !== p).map(other => other.at)), result = new Set<string>();
    for (const adjacent of nb(p.at)) {
        if (!busy.has(adjacent)) { result.add(adjacent); continue; }
        const [x, y] = p.at.split(',').map(Number), [ax, ay] = adjacent.split(',').map(Number), dx = ax - x, dy = ay - y;
        const behind = `${ax + dx},${ay + dy}`;
        if (nb(adjacent).includes(behind) && !busy.has(behind)) { result.add(behind); continue; }
        for (const side of nb(adjacent)) {
            if (side === p.at || busy.has(side)) continue;
            const [sx, sy] = side.split(',').map(Number);
            if ((sx - ax) * dx + (sy - ay) * dy === 0) result.add(side);
        }
    }
    return [...result];
}
// Mur de 2 cases centré sur l'intersection (x,y)
const keys = (wall: Wall): string[] => {
    const { x, y } = wall, cell = (a: number, b: number) => a + ',' + b;
    return wall.o === 'h'
        ? [edge(cell(x - 1, y - 1), cell(x - 1, y)), edge(cell(x, y - 1), cell(x, y))]
        : [edge(cell(x - 1, y - 1), cell(x, y - 1)), edge(cell(x - 1, y), cell(x, y))];
};
const wallLegalCache = new Map<string, boolean>();
function legal(wall: Wall): boolean {
    const key = `${wall.x},${wall.y},${wall.o}`;
    if (wallLegalCache.has(key)) return wallLegalCache.get(key)!;
    if (wall.x < 1 || wall.y < 1 || wall.x >= G.W || wall.y >= G.H) { wallLegalCache.set(key, false); return false; }
    if (G.walls.some(existing => existing.x === wall.x && existing.y === wall.y) || keys(wall).some(edgeKey => G.blocked.has(edgeKey))) {
        wallLegalCache.set(key, false); return false;
    }
    const added = keys(wall); added.forEach(edgeKey => G.blocked.add(edgeKey));
    const ok = G.pawns.every(player => player.done || dist(player) !== null);
    added.forEach(edgeKey => G.blocked.delete(edgeKey));
    wallLegalCache.set(key, ok);
    return ok;
}
function place(wall: Wall): void {
    const player = G.pawns[G.turn];
    playSound('wall');
    keys(wall).forEach(edgeKey => G.blocked.add(edgeKey));
    G.walls.push({ ...wall, color: player.color }); G.fresh = true; player.walls--; wallLegalCache.clear(); next();
}
let move = (id: string): void => {
    const player = G.pawns[G.turn]; G.anim = { i: G.turn, from: player.at }; player.at = id;
    playSound('move', G.turn);
    if (player.goal(id)) {
        player.done = true;
        G.over = cfg.mode === 'team'
            ? 'Équipe ' + (player.team + 1) + ' gagne ! (' + G.pawns.filter(other => other.team === player.team).map(other => other.name).join(' et ') + ')'
            : player.name + ' gagne !';
    }
    wallLegalCache.clear(); next();
};
// Compte à rebours : à zéro, le tour passe
setInterval(() => {
    if (!G || G.over) return;
    const left = Math.max(0, G.deadline - Date.now());
    if (!left) {
        const name = G.pawns[G.turn].name; next(); G.msg = 'Temps écoulé pour ' + name + '.';
        const message = app.querySelector<HTMLElement>('.msg'); if (message) message.textContent = G.msg;
        return;
    }
    showTime(left);
}, 100);
function showTime(left: number): void {
    const avatar = app.querySelector<HTMLElement>('.pc.act .av'), counter = document.getElementById('count');
    if (!avatar || !counter || G.over) return;
    const seconds = Math.ceil(left / 1000);
    avatar.style.setProperty('--t', left / 30000 + 'turn'); avatar.classList.toggle('low', seconds <= 5);
    const value = seconds <= 5 && seconds > 0 ? String(seconds) : '';
    if (counter.textContent !== value) {
        counter.replaceChildren();
        if (value) { const bold = document.createElement('b'); bold.textContent = value; counter.append(bold); }
    }
}
function next(): void {
    G.msg = ''; G.deadline = Date.now() + 30000;
    if (!G.over) do G.turn = (G.turn + 1) % G.pawns.length; while (G.pawns[G.turn].done);
    draw(); bot();
}
function bot(): void {
    const game = G, player = game.pawns[game.turn];
    if (game.over || !player.bot) return;
    setTimeout(() => {
        if (G !== game) return;
        const mine = dist(player), opponents = game.pawns.filter(other => other.team !== player.team && !other.done)
            .map(other => [other, dist(other)] as const).sort((a, b) => (a[1] ?? Infinity) - (b[1] ?? Infinity))[0];
        if (!opponents || opponents[1] === null) return;
        const [opponent, opponentDistance] = opponents;
        if (player.walls && opponentDistance <= (mine ?? Infinity) && Math.random() < .6) {
            let best: Wall | undefined, gain = 0;
            for (let x = 1; x < game.W; x++) for (let y = 1; y < game.H; y++) for (const orientation of ['h', 'v'] as const) {
                const wall: Wall = { x, y, o: orientation }; if (!legal(wall)) continue;
                const added = keys(wall); added.forEach(edgeKey => game.blocked.add(edgeKey));
                const score = (dist(opponent) ?? -Infinity) - opponentDistance - ((dist(player) ?? Infinity) - (mine ?? Infinity));
                added.forEach(edgeKey => game.blocked.delete(edgeKey));
                if (score > gain) { gain = score; best = wall; }
            }
            if (best) return place(best);
        }
        const available = moves(player).sort((a, b) => (dist(player, a) ?? Infinity) - (dist(player, b) ?? Infinity));
        available.length ? move(available[0]) : next();
    }, 500);
}
const bar = (wall: Wall, color: string, extra = ''): string => `<rect x="${wall.o === 'h' ? wall.x - .94 : wall.x - .11}" y="${wall.o === 'h' ? wall.y - .11 : wall.y - .94}" width="${wall.o === 'h' ? 1.88 : .22}" height="${wall.o === 'h' ? .22 : 1.88}" rx=".11" fill="${color}" ${extra}/>`;
function draw(): void {
    const player = G.pawns[G.turn], { W, H, cx, cy } = G, human = !G.over && !player.bot, can = human ? moves(player) : [];
    let cells = '';
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) cells += `<rect data-c="${x},${y}" x="${x + .06}" y="${y + .06}" width=".88" height=".88" rx=".18" fill="var(--cell)"/>`;
    const goalBands = G.pawns.length === 2
        ? `<defs>
<linearGradient id="goal-player" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${G.pawns[0].color}" stop-opacity=".42"/><stop offset="1" stop-color="${G.pawns[0].color}" stop-opacity=".06"/></linearGradient>
<linearGradient id="goal-opponent" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${G.pawns[1].color}" stop-opacity=".06"/><stop offset="1" stop-color="${G.pawns[1].color}" stop-opacity=".42"/></linearGradient>
</defs><g pointer-events="none"><rect x="0" y="0" width="${W}" height="2" fill="url(#goal-player)"/><rect x="0" y="${H - 2}" width="${W}" height="2" fill="url(#goal-opponent)"/><rect x="0" y="0" width="${W}" height=".09" fill="${G.pawns[0].color}" opacity=".9"/><rect x="0" y="${H - .09}" width="${W}" height=".09" fill="${G.pawns[1].color}" opacity=".9"/></g>`
        : '';
    app.innerHTML = `<div class="turn"><b id="who"></b><div><button id="re">Rejouer</button><button id="lb">Salle</button></div></div>
<div class="score">${G.pawns.map(pawn => `<div class="pc${pawn === player ? ' act' : ''}" style="--pc:${pawn.color}"><div class="av"><b></b></div><div class="info"><span></span></div><em aria-label="${pawn.walls} murs restants"><s></s>${pawn.walls}</em></div>`).join('')}</div><div id="count" aria-live="assertive"></div>
<svg viewBox="-.3 -.3 ${W + .6} ${H + .6}">${cells}
${goalBands}
${G.center ? `<g pointer-events="none"><rect x="${cx + .06}" y="${cy + .06}" width=".88" height=".88" rx=".16" fill="#f5b800" opacity=".5"/><text x="${cx + .5}" y="${cy + .77}" font-size=".76" text-anchor="middle" fill="#17201d">★</text></g>` : ''}
${can.map(id => { const [x, y] = id.split(',').map(Number); return `<circle opacity=".55" cx="${x + .5}" cy="${y + .5}" r=".17" fill="${player.color}" pointer-events="none"/>`; }).join('')}
${G.walls.map((wall, i) => bar(wall, wall.color ?? player.color, 'class="wall' + (G.fresh && i === G.walls.length - 1 ? ' new' : '') + '"')).join('')}
${G.pawns.filter(pawn => !pawn.done || G.over).map(pawn => { const [x, y] = pawn.at.split(',').map(Number); return `<g data-p="${G.pawns.indexOf(pawn)}" pointer-events="none"><g class="ball"><circle cx="${x + .5}" cy="${y + .5}" r=".37" fill="${pawn.color}" stroke="${pawn === player ? 'var(--ink)' : '#fff6'}" stroke-width=".09"/><ellipse cx="${x + .38}" cy="${y + .34}" rx=".12" ry=".07" fill="#fff8"/><text x="${x + .5}" y="${y + .66}" font-size=".43" text-anchor="middle" fill="#fff">${pawn.icon || (cfg.mode === 'team' ? (G.pawns.indexOf(pawn) < cfg.teams ? 'A' : 'B') : '')}</text></g></g>`; }).join('')}
<g id="ghost" pointer-events="none"></g></svg>
<div class="dock">${!G.over && player.walls ? (['h', 'v'] as const).map(orientation => `<div class="drag${human ? '' : ' locked'}" data-o="${orientation}" aria-label="Mur ${orientation === 'h' ? 'horizontal' : 'vertical'}"${human ? '' : ' aria-disabled="true"'}><i class="${orientation}" style="background:${player.color}"></i></div>`).join('') : ''}</div>
<div class="msg"></div>
${G.over ? '<div class="win-overlay"><section class="win-dialog" id="results" role="dialog" aria-modal="true" aria-labelledby="win-title" aria-describedby="rank-title"><div class="winner-banner"><span class="trophy" aria-hidden="true">★</span><h2 id="win-title"></h2></div><h3 id="rank-title">Classement final</h3><ol class="rank-list"></ol><div class="result-actions"><button id="end-replay" class="primary-action">Rejouer</button><button id="end-quit" class="secondary-action">Quitter</button></div></section></div>' : ''}`;
    app.querySelector<HTMLElement>('.msg')!.textContent = G.msg || (human ? 'Touche une case pour avancer, ou glisse un mur sur le plateau.' : '');
    app.querySelectorAll<HTMLElement>('.pc').forEach((element, i) => {
        const name = G.pawns[i].name.trim() || '?', words = name.split(/\s+/);
        element.querySelector('span')!.textContent = name;
        element.querySelector('.av b')!.textContent = (words.length > 1 ? [...words[0]][0] + [...words[words.length - 1]][0] : [...name].slice(0, 2).join('')).toUpperCase();
    });
    if (G.over) {
        const winner = G.pawns[G.turn];
        const others = G.pawns.filter(pawn => pawn !== winner)
            .map(pawn => ({ pawn, distance: dist(pawn) ?? 0 }))
            .sort((a, b) => a.distance - b.distance);
        q<HTMLElement>('#win-title').textContent = G.over;
        const list = q<HTMLOListElement>('.rank-list');
        const ranked = [{ pawn: winner, distance: 0 }, ...others];
        ranked.forEach(({ pawn, distance }, index) => {
            const row = document.createElement('li');
            row.className = index === 0 ? 'rank-winner' : '';
            row.style.setProperty('--rank-color', pawn.color);
            const badge = document.createElement('b');
            badge.className = 'rank-number';
            badge.textContent = index === 0 ? '★' : String(index + 1);
            const details = document.createElement('span');
            details.className = 'rank-details';
            const name = document.createElement('strong');
            name.textContent = pawn.name;
            const status = document.createElement('small');
            status.textContent = index === 0
                ? (cfg.mode === 'team' ? `Vainqueur · équipe ${pawn.team + 1}` : 'Vainqueur')
                : `${distance} case${distance > 1 ? 's' : ''} de l’objectif${index === ranked.length - 1 ? ' · le plus loin' : ''}`;
            details.append(name, status);
            row.append(badge, details);
            list.append(row);
        });
        document.getElementById('end-replay')!.onclick = start;
        document.getElementById('end-quit')!.onclick = home;
        document.getElementById('end-replay')!.focus();
    }
    // Une rangée de joueurs de chaque côté du plateau
    const top = app.querySelector<HTMLElement>('.score')!, bottom = top.cloneNode(false) as HTMLElement;
    [...top.children].filter((_, i) => i % 2 === 0).forEach(element => bottom.append(element));
    app.querySelector('svg')!.after(bottom);
    const nav = app.querySelector<HTMLElement>('.turn>div')!; nav.className = 'nav'; app.append(nav);
    document.getElementById('who')!.textContent = G.over || 'Au tour de ' + player.name + (cfg.mode === 'team' ? ' (équipe ' + (player.team + 1) + ')' : '');
    document.getElementById('re')!.onclick = start; showTime(Math.max(0, G.deadline - Date.now()));
    // Glissade avec petit saut
    if (G.anim) {
        const { i, from } = G.anim, pawnElement = app.querySelector<SVGGElement>(`[data-p="${i}"]`);
        if (pawnElement) {
            const [a, b] = from.split(',').map(Number), [c, d] = G.pawns[i].at.split(',').map(Number), options: KeyframeAnimationOptions = { duration: 320, easing: 'cubic-bezier(.4,0,.2,1)' };
            pawnElement.parentNode!.insertBefore(pawnElement, pawnElement.parentNode!.querySelector('#ghost'));
            pawnElement.animate([{ transform: `translate(${a - c}px,${b - d}px)` }, { transform: 'translate(0px,0px)' }], options);
            pawnElement.firstElementChild!.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: .5 }, { transform: 'scale(1)' }], options);
        }
    }
    G.anim = undefined; G.fresh = false; document.getElementById('lb')!.onclick = lobby;
    const svg = app.querySelector<SVGSVGElement>('svg')!, ghost = svg.querySelector<SVGGElement>('#ghost')!;
    svg.onclick = event => {
        const id = (event.target as SVGElement).dataset.c;
        if (human && id && can.includes(id)) move(id);
    };
    app.querySelectorAll<HTMLElement>('.drag').forEach(drag => {
        let wall: Wall | null = null;
        const at = (event: PointerEvent): Wall | null => {
            const matrix = svg.getScreenCTM(); if (!matrix) return null;
            const lift = event.pointerType === 'touch' ? 55 : 0;
            const point = new DOMPoint(event.clientX, event.clientY - lift).matrixTransform(matrix.inverse());
            if (point.x < 0 || point.y < 0 || point.x > W || point.y > H) return null;
            return { o: drag.dataset.o as Wall['o'], x: Math.min(W - 1, Math.max(1, Math.round(point.x))), y: Math.min(H - 1, Math.max(1, Math.round(point.y))) };
        };
        drag.onpointerdown = event => { if (!human) return; drag.setPointerCapture(event.pointerId); event.preventDefault(); };
        drag.onpointermove = event => {
            if (!human || !drag.hasPointerCapture(event.pointerId)) return;
            wall = at(event); ghost.innerHTML = wall ? bar(wall, legal(wall) ? player.color : '#888', 'opacity=".6"') : '';
        };
        drag.onpointerup = event => {
            if (!human) return;
            wall = at(event); ghost.innerHTML = ''; if (!wall) return;
            if (legal(wall)) place(wall);
            else { G.msg = 'Mur impossible ici (il croise un mur ou ferme un chemin).'; draw(); }
        };
        drag.onpointercancel = () => { ghost.innerHTML = ''; };
    });
}
// Accueil, profil et salon
const me = { name: 'Joueur 1', color: '#e5484d', icon: '', played: 0, wins: 0 };
try {
    const saved = JSON.parse(localStorage.getItem('muraille-profil') ?? '{}') as Record<string, unknown>;
    if (typeof saved.name === 'string') me.name = saved.name.trim().slice(0, 14) || 'Joueur 1';
    if (typeof saved.color === 'string' && /^#[\da-f]{6}$/i.test(saved.color)) me.color = saved.color;
    if (typeof saved.icon === 'string' && ['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].includes(saved.icon)) me.icon = saved.icon;
    if (typeof saved.played === 'number' && Number.isSafeInteger(saved.played) && saved.played >= 0) me.played = saved.played;
    if (typeof saved.wins === 'number' && Number.isSafeInteger(saved.wins) && saved.wins >= 0) me.wins = Math.min(saved.wins, me.played);
} catch { /* Profil local illisible : on conserve le profil par défaut. */ }
const save = (): void => { try { localStorage.setItem('muraille-profil', JSON.stringify(me)); } catch { /* Stockage local indisponible. */ } };
const apply = (): void => { Object.assign(cfg.p[0], { name: me.name, color: me.color, icon: me.icon, bot: false }); };
const q = <T extends Element = HTMLElement>(selector: string): T => app.querySelector<T>(selector)!;
function screen(html: string): void { G = null!; app.innerHTML = html; const back = q<HTMLButtonElement>('.back'); if (back) back.onclick = home; }
const head = (title: string): string => `<div class="head"><button class="back" aria-label="Retour">‹</button><b>${title}</b></div>`;
const icons: Record<string, string> = {
    online: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3-3-3 15 0 18"/>',
    robot: '<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 8V4M9 13v2M15 13v2"/>',
    friends: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-8 12-8 12 0M16 5a3.5 3.5 0 010 6M17 14c3 0 4 3 4 6"/>',
    room: '<path d="M12 5v14M5 12h14"/>'
};
const item = (id: string, title: string, description: string): string => `<button class="item" id="${id}"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true">${icons[id]}</svg><b>${title}</b><small>${description}</small></button>`;
function home(): void {
    screen(`<div class="home"><aside><strong>Muraille</strong><small>Mon profil</small><label>Pseudo<input id="pn" maxlength="14"></label><label>Couleur<input type="color" id="pc" value="${me.color}"></label><label>Motif<select id="pi">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(icon => `<option value="${icon}"${me.icon === icon ? ' selected' : ''}>${icon || 'Initiales'}</option>`).join('')}</select></label><small>Statistiques contre robot</small><div class="st"><span><b>${me.played}</b>parties</span><span><b>${me.wins}</b>victoires</span></div></aside><div class="col"><button class="me" id="prof"><i></i><span><b></b><small>${me.wins} victoire${me.wins > 1 ? 's' : ''} sur ${me.played} partie${me.played > 1 ? 's' : ''}</small></span><em>Profil ›</em></button>
<div class="menu">${item('online', 'En ligne', 'Affronter un joueur au hasard')}${item('robot', 'Contre un robot', 'S’entraîner en solo')}${item('friends', 'Avec des amis', 'Sur le même écran')}${item('room', 'Créer un salon', 'Inviter avec un code')}</div><details><summary>Comment jouer ?</summary><p>À ton tour, tu as 30 secondes pour avancer d’une case ou glisser un mur de 2 cases. Un mur ne peut jamais fermer complètement un chemin.</p></details></div></div>`);
    q<HTMLInputElement>('#pn').value = me.name;
    for (const [selector, key] of [['#pn', 'name'], ['#pc', 'color'], ['#pi', 'icon']] as const) {
        const input = q<HTMLInputElement | HTMLSelectElement>(selector);
        input.oninput = event => { me[key] = (event.currentTarget as HTMLInputElement).value; save(); };
        input.onchange = home;
    }
    q('.me b').textContent = me.name;
    const avatar = q<HTMLElement>('.me i'); avatar.textContent = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase(); avatar.style.background = me.color;
    q<HTMLButtonElement>('#prof').onclick = () => matchMedia('(min-width:760px)').matches ? q<HTMLInputElement>('#pn').focus() : profile();
    q<HTMLButtonElement>('#online').onclick = matchmaking;
    q<HTMLButtonElement>('#room').onclick = () => { apply(); cfg.code = Math.random().toString(36).slice(2, 8).toUpperCase(); cfg.menu = false; salon(); }; cfg.salon = false;
    for (const solo of [true, false]) q<HTMLButtonElement>(solo ? '#robot' : '#friends').onclick = () => {
        apply(); cfg.solo = solo;
        cfg.p.forEach((player, i) => { player.bot = solo && i > 0; if (i) player.name = 'Joueur ' + (i + 1); });
        lobby();
    };
}
// Le matchmaking reste indisponible tant qu’un service temps réel n’est pas configuré.
function matchmaking(): void {
    screen(head('En ligne') + `<div class="mm"><div class="me"><i></i><span><b></b><small>${me.wins} victoire${me.wins > 1 ? 's' : ''}</small></span></div><h2>Matchmaking indisponible</h2><div class="status" role="status">Le jeu en ligne n’est pas encore configuré. Un serveur temps réel est nécessaire pour trouver des joueurs et synchroniser les parties.</div><p class="note">Tu peux déjà jouer contre un robot ou avec des amis sur le même écran.</p></div>`);
    q('.me b').textContent = me.name;
    const initials = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase();
    q<HTMLElement>('.me i').textContent = initials; q<HTMLElement>('.me i').style.background = me.color;
}
// Salon privé : l’hôte règle la partie (les invitations nécessitent un serveur)
function salon(): void {
    const team = cfg.mode === 'team', N = count(), sk = N > 2 ? 'big' : 'size';
    const sel = (id: string, vals: [string | number, string][], current: number | string): string => `<select id="${id}">${vals.map(([value, title]) => `<option value="${value}"${current == value ? ' selected' : ''}>${title}</option>`).join('')}</select>`;
    const card = (i: number): string => i ? `<div class="slot wait"><i></i><span>Place libre</span></div>` : `<div class="slot you"><i></i><span></span><em>Hôte</em></div>`;
    const seats = [...Array(N).keys()];
    const players = team
        ? `<div class="teams">${[...Array(cfg.teams).keys()].map(t => `<section style="--tc:${cfg.p[t].color}"><b>Équipe ${t + 1}</b>${seats.filter(i => i % cfg.teams === t).map(card).join('')}</section>`).join('')}</div>`
        : `<div class="slots">${seats.map(card).join('')}</div>`;
    screen(head('Salon') + `<div class="salon"><div class="info"><div class="code"><small>Code du salon</small><strong>${cfg.code}</strong></div><button id="gear" aria-label="Paramètres" aria-expanded="${cfg.menu}">⚙</button>
<dl>${[['Type', team ? 'Équipes' : 'Solo'], ['Joueurs', '1 / ' + N], ['Murs', cfg.walls], ['Terrain', cfg[sk] + '×' + cfg[sk]]].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl></div>
${players}
${cfg.menu ? `<div class="menux">
<label>Type de match${sel('mt', [['classic', 'Solo'], ['team', 'Équipes de 2']], cfg.mode)}<small>Chacun pour soi ou à deux.</small></label>
<label>Taille du terrain${sel('mz', (N > 2 ? [15, 17, 19, 21] : [9, 11, 13, 15]).map(v => [v, v + '×' + v]), cfg[sk])}<small>Plus grand, partie plus longue.</small></label>
<label>Nombre de joueurs${sel('mn', (team ? [4, 6, 8] : [2, 4]).map(v => [v, String(v)]), N)}<small>Places dans le salon.</small></label>
<label>Murs par joueur<input id="mw" type="number" min="5" max="20" value="${cfg.walls}"><small>Écris un nombre de 5 à 20.</small></label>
${team ? `<label class="chk"><input id="ms" type="checkbox"${cfg.spawn === 'mixed' ? ' checked' : ''}><span>Alliés séparés<small>Tu démarres à côté d’un ennemi au hasard.</small></span></label>` : ''}</div>` : ''}
<button id="play" class="go">Lancer la partie</button><p class="note">Les invitations ne sont pas encore branchées : les places libres seront jouées par des robots.</p></div>`);
    q<HTMLElement>('.you span').textContent = me.name;
    const avatar = q<HTMLElement>('.you i'); avatar.textContent = me.icon || [...me.name.trim() || '?'].slice(0, 2).join('').toUpperCase(); avatar.style.background = team ? cfg.p[0].color : me.color;
    q<HTMLButtonElement>('#gear').onclick = () => { cfg.menu = !cfg.menu; salon(); };
    const on = (selector: string, handler: (element: HTMLSelectElement | HTMLInputElement) => void): void => {
        const element = app.querySelector<HTMLSelectElement | HTMLInputElement>(selector);
        if (element) element.onchange = () => { handler(element); salon(); };
    };
    on('#mt', element => cfg.mode = element.value as Config['mode']);
    on('#mz', element => Object.assign(cfg, { [sk]: Number(element.value) }));
    on('#mn', element => team ? cfg.teams = Number(element.value) / 2 : cfg.players = Number(element.value));
    on('#mw', element => cfg.walls = Math.min(20, Math.max(5, Math.round(Number(element.value)) || 8)));
    on('#ms', element => cfg.spawn = (element as HTMLInputElement).checked ? 'mixed' : 'together');
    q<HTMLButtonElement>('#play').onclick = () => {
        cfg.solo = false; cfg.salon = true;
        cfg.p.forEach((player, i) => { player.bot = i > 0; if (i) player.name = 'Robot ' + i; });
        start();
    };
}
function profile(): void {
    screen(head('Mon profil') + `<div class="list"><label class="set">Pseudo<input id="pn" maxlength="14"></label><label class="set">Couleur<input type="color" id="pc" value="${me.color}"></label><label class="set">Motif<select id="pi">${['', '★', '♥', '⚡', '🔥', '🐱', '👑', '🍀'].map(icon => `<option value="${icon}"${me.icon === icon ? ' selected' : ''}>${icon || 'Initiales'}</option>`).join('')}</select></label></div>
<div class="list"><div>Parties contre robot : ${me.played}</div><div>Victoires : ${me.wins}</div></div>`);
    q<HTMLInputElement>('#pn').value = me.name;
    for (const [selector, key] of [['#pn', 'name'], ['#pc', 'color'], ['#pi', 'icon']] as const) {
        q<HTMLInputElement | HTMLSelectElement>(selector).oninput = event => { me[key] = (event.currentTarget as HTMLInputElement).value; save(); };
    }
}
const baseLobby = lobby;
lobby = function (): void {
    if (cfg.salon) return salon();
    baseLobby(); app.insertAdjacentHTML('afterbegin', head(cfg.solo ? 'Contre un robot' : 'Avec des amis'));
    q<HTMLButtonElement>('.back').onclick = home;
};
const baseMove = move;
move = function (id: string): void {
    const game = G; baseMove(id);
    if (game.over && cfg.solo) { me.played++; if (game.pawns[game.turn].team === game.pawns[0].team) me.wins++; save(); }
};
home();
