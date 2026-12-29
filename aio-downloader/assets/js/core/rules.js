/** Which files of an archive are kept, and where they go. */
import { joinPath } from '#aio/paths';

/** Stands for a version number and nothing else, where "*" would also fit "1.2-src". No file name can have these signs in it. */
export const VERSION = '<version>';
const NUMBER = '(?:20\\d\\d-\\d\\d-\\d\\d|\\d+(?:[._]\\d+)*[a-z]?(?:[\\s_.-]?(?:alpha|beta|rc|pre)[\\s_.-]?\\d*)?|[\\da-f]{7}|[\\da-f]{40})';
const made = new Map();

/** "gcmm_*\/" becomes a test for everything in that folder, "LICENSE" for that one file. */
function toRegExp(pattern) {
	if (!made.has(pattern)) {
		const body = pattern.split(/(\*|<version>)/)
			.map(part => (part === '*' ? '[^/]*' : part === VERSION ? NUMBER : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('');
		made.set(pattern, new RegExp(pattern.endsWith('/') ? `^${body}` : `^${body}$`, 'i'));
	}
	return made.get(pattern);
}

/** Finds the rules that hit a file, in their order. Most rules are for one file, and need no search. */
function finder(rules) {
	const single = new Map();
	const wide = [];
	rules.forEach((rule, i) => {
		if (/\*|\/$|<version>/.test(rule.text)) {
			wide.push([i, toRegExp(rule.text)]);
		} else {
			const key = rule.text.toLowerCase();
			single.set(key, [...(single.get(key) ?? []), i]);
		}
	});
	return path => [...(single.get(path.toLowerCase()) ?? []), ...wide.filter(([, test]) => test.test(path)).map(([i]) => i)].sort((a, b) => a - b);
}

/** Would this rule hit this file? */
export const covers = (pattern, file) => toRegExp(pattern).test(file);

/** Folders that belong on an SD card. They are never just a wrapping around the rest. */
export const ON_THE_CARD = /^(apps|wad|wiiu|private|switch|atmosphere|bootloader)\/$/i;

/**
 * The one folder that holds everything, with "/" at the end, or null. A loose file next to it, such as a readme, does not count.
 * @param {boolean} [strict] only if there is really nothing next to it
 */
export function outerFolder(paths, strict = false) {
	const folders = new Set(paths.filter(path => path.includes('/')).map(path => path.slice(0, path.indexOf('/') + 1)));
	const [first] = folders;
	const isAlone = paths.every(path => path.includes('/'));
	return folders.size === 1 && (isAlone || (!strict && !ON_THE_CARD.test(first))) ? first : null;
}

/** The outer folder this download skips. If its maker does not wrap it any more, "apps" is what is left, and stays. */
function skipped(paths, item) {
	const outer = item.skipOuter ? outerFolder(paths) : null;
	return outer?.toLowerCase() === 'apps/' && !/^apps(\/|$)/i.test(item.folder) ? null : outer;
}

/**
 * @param {string[]} paths  files in the archive
 * @param {{skipOuter?: boolean, folder: string, rules: {mode: string, patterns: string[], moves: {from: string, to: string}[]}}} item
 *   A move is inside `folder`. With "/" in front it is counted from the main folder of the zip.
 */
export function applyRules(paths, item) {
	const outer = skipped(paths, item);
	const patterns = item.rules.patterns.map(text => ({ text, used: false }));
	const moves = item.rules.moves.map(move => ({ ...move, text: move.from, used: false }));
	const [patternsFor, movesFor] = [finder(patterns), finder(moves)];
	const files = [];
	const movedBy = new Map();

	for (const from of paths) {
		const path = outer && from.startsWith(outer) ? from.slice(outer.length) : from;

		const matching = patternsFor(path);
		matching.forEach(i => { patterns[i].used = true; });
		const [which, ...others] = movesFor(path);
		const move = moves[which];
		if (move) {
			[which, ...others].forEach(i => { moves[i].used = true; });
			movedBy.set(from, which);
		}
		if (matching.length > 0 !== (item.rules.mode === 'keep-only')) {
			continue;
		}

		let to = path;
		if (move) {
			const name = path.split('/').pop();
			if (move.from.endsWith('/')) {
				to = joinPath(move.to, path.replace(toRegExp(move.from), ''));
			} else {
				to = !move.to || move.to.endsWith('/') ? joinPath(move.to, name) : joinPath(move.to); // "wad/" is a folder, "wad/new.bin" a new name.
			}
		}
		files.push({ from, to: joinPath(move?.to.startsWith('/') ? '' : item.folder || '', to) });
	}

	const outerMissing = Boolean(item.skipOuter && !outer);
	return {
		files,
		movedBy, // from -> the number of the move that decided its place
		unmatched: [...patterns, ...moves].filter(rule => !rule.used).map(rule => rule.text),
		outerMissing,
		// Files may be in the wrong place now. Something to leave out that is not there any more does not matter.
		changed: outerMissing || [...(item.rules.mode === 'keep-only' ? patterns : []), ...moves].some(rule => !rule.used),
	};
}

/**
 * "gcmm_1.5.2/" would stop matching with the next version, "gcmm_*\/" does not. Not for "x86_64", "win-64" or "data5",
 * where the number belongs to the name.
 */
export function suggestPattern(path) {
	return path
		.replace(/(^|\D)20\d\d([-_.]?)\d\d\2\d\d(?!\d)/g, '$1*') // Dates: 2026-01-31, 20260131
		.replace(/(?<!\d|x(?=86))\d+([._]\d+)+/g, '*') // 1.5.2, 1_2
		.replace(/(^|[/\s_.-])(?=[a-f]*\d)(?=\d*[a-f])(?:[\da-f]{7}|[\da-f]{40})(?![a-z\d])/gi, '$1*') // The code of a commit: 3f2a1bc. Codes of games are longer.
		.replace(/(^|[/\s_.-])(v|r|rev|b|build|alpha|beta|rc|pre)\d+(?![a-z\d])/gi, '$1$2*') // v3, r1272, beta2
		.replace(/([\s_-])(?!(?:32|64|86)(?!\d))\d+(?=(\.[a-z][a-z\d]*)*(\/|$))/gi, '$1*') // Tool-2, Manual 2025.pdf
		.replace(/([\s_-])(master|main)(?=\/|$)/gi, '$1*') // Tool-master, from "Download ZIP" on GitHub
		.replace(/\*[\s_.-]?(alpha|beta|rc|pre)[\s_.-]?\*?(?![a-z\d])/gi, '*'); // After "1.0-beta2" comes "1.0".
}
