// Logique et stratégie des robots de Muraille — décision pure par rapport à rules.ts.
// La temporisation, l'interface et l'exécution des effets de bord restent dans main.ts.
// Toute source d'aléatoire est injectée via Draw pour rester déterministe et testable.

import { wallEdges, wallLegal, pawnMoves, distance } from './rules.ts';
import type { Draw, GameState, Move, Pawn, Wall } from './rules.ts';

export type BotDifficulty = 'easy' | 'normal' | 'hard' | 'extreme';

export const thinkTime: Record<BotDifficulty, number> = {
	easy: 300,
	normal: 450,
	hard: 650,
	extreme: 800,
};

export function botThinkTime(level: BotDifficulty): number {
	return thinkTime[level];
}

function stateWithWalls(state: GameState, wall: { x: number; y: number; o: 'h' | 'v' }): GameState {
	const blocked = new Set(state.blocked);
	wallEdges(wall).forEach(edgeKey => blocked.add(edgeKey));
	return { ...state, blocked };
}

/**
 * Prend la décision d'un bot pour le joueur donne, sur l'etat donne.
 * Retourne null quand aucun coup n'est disponible (le tour doit alors passer).
 * Toute l'aléatoire passe par draw.random, deja tire par la couche interface.
 */
export function decideBotMove(state: GameState, player: Pawn, draw: Draw): Move | null {
	const level: BotDifficulty = player.difficulty ?? 'normal';

	const opponents = state.pawns
		.filter(other => other.team !== player.team && !other.done)
		.map(other => ({ pawn: other, distance: distance(state, other) }))
		.filter((entry): entry is { pawn: Pawn; distance: number } => entry.distance !== null)
		.sort((a, b) => a.distance - b.distance);

	const mine = distance(state, player);
	const available = pawnMoves(state, player);
	if (!available.length) return null;

	const scoredMoves = available.map(id => ({ id, distance: distance(state, player, id) ?? Infinity }))
		.sort((a, b) => a.distance - b.distance);
	const bestDistance = scoredMoves[0].distance;
	const shortestMoves = scoredMoves.filter(candidate => candidate.distance === bestDistance);

	// Le bot facile cherche quand meme a gagner : il suit surtout le meilleur chemin,
	// mais fait parfois un detour court et pose occasionnellement un mur utile.
	let selectedMove = shortestMoves[Math.floor(draw.random() * shortestMoves.length)].id;
	if (level === 'easy' && draw.random() < .28) {
		const softerOptions = scoredMoves.filter(candidate => candidate.distance <= bestDistance + 2);
		selectedMove = softerOptions[Math.floor(draw.random() * softerOptions.length)].id;
	}

	if (player.walls > 0 && opponents.length && mine !== null) {
		const candidateCount = (state.W - 1) * (state.H - 1) * 2;
		const sampleSize: Record<BotDifficulty, number> = {
			easy: 56,
			normal: Math.min(120, candidateCount),
			hard: Math.min(280, candidateCount),
			extreme: candidateCount
		};
		const candidateIndexes = Array.from({ length: candidateCount }, (_, index) => index);
		// Echantillonner des zones variees evite que les niveaux modestes ne cherchent
		// toujours des murs dans le meme coin du plateau.
		for (let i = 0; i < sampleSize[level]; i++) {
			const swap = i + Math.floor(draw.random() * (candidateCount - i));
			[candidateIndexes[i], candidateIndexes[swap]] = [candidateIndexes[swap], candidateIndexes[i]];
		}

		let bestWall: { x: number; y: number; o: 'h' | 'v' } | undefined;
		let bestScore = 0;
		for (const index of candidateIndexes.slice(0, sampleSize[level])) {
			const wall: Wall = {
				x: 1 + Math.floor(index / 2 / (state.H - 1)),
				y: 1 + Math.floor(index / 2) % (state.H - 1),
				o: index % 2 === 0 ? 'h' : 'v'
			};
			if (!wallLegal(state, wall)) continue;

			const local = stateWithWalls(state, wall);
			const ownDistanceAfter = distance(local, player);
			const ownDelay = ownDistanceAfter === null ? 0 : ownDistanceAfter - mine;
			const enemyDelays = opponents.map(opponent => {
				const after = distance(local, opponent.pawn);
				return after === null ? 0 : after - opponent.distance;
			});
			const enemyDelay = Math.max(0, ...enemyDelays);
			const totalDelay = enemyDelays.reduce((sum, delay) => sum + Math.max(0, delay), 0);
			const score = level === 'extreme'
				? enemyDelay * 1.35 + totalDelay * .2 - Math.max(0, ownDelay) * 1.15
				: enemyDelay - Math.max(0, ownDelay);
			if (score > bestScore) { bestScore = score; bestWall = wall; }
		}

		const nearestEnemy = opponents[0].distance;
		const wantsWall = Boolean(bestWall && (
			level === 'easy'
				? bestScore >= 1 && nearestEnemy <= mine + 2 && draw.random() < .32
				: level === 'normal'
					? bestScore >= 1 && nearestEnemy <= mine + 1 && draw.random() < .55
					: level === 'hard'
						? bestScore >= 1 && (nearestEnemy <= mine + 2 || bestScore >= 2)
						: bestScore >= 1
		));
		if (wantsWall && bestWall) return { kind: 'wall', wall: bestWall };
	}

	return { kind: 'pawn', to: selectedMove };
}
