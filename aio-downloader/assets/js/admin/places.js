/** Where the files of an archive go, turned into rules that also fit its next versions. */
import { cleanPath, joinPath, pathKey } from '#aio/paths';
import { applyRules, covers, outerFolder, suggestPattern, VERSION } from '#aio/rules';

/**
 * What the saved rules do with this archive.
 * @returns {{kept: Set<string>, places: Map<string, string>, unmatched: string[], outerMissing: boolean, changed: boolean}}
 *   places also has the files that are left out: where they would be
 */
export function placesOf(paths, item) {
	const { files, unmatched, outerMissing, changed } = applyRules(paths, item);
	const all = applyRules(paths, { ...item, rules: { ...item.rules, mode: 'keep-except', patterns: [] } }).files;
	return { kept: new Set(files.map(({ from }) => from)), places: new Map(all.map(({ from, to }) => [from, to])), unmatched, outerMissing, changed };
}

const parentOf = path => path.slice(0, path.replace(/\/$/, '').lastIndexOf('/') + 1);
const nameOf = path => path.slice(parentOf(path).length);

/** The folders and files right inside `base`, with everything that is in them. */
function childrenOf(entries, base) {
	const groups = new Map();
	for (const entry of entries) {
		const rest = entry.path.slice(base.length);
		const name = base + (rest.includes('/') ? rest.slice(0, rest.indexOf('/') + 1) : rest);
		groups.has(name) ? groups.get(name).push(entry) : groups.set(name, [entry]);
	}
	return [...groups];
}

/** Files that are all in `listed` are replaced by their folder. */
function collapse(entries, listed, base = '') {
	return childrenOf(entries, base).flatMap(([path, inside]) => {
		if (inside.every(entry => listed.has(entry.path))) {
			return [path];
		}
		return path.endsWith('/') ? collapse(inside, listed, path) : [];
	});
}

/** With "*" for a version number, or "<version>" if "*" would also hit something else. */
function lasting(path, files) {
	const pattern = suggestPattern(path);
	return pattern === path ? path
		: [pattern, pattern.replaceAll('*', VERSION)].find(some => files.every(file => covers(some, file) === covers(path, file))) ?? path;
}

/** Rules with a version number that could not become "*". They stop fitting with the next version. */
export const onlyNow = ({ patterns, moves }) => [...patterns, ...moves.map(({ from }) => from)].filter(text => suggestPattern(text) !== text);

/** The fewest moves that bring every entry to its place. @param {string} folder where `base` goes without a move */
function movesFor(entries, base, folder, known = new Map()) {
	if (entries.every(({ path, to }) => to === folder + path.slice(base.length))) {
		return [];
	}
	const key = `${base}\0${folder}`;
	if (known.has(key)) {
		return known.get(key);
	}
	const inside = to => childrenOf(entries, base).flatMap(([path, some]) => {
		if (path.endsWith('/')) {
			return movesFor(some, path, to + nameOf(path), known);
		}
		return some[0].to === to + nameOf(path) ? [] : [{ from: path, to: some[0].to }];
	});
	let best = inside(folder);
	const other = base && usualFolder(entries, base);
	if (typeof other === 'string' && other !== folder && best.length > 1) {
		const moved = [{ from: base, to: other }, ...inside(other)];
		best = moved.length < best.length ? moved : best;
	} else if (typeof other === 'string' && other !== folder && entries.every(({ path, to }) => to === other + path.slice(base.length))) {
		best = [{ from: base, to: other }]; // A folder with one file is still a folder, so later files come along.
	}
	known.set(key, best);
	return best;
}

/** Where most files of `base` go, "" is the main folder. Null if they all have new names. */
function usualFolder(entries, base) {
	const votes = new Map();
	for (const { path, to } of entries) {
		const rest = path.slice(base.length);
		const folder = to.slice(0, to.length - rest.length);
		if (to.endsWith(rest) && (folder === '' || folder.endsWith('/'))) {
			votes.set(folder, (votes.get(folder) ?? 0) + 1);
		}
	}
	return [...votes].sort(([a, one], [b, two]) => two - one || a.length - b.length)[0]?.[0] ?? null;
}

/** As it is written in a rule: inside `folder`, or with "/" in front if it is somewhere else. */
function writeMove({ from, to }, folder, files) {
	let target = to;
	if (!from.endsWith('/') && nameOf(from) === nameOf(to)) {
		target = parentOf(to); // Without its name, which can have a version in it.
	}
	return { from: lasting(from, files), to: seenFrom(folder, from, target) };
}
function seenFrom(folder, from, target) {
	const short = target.startsWith(folder) ? target.slice(folder.length) : `/${target}`;
	return from.endsWith('/') && short !== '/' ? short.replace(/\/$/, '') : short;
}

/** The same move, written for a download with another folder. */
const rebase = ({ from, to }, before, folder) => ({ from, to: before === folder || to.startsWith('/') ? to : seenFrom(folder, from, before + to) });
const withSlash = folder => (folder ? `${joinPath(folder)}/` : '');

const depth = ({ from }) => from.split('/').length;

/**
 * The rules for these places. Whole folders become one rule, and version numbers become "*".
 * @param {object} options
 * @param {string[]} options.paths everything in the archive
 * @param {Set<string>} options.kept
 * @param {Map<string, string>} options.places path -> where it goes, from the main folder of the zip
 * @param {string} options.mode what happens to files that a later version adds
 * @param {object} options.item the download or preset with its rules so far
 * @param {boolean} [options.fixed] its folder stays as it is, and there is no outer folder to skip. For presets
 * @param {boolean} [options.shared] its rules are also for other files, so rules that match nothing here stay
 * @returns {{folder: string, skipOuter: boolean, rules: object}}
 */
export function rulesFromPlaces({ paths, kept, places, mode, item, fixed = false, shared = false }) {
	const old = placesOf(paths, item);
	const isSame = mode === item.rules.mode && kept.size === old.kept.size && paths.every(path => kept.has(path) === old.kept.has(path) && places.get(path) === old.places.get(path));
	if (isSame && (shared || !old.outerMissing)) {
		return unchanged(paths, item, old, shared);
	}
	const outer = fixed ? null : outerFolder(paths);
	const isWrapping = outer && outer === outerFolder(paths, true) && ![...kept].some(path => places.get(path).startsWith(outer));
	const now = withSlash(item.folder);
	const answers = [];
	const used = { patterns: item.rules.patterns.filter(text => !old.unmatched.includes(text)), moves: item.rules.moves.filter(({ from }) => !old.unmatched.includes(from)) };
	const byHand = [...used.patterns, ...used.moves.map(({ from }) => from)].filter(text => isByHand(text, paths));

	for (const skip of outer ? [Boolean(item.skipOuter), !item.skipOuter] : [false]) {
		const inner = path => (skip && path.startsWith(outer) ? path.slice(outer.length) : path);
		const files = paths.map(inner);
		const entries = paths.map(path => ({ path: inner(path), to: places.get(path) }));
		const wanted = entries.filter((_, i) => kept.has(paths[i]));
		const listed = new Set(files.filter((_, i) => kept.has(paths[i]) === (mode === 'keep-only')));
		const patterns = [...new Set(collapse(entries, listed).map(path => lasting(path, files)))];
		const isUsed = wanted.some(({ to }) => to.startsWith(now));

		for (const folder of fixed ? [now] : new Set([...(isUsed ? [now] : []), usualFolder(wanted, '') ?? '', ''])) {
			const moves = sorted(movesFor(wanted, '', folder));
			const base = { folder: folder.replace(/\/$/, ''), skipOuter: skip };
			answers.push({ ...base, rules: { mode, patterns, moves: moves.map(move => writeMove(move, folder, files)) } });
			if (skip === Boolean(item.skipOuter) && used.patterns.length + used.moves.length) {
				const stay = mode === item.rules.mode ? oldPatterns(used.patterns, collapse(entries, listed), files, listed) : patterns;
				for (const some of [used.moves, ...(folder === now ? [] : [used.moves.map(move => rebase(move, now, folder))])]) {
					answers.push({ ...base, rules: { mode, patterns: stay, moves: oldMoves(some, wanted, folder, files) } });
				}
			}
			answers.push({ ...base, exact: true, rules: { mode, patterns: collapse(entries, listed), moves: moves.map(move => ({ ...writeMove(move, folder, []), from: move.from })) } });
		}
	}

	// Without the name of the outer folder in them, the rules also fit if the next version has another one.
	// Rules that someone wrote by hand mean more than what this archive shows, so they are worth some extra rules.
	const lost = ({ patterns, moves }) => byHand.filter(text => !patterns.includes(text) && !moves.some(({ from }) => from === text)).length;
	const cost = ({ exact, skipOuter, rules }) => (exact ? 1000 : 0) + lost(rules) * 10 + (isWrapping && !skipOuter ? 1.5 : 0) + rules.patterns.length + rules.moves.length;
	const best = answers.filter(answer => fits(answer, paths, kept, places)).sort((a, b) => cost(a) - cost(b))[0];
	if (!best) {
		throw new Error('These places cannot be saved, because this archive has names that differ only in upper and lower case. Move the whole folder instead of single files.');
	}
	delete best.exact;
	return shared ? withOthers(best, paths, item) : best;
}

const sorted = moves => moves.sort((a, b) => depth(b) - depth(a) || Number(a.from.endsWith('/')) - Number(b.from.endsWith('/')));

/** Nobody changed anything: only what fits nothing goes, unless it is for another file, and version numbers become "*". */
function unchanged(paths, item, { unmatched }, shared) {
	const outer = item.skipOuter ? outerFolder(paths) : null;
	const files = paths.map(path => (outer && path.startsWith(outer) ? path.slice(outer.length) : path));
	const fresh = text => (unmatched.includes(text) ? text : lasting(text, files));
	const stays = text => shared || !unmatched.includes(text);
	return { folder: withSlash(item.folder).slice(0, -1), skipOuter: Boolean(item.skipOuter), rules: {
		mode: item.rules.mode,
		patterns: item.rules.patterns.filter(stays).map(fresh),
		moves: item.rules.moves.filter(({ from }) => stays(from)).map(({ from, to }) => ({ from: fresh(from), to })),
	} };
}

/** "*.wad" or "readme*": a star that does not stand for a version number. */
function isByHand(text, paths) {
	const parts = text.split('/').length;
	return text.includes('*') && !paths.some(path => [path, path.slice(path.indexOf('/') + 1)]
		.some(file => suggestPattern(text.endsWith('/') ? `${file.split('/').slice(0, parts - 1).join('/')}/` : file) === text));
}

/** The rules from before that hit nothing wrong, and new ones for what is missing. */
function oldPatterns(patterns, wanted, files, listed) {
	const stay = patterns.filter(text => !files.some(file => covers(text, file) && !listed.has(file)));
	const missing = [...listed].filter(file => !stay.some(text => covers(text, file)));
	return [...stay, ...new Set(wanted.filter(path => missing.some(file => covers(path, file))).map(path => lasting(path, files)))];
}

/** The moves from before that are right for at least half of their files, with exceptions in front, and new ones for the rest. */
function oldMoves(moves, wanted, folder, files) {
	let stay = moves;
	for (;;) {
		const { files: now, movedBy } = applyRules(wanted.map(({ path }) => path), { folder, rules: { mode: 'keep-except', patterns: [], moves: stay } });
		const right = stay.map(() => 0);
		const wrong = [];
		now.forEach(({ from, to }, i) => {
			if (movedBy.has(from)) {
				right[movedBy.get(from)] += to === wanted[i].to ? 1 : -1;
				if (to !== wanted[i].to) {
					wrong.push({ from, to: wanted[i].to });
				}
			}
		});
		if (right.every(votes => votes >= 0)) {
			const rest = movesFor(wanted.filter(({ path }) => !movedBy.has(path)), '', folder);
			return [...wrong.map(move => writeMove(move, folder, files)), ...stay, ...sorted(rest).map(move => writeMove(move, folder, files))];
		}
		stay = stay.filter((_, i) => right[i] >= 0);
	}
}

/** Do these rules do exactly what was chosen? */
function fits(answer, paths, kept, places) {
	const { files } = applyRules(paths, answer);
	return files.length === kept.size && files.every(({ from, to }) => kept.has(from) && places.get(from) === to);
}

/** Keeps the rules for the files of other systems or choices. */
function withOthers(answer, paths, item) {
	const { unmatched, outerMissing } = applyRules(paths, item);
	const { rules } = answer;
	const patterns = rules.mode === item.rules.mode ? item.rules.patterns.filter(pattern => unmatched.includes(pattern)) : [];
	const moves = item.rules.moves.filter(({ from }) => unmatched.includes(from))
		.map(move => rebase(move, withSlash(item.folder), withSlash(answer.folder)));
	return {
		...answer,
		skipOuter: answer.skipOuter || outerMissing,
		rules: { ...rules, patterns: [...new Set([...rules.patterns, ...patterns])], moves: [...rules.moves, ...moves] },
	};
}

// Changing places ---------------------------------------------------------------

/** Every place that more than one file goes to, or a file and a folder. */
function doubles(places, kept) {
	const seen = new Set();
	const folders = new Set();
	const twice = new Set();
	for (const file of kept) {
		const key = pathKey(places.get(file));
		(seen.has(key) ? twice : seen).add(key);
		for (let end = key.lastIndexOf('/'); end > 0 && !folders.has(key.slice(0, end)); end = key.lastIndexOf('/', end - 1)) {
			folders.add(key.slice(0, end));
		}
	}
	return new Set([...twice, ...[...seen].filter(key => folders.has(key))]);
}

/** Checks a change. @returns {string} a place that would have two files now, or a file and a folder, or "" */
export function clash(before, after) {
	const old = doubles(before.places, before.kept);
	return [...doubles(after.places, after.kept)].find(place => !old.has(place)) ?? '';
}

/**
 * Moves or renames files.
 * @param {Map<string, string>} places
 * @param {(file: string) => string} pathIn the path of a file in the list `from` is about
 * @param {string} from a file, or a folder with "/" at the end
 * @param {string} to its new path, "" puts the contents of a folder into the main folder
 */
export function moved(places, pathIn, from, to) {
	return new Map([...places].map(([file, place]) => {
		const path = pathIn(file);
		const hit = from.endsWith('/') ? path.startsWith(from) : path === from;
		return [file, hit ? cleanPath(to + path.slice(from.length)) : place];
	}));
}

/** @returns {string} why this cannot be the name of a file or folder, or "" */
export function nameProblem(name) {
	return !name ? 'Write a name.' : /[\\/:*?"<>|\0-\x1f]/.test(name) || /^\.+$|[. ]$/.test(name) ? 'A name cannot contain \\ / : * ? " < > | or end with a dot.' : '';
}

export { nameOf, parentOf };
