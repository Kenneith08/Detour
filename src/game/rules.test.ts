import { describe, expect, it } from 'vitest';

import {
	createState,
	pawnMoves,
	wallLegal,
	movePawn,
	placeWall,
	nextTurn,
	soloVictory,
	teamVictory,
	isGameOver,
	playerCount,
	goalFor,
	spawnPositions,
	neighbors,
	wallEdges,
	distance,
	edge,
	type Config,
	type GameState,
	type Pawn,
	type Draw,
} from './rules';

function fixedDraw(value: number): Draw {
	return { random: () => value };
}

function classicConfig(): Config {
	return {
		mode: 'classic',
		players: 2, teams: 2, size: 9, big: 15, hex: 5, walls: 8,
		win: 'one', spawn: 'together',
		p: [
			{ name: 'Joueur 1', color: '#e5484d', icon: '', bot: false, difficulty: 'normal' },
			{ name: 'Joueur 2', color: '#3b82f6', icon: '', bot: false, difficulty: 'normal' },
		],
	};
}

function teamConfig(): Config {
	return {
		mode: 'team',
		players: 4, teams: 2, size: 9, big: 15, hex: 5, walls: 8,
		win: 'one', spawn: 'together',
		p: [
			{ name: 'A1', color: '#e5484d', icon: '', bot: false, difficulty: 'normal' },
			{ name: 'A2', color: '#e5484d', icon: '', bot: false, difficulty: 'normal' },
			{ name: 'B1', color: '#3b82f6', icon: '', bot: false, difficulty: 'normal' },
			{ name: 'B2', color: '#3b82f6', icon: '', bot: false, difficulty: 'normal' },
		],
	};
}

function minimal(
	overrides: Partial<GameState> & { pawns?: Partial<Pawn>[] } = {}
): GameState {
	const base = classicConfig();
	const state: GameState = {
		mode: 'classic',
		W: 9, H: 9, cx: 4, cy: 4, center: false,
		pawns: [
			{ team: 0, walls: 3, at: '4,4', done: false, goal: goalFor(base, 0), name: 'A' },
			{ team: 1, walls: 3, at: '4,0', done: false, goal: goalFor(base, 1), name: 'B' },
		],
		turn: 0,
		walls: [],
		blocked: new Set<string>(),
		over: '', msg: '',
		deadline: 0,
	};
	if (overrides.pawns) {
		state.pawns = overrides.pawns.map((partial, i) => ({
			team: partial.team ?? i % 2,
			walls: partial.walls ?? 3,
			at: partial.at ?? '4,4',
			done: partial.done ?? false,
			goal: partial.goal ?? goalFor(base, i),
			name: partial.name ?? `J${i}`,
		}));
		delete overrides.pawns;
	}
	Object.assign(state, overrides);
	return state;
}

describe('coordonnees et arêtes', () => {
	it('normalise une arête dans les deux sens', () => {
		expect(edge('1,2', '3,4')).toBe('1,2|3,4');
		expect(edge('3,4', '1,2')).toBe('1,2|3,4');
	});

	it('donne les deux arêtes d un mur horizontal', () => {
		expect(wallEdges({ x: 3, y: 3, o: 'h' })).toEqual([
			'2,2|2,3',
			'3,2|3,3',
		]);
	});

	it('donne les deux arêtes d un mur vertical', () => {
		expect(wallEdges({ x: 3, y: 3, o: 'v' })).toEqual([
			'2,2|3,2',
			'2,3|3,3',
		]);
	});
});

describe('departs', () => {
	it('place deux joueurs aux bords oppose en classique', () => {
		const state = createState(classicConfig(), fixedDraw(0));
		expect(state.pawns[0].at).toBe('4,8');
		expect(state.pawns[1].at).toBe('4,0');
	});

	it('donne a chaque joueur son oppose en classique', () => {
		expect(goalFor(classicConfig(), 0)).toEqual({ kind: 'row', row: 0 });
		expect(goalFor(classicConfig(), 1)).toEqual({ kind: 'row', row: 8 });
	});

	it('place quatre pions aux bords en equipe', () => {
		const state = createState(teamConfig(), fixedDraw(0));
		// Quatre joueurs => centre actif, plateau big 15x15.
		expect(state.pawns.map(p => p.at)).toEqual(['6,14', '6,0', '8,14', '8,0']);
	});

	it('compte les joueurs actifs selon le mode', () => {
		expect(playerCount(classicConfig())).toBe(2);
		expect(playerCount(teamConfig())).toBe(4);
	});

	it("nute pas l etat lors du tirage des departs", () => {
		const config = classicConfig();
		const before = JSON.stringify(config);
		createState(config, fixedDraw(0.5));
		expect(JSON.stringify(config)).toBe(before);
	});
});

describe('deplacements', () => {
	it('propose les cases voisines libres pour un deplacement simple', () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '1,1' }] });
		const moves = pawnMoves(state, state.pawns[0]);
		expect(moves).toContain('4,3');
		expect(moves).toContain('5,4');
		expect(moves).toContain('3,4');
		expect(moves).toContain('4,5');
		expect(moves).not.toContain('1,1');
	});

	it('saute par dessus un pion quand la case derriere est libre', () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '4,3' }] });
		const moves = pawnMoves(state, state.pawns[0]);
		expect(moves).toContain('4,2');
		expect(moves).not.toContain('4,3');
	});

	it('ne propose pas le saut quand la case derriere est occupee', () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '4,3', walls: 3 }] });
		// ajouter un troisieme pion derriere
		state.pawns.push({ team: 0, walls: 3, at: '4,2', done: false, goal: goalFor(classicConfig(), 0), name: 'C' });
		const moves = pawnMoves(state, state.pawns[0]);
		expect(moves).not.toContain('4,2');
	});

	it('propose un deplacement lateral le long d un pion saute', () => {
		// Quand la case derriere le pion saute est libre, le code prend le saut
		// direct et ne verifie pas les cases laterales (comportement original).
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '4,3' }] });
		const moves = pawnMoves(state, state.pawns[0]);
		expect(moves).toContain('4,2');
		expect(moves).not.toContain('3,3');
		expect(moves).not.toContain('5,3');

		// Quand la case derriere est occupee/absente, les cases laterales libres
		// le long du pion saute sont proposees.
		const blockedState = minimal({
			pawns: [
				{ at: '4,4' },
				{ at: '4,3' },
				{ at: '4,2', done: false, goal: goalFor(classicConfig(), 0), name: 'C' },
			],
		});
		const blockedMoves = pawnMoves(blockedState, blockedState.pawns[0]);
		expect(blockedMoves).toContain('3,3');
		expect(blockedMoves).toContain('5,3');
		expect(blockedMoves).not.toContain('4,2');
	});

	it('ne mute pas le state lors du calcul des coups', () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '4,3' }] });
		const before = { blocked: new Set(state.blocked), pawns: state.pawns.map(p => ({ ...p })) };
		pawnMoves(state, state.pawns[0]);
		expect(state.blocked).toEqual(before.blocked);
		expect(state.pawns[0].at).toBe(before.pawns[0].at);
		expect(state.pawns[1].at).toBe(before.pawns[1].at);
	});
});

describe('murs', () => {
	it('accepte un mur dans les limites et libre', () => {
		const state = minimal();
		expect(wallLegal(state, { x: 3, y: 3, o: 'h' })).toBe(true);
	});

	it('refuse un mur hors des limites', () => {
		const state = minimal();
		expect(wallLegal(state, { x: 0, y: 3, o: 'h' })).toBe(false);
		expect(wallLegal(state, { x: 3, y: 0, o: 'v' })).toBe(false);
		expect(wallLegal(state, { x: 9, y: 3, o: 'h' })).toBe(false);
	});

	it('refuse deux murs au meme point d intersection', () => {
		const state = minimal({ walls: [{ x: 3, y: 3, o: 'h' }] });
		expect(wallLegal(state, { x: 3, y: 3, o: 'v' })).toBe(false);
		expect(wallLegal(state, { x: 3, y: 3, o: 'h' })).toBe(false);
	});

	it("refuse un mur qui croise un mur existant", () => {
		const state = minimal({ walls: [{ x: 3, y: 3, o: 'h' }] });
		expect(wallLegal(state, { x: 3, y: 3, o: 'v' })).toBe(false);
	});

	it("refuse un mur qui ferme le seul chemin vers l objectif du pion", () => {
		// Plateau 3x3 : pion A au centre, objectif ligne 0. On pre-bloque l entree
		// par la colonne 0 (0,0|0,1). Il reste deux entrees a la ligne 0 :
		// 1,0|1,1 et 2,0|2,1. Le mur (2,1,'h') bouche exactement ces deux
		// arêtes, donc le pion n aura plus aucun chemin vers l objectif.
		const state: GameState = {
			mode: 'classic',
			W: 3, H: 3, cx: 1, cy: 1, center: false,
			pawns: [{ team: 0, walls: 1, at: '1,1', done: false, goal: { kind: 'row', row: 0 }, name: 'A' }],
			turn: 0, walls: [], blocked: new Set(['0,0|0,1']), over: '', msg: '', deadline: 0,
		};
		expect(distance(state, state.pawns[0])).toBe(1);
		expect(wallLegal(state, { x: 2, y: 1, o: 'h' })).toBe(false);
	});

	it('accepte un mur qui laisse un chemin alternatif vers l objectif', () => {
		const state: GameState = {
			mode: 'classic',
			W: 3, H: 3, cx: 1, cy: 1, center: false,
			pawns: [{ team: 0, walls: 1, at: '1,1', done: false, goal: { kind: 'row', row: 0 }, name: 'A' }],
			turn: 0, walls: [], blocked: new Set(['0,0|0,1']), over: '', msg: '', deadline: 0,
		};
		// Le mur (1,1,'h') bouche 0,0|0,1 (deja bloque, conflit de forme) -> refuse,
		// alors on prend un mur qui ne bouche pas les deux restantes.
		// (1,1,'v') bouche 0,1|1,1 et 0,2|1,2 ; il reste 1,0|1,1 et 2,0|2,1 vers la ligne 0.
		expect(wallLegal(state, { x: 1, y: 1, o: 'v' })).toBe(true);
	});
});

describe('victoire', () => {
	it('detecte une victoire en solo', () => {
		const state = minimal({ pawns: [{ at: '4,0', done: true }, { at: '4,8' }] });
		expect(soloVictory(state)).toBe(true);
		expect(isGameOver(state)).toBe(false); // over est gere par movePawn, pas par ce helper
	});

	it('detecte une victoire en equipe', () => {
		const state = minimal({
			mode: 'team',
			pawns: [
				{ team: 0, at: '4,0', done: true, name: 'A1' },
				{ team: 0, at: '4,8', done: false, name: 'A2' },
				{ team: 1, at: '0,4', done: false, name: 'B1' },
				{ team: 1, at: '8,4', done: false, name: 'B2' },
			],
		});
		expect(teamVictory(state)).toBe(true);
	});

	it('ne signale pas de victoire avant qu un pion termine', () => {
		const state = minimal();
		expect(soloVictory(state)).toBe(false);
		expect(teamVictory(state)).toBe(false);
	});
});

describe('tour et etats', () => {
	it('passe au joueur suivant sans mutation', () => {
		const state = minimal();
		const beforeTurn = state.turn;
		const next = nextTurn(state);
		expect(next).not.toBe(state);
		expect(state.turn).toBe(beforeTurn);
		expect(next.turn).toBe(1);
		expect(next.blocked).not.toBe(state.blocked);
		expect(next.pawns).not.toBe(state.pawns);
		expect(next.pawns[0]).not.toBe(state.pawns[0]);
	});

	it('saute les pions termines', () => {
		const state = minimal({
			pawns: [
				{ team: 0, at: '4,0', done: true, name: 'A' },
				{ team: 1, at: '4,8', done: false, name: 'B' },
				{ team: 0, at: '4,4', done: true, name: 'C' },
				{ team: 1, at: '0,4', done: false, name: 'D' },
			],
		});
		state.turn = 0;
		const next = nextTurn(state);
		expect(next.turn).toBe(1);
		const next2 = nextTurn(next);
		expect(next2.turn).toBe(3);
	});

	it('reste sur le joueur courant si la partie est finie', () => {
		const state = minimal({ over: 'Joueur A gagne !', turn: 1 });
		const next = nextTurn(state);
		expect(next.turn).toBe(1);
		expect(next.over).toBe('Joueur A gagne !');
	});

	it('deplace un pion et produit un nouvel etat', () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '1,1' }] });
		const next = movePawn(state, state.pawns[0], '4,3');
		expect(next).not.toBe(state);
		expect(state.pawns[0].at).toBe('4,4');
		expect(next.pawns[0].at).toBe('4,3');
		expect(next.turn).toBe(1);
	});

	it('marque le pion termine et termine la partie en solo', () => {
		const state = minimal({ pawns: [{ at: '4,1', done: false, goal: { kind: 'row', row: 0 }, name: 'A' }, { at: '4,8' }] });
		const next = movePawn(state, state.pawns[0], '4,0');
		expect(next.pawns[0].done).toBe(true);
		expect(next.over).toContain('gagne');
		expect(next.turn).toBe(0); // nextTurn sur partie finie reste sur le joueur
	});

	it('pose un mur, decremente la ressource et produit un nouvel etat', () => {
		const state = minimal();
		const next = placeWall(state, state.pawns[0], { x: 3, y: 3, o: 'h' });
		expect(next).not.toBe(state);
		expect(state.pawns[0].walls).toBe(3);
		expect(next.pawns[0].walls).toBe(2);
		expect(next.walls).toHaveLength(1);
		expect(next.blocked.has('2,2|2,3')).toBe(true);
		expect(next.blocked.has('3,2|3,3')).toBe(true);
		expect(next.turn).toBe(1);
	});

	it("ne mute pas le state lors du deplacement et du placement", () => {
		const state = minimal({ pawns: [{ at: '4,4' }, { at: '1,1' }] });
		const beforePawn0 = { ...state.pawns[0] };
		const beforeBlocked = new Set(state.blocked);
		movePawn(state, state.pawns[0], '4,3');
		placeWall(state, state.pawns[0], { x: 3, y: 3, o: 'h' });
		expect(state.pawns[0].at).toBe(beforePawn0.at);
		expect(state.pawns[0].walls).toBe(beforePawn0.walls);
		expect(state.blocked).toEqual(beforeBlocked);
		expect(state.walls).toHaveLength(0);
	});
});
