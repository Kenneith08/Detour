// Règles pures de Muraille — sérialisable, aucun DOM / Audio / navigateur / Node.
// Coordonnées : x vers la droite, y vers le bas. Une case s'identifie par "x,y".
// Un mur de 2 cases est centré sur une intersection (x,y), avec 1 <= x < W et 1 <= y < H.
// 'h' : il bloque les arêtes verticales entre (x-1,y-1)-(x-1,y) et (x,y-1)-(x,y).
// 'v' : il bloque les arêtes horizontales entre (x-1,y-1)-(x,y-1) et (x-1,y)-(x,y).

export type Orientation = 'h' | 'v';

export type Wall = { x: number; y: number; o: Orientation };

/** Objectif représenté en données pour rester sérialisable (pas de callback JavaScript). */
export type Goal = { kind: 'center'; x: number; y: number } | { kind: 'row'; row: number };

function reachesGoal(goal: Goal, id: string): boolean {
	const [x, y] = id.split(',').map(Number);
	return goal.kind === 'center' ? x === goal.x && y === goal.y : y === goal.row;
}

/** Case occupée par un pion, sa ressource de murs, son équipe et sa description de victoire. */
export type Pawn = {
	team: number;
	walls: number;
	at: string;
	done: boolean;
	goal: Goal;
	name: string;
	difficulty: 'easy' | 'normal' | 'hard' | 'extreme';
};

export type GameState = {
	mode: 'classic' | 'team';
	W: number; H: number; cx: number; cy: number; center: boolean;
	pawns: Pawn[]; turn: number;
	walls: Wall[]; blocked: Set<string>; over: string; msg: string; deadline: number;
};

export type Move =
	| { kind: 'pawn'; to: string }
	| { kind: 'wall'; wall: Wall };

export type Config = {
	mode: 'classic' | 'team';
	players: number; teams: number; size: number; big: number; hex: number; walls: number;
	win: string; spawn: 'together' | 'mixed';
	p: { name: string; color: string; icon: string; bot: boolean; difficulty: 'easy' | 'normal' | 'hard' | 'extreme' }[];
};

/** Hazard déterministe destiné à être remplacé par un tirage déjà effectué par l'interface. */
export type Draw = { random: () => number };

function cell(x: number, y: number): string {
	return `${x},${y}`;
}

function parse(id: string): [number, number] {
	const [x, y] = id.split(',').map(Number);
	return [x, y];
}

/** Arête entre deux cases adjacentes, normalisée indépendamment de l'ordre. */
export function edge(a: string, b: string): string {
	return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** Cases voisines accessibles depuis `id` en tenant compte des murs. */
export function neighbors(state: GameState, id: string): string[] {
	const [x, y] = parse(id);
	return [[x, y - 1], [x + 1, y], [x, y + 1], [x - 1, y]]
		.filter(([a, b]) => a >= 0 && b >= 0 && a < state.W && b < state.H)
		.map(([a, b]) => cell(a, b))
		.filter(other => !state.blocked.has(edge(id, other)));
}

/** Deux arêtes de 2 cases centrées sur l'intersection (x,y). */
export function wallEdges(wall: Wall): string[] {
	const { x, y, o } = wall;
	const c = (a: number, b: number) => cell(a, b);
	if (o === 'h') {
		return [edge(c(x - 1, y - 1), c(x - 1, y)), edge(c(x, y - 1), c(x, y))];
	}
	return [edge(c(x - 1, y - 1), c(x, y - 1)), edge(c(x - 1, y), c(x, y))];
}

/** Nombre de joueurs actifs selon le mode. */
export function playerCount(config: Config): number {
	return config.mode === 'classic' ? config.players : config.teams * 2;
}

/** Objectif d'un pion selon le centre d'équipe et l'index de départ. */
export function goalFor(config: Config, index: number): Goal {
	const N = playerCount(config);
	const center = N > 2;
	const W = center ? config.big : config.size;
	const H = W;
	if (center) {
		return { kind: 'center', x: (W - 1) / 2, y: (H - 1) / 2 };
	}
	return { kind: 'row', row: index ? H - 1 : 0 };
}

/** Horodatage actuel, fourni par la couche interface pour garder les règles pures. */
export type Clock = { now: () => number };

/** Crée l'état initial à partir de la configuration et d'un tirage déterministe. */
export function createState(config: Config, draw: Draw, clock: Clock): GameState {
	const N = playerCount(config);
	const team = config.mode === 'team';
	const T = config.teams;
	const center = N > 2;
	const W = center ? config.big : config.size;
	const H = W;
	const cx = (W - 1) / 2;
	const cy = (H - 1) / 2;
	const spots = spawnPositions(config, draw);

	const pawns = config.p.slice(0, N).map((player, i) => ({
		team: team ? i % T : i,
		walls: config.walls,
		at: spots[i].join(),
		done: false,
		goal: goalFor(config, i),
		name: player.name,
		difficulty: player.difficulty,
	}));

	return {
		mode: config.mode,
		W, H, cx, cy, center,
		pawns, turn: 0,
		walls: [], blocked: new Set<string>(), over: '', msg: '',
		deadline: clock.now() + 30000,
	};
}

/** Cases de départ pour chaque pion, conforme à l'initialisation de l'interface. */
export function spawnPositions(config: Config, draw: Draw): [number, number][] {
	const N = playerCount(config);
	const team = config.mode === 'team';
	const T = config.teams;
	const center = N > 2;
	const W = center ? config.big : config.size;
	const H = W;
	const cx = (W - 1) / 2;
	const cy = (H - 1) / 2;
	let spots: [number, number][] = N === 2
		? [[cx, H - 1], [cx, 0]]
		: [[cx, H - 1], [W - 1, cy], [cx, 0], [0, cy]];

	if (team) {
		const bases: [number, number, number, number][] = [
			[cx, H - 1, 1, 0], [cx, 0, 1, 0], [0, cy, 0, 1], [W - 1, cy, 0, 1]
		];
		// Décalage aléatoire entre équipes, tiré explicitement pour rester déterministe.
		const sh = 1 + Math.floor(draw.random() * (T - 1));
		spots = Array.from({ length: N }, (_, i) => {
			const t = i % T;
			const second = i >= T;
			const s = second && config.spawn === 'mixed' ? (t + sh) % T : t;
			const [x, y, dx, dy] = bases[s];
			const d = second ? 1 : -1;
			return [x + d * dx, y + d * dy];
		});
	}

	return spots;
}

/** Distance minimale, en cases, d'une case jusqu'à l'objectif d'un pion. `null` si inaccessible. */
export function distance(state: GameState, pawn: Pawn, from: string = pawn.at): number | null {
	const queue = [from];
	const distances: Record<string, number> = { [from]: 0 };
	for (const id of queue) {
		if (reachesGoal(pawn.goal, id)) return distances[id];
		for (const other of neighbors(state, id)) {
			if (!(other in distances)) {
				distances[other] = distances[id] + 1;
				queue.push(other);
			}
		}
	}
	return null;
}

/** Cases de déplacement légales pour un pion, avec sauts par-dessus un autre pion. */
export function pawnMoves(state: GameState, pawn: Pawn): string[] {
	const busy = new Set(state.pawns.filter(other => !other.done && other !== pawn).map(other => other.at));
	const result = new Set<string>();

	for (const adjacent of neighbors(state, pawn.at)) {
		if (!busy.has(adjacent)) {
			result.add(adjacent);
			continue;
		}
		const [x, y] = parse(pawn.at);
		const [ax, ay] = parse(adjacent);
		const dx = ax - x;
		const dy = ay - y;
		const behind = cell(ax + dx, ay + dy);
		if (neighbors(state, adjacent).includes(behind) && !busy.has(behind)) {
			result.add(behind);
			continue;
		}
		for (const side of neighbors(state, adjacent)) {
			if (side === pawn.at || busy.has(side)) continue;
			const [sx, sy] = parse(side);
			if ((sx - ax) * dx + (sy - ay) * dy === 0) result.add(side);
		}
	}

	return [...result];
}

/** Vérifie qu'un mur est dans les limites et ne recouvre ni ne croise un mur existant. */
function wallShapeLegal(state: GameState, wall: Wall): boolean {
	if (wall.x < 1 || wall.y < 1 || wall.x >= state.W || wall.y >= state.H) return false;
	if (state.walls.some(existing => existing.x === wall.x && existing.y === wall.y)) return false;
	return !wallEdges(wall).some(edgeKey => state.blocked.has(edgeKey));
}

/** Un mur ne peut pas priver un pion non terminé de chemin vers son objectif. */
function keepsAllPaths(state: GameState, wall: Wall): boolean {
	const added = wallEdges(wall);
	const blocked = new Set(state.blocked);
	added.forEach(edgeKey => blocked.add(edgeKey));
	const local: GameState = { ...state, blocked };
	const ok = local.pawns.every(player => player.done || distance(local, player) !== null);
	return ok;
}

/** Détermine si un mur peut être placé, limites et chemins compris. */
export function wallLegal(state: GameState, wall: Wall): boolean {
	if (!wallShapeLegal(state, wall)) return false;
	return keepsAllPaths(state, wall);
}

/** Nombre de murs restants du joueur courant. */
export function wallsRemaining(state: GameState): number {
	return state.pawns[state.turn].walls;
}

/**
 * État après le prochain tour : le tour passe circulairement, en sautant les pions terminés.
 * Reste sur le joueur courant si la partie est finie.
 */
export function nextTurn(state: GameState, clock: Clock): GameState {
	const clone: GameState = {
		...state,
		pawns: state.pawns.map(pawn => ({ ...pawn })),
		walls: [...state.walls],
		blocked: new Set(state.blocked),
	};
	if (clone.over) return clone;

	clone.msg = '';
	clone.deadline = clock.now() + 30000;
	do {
		clone.turn = (clone.turn + 1) % clone.pawns.length;
	} while (clone.pawns[clone.turn].done);
	return clone;
}

/**
 * État après le déplacement d'un pion. `to` doit être un coup légal retourné par `pawnMoves`.
 * Le pion est marqué terminé quand il atteint son objectif.
 */
export function movePawn(state: GameState, pawn: Pawn, to: string): GameState {
	const index = state.pawns.indexOf(pawn);
	const clone: GameState = {
		...state,
		pawns: state.pawns.map((p, i) => i === index ? { ...p } : p),
		walls: [...state.walls],
		blocked: new Set(state.blocked),
	};
	const moved = clone.pawns[index];
	moved.at = to;

	if (reachesGoal(moved.goal, to)) {
		moved.done = true;
		clone.over = clone.mode === 'team'
			? `Équipe ${moved.team + 1} gagne ! (${clone.pawns.filter(other => other.team === moved.team).map(other => other.name).join(' et ')})`
			: `${moved.name} gagne !`;
	}

	return nextTurn(clone);
}

/**
 * État après le placement d'un mur par un joueur. La ressource du joueur est décrémentée.
 * Le mur est stocké sans couleur (donnée d'affichage gérée par la couche interface).
 * L'appelant doit s'assurer que `wallLegal(state, wall)` est vrai.
 */
export function placeWall(state: GameState, player: Pawn, wall: Wall): GameState {
	const index = state.pawns.indexOf(player);
	const clone: GameState = {
		...state,
		pawns: state.pawns.map((p, i) => i === index ? { ...p } : p),
		walls: [...state.walls],
		blocked: new Set(state.blocked),
	};
	const mover = clone.pawns[index];
	wallEdges(wall).forEach(edgeKey => clone.blocked.add(edgeKey));
	clone.walls.push({ ...wall });
	mover.walls--;
	return nextTurn(clone);
}

/** Victoire en solo : un pion terminé suffit à finir la partie. */
export function soloVictory(state: GameState): boolean {
	return state.pawns.some(pawn => pawn.done);
}

/** Victoire en équipe : le premier pion d'une équipe termine la partie. */
export function teamVictory(state: GameState): boolean {
	return state.pawns.some(pawn => pawn.done);
}

/** Victoire selon le mode configuré. */
export function isGameOver(state: GameState): boolean {
	return state.over !== '';
}
