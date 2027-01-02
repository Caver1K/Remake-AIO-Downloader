/** Turns the ticked downloads into one zip. Used by the public page, the test page and the panel. */
import { openArchive, detectType } from '#aio/archive';
import { fetchItem, formatSize, sourceFor, stoppable } from '#aio/download';
import { joinPath, pathKey } from '#aio/paths';
import { applyRules } from '#aio/rules';
import { needsSite } from '#aio/sources';

const DIRECT_AT_ONCE = 4;

/** Every path that more than one download writes. */
export function findConflicts(entries) {
	const seen = new Map();
	for (const entry of entries) {
		const key = pathKey(entry.to);
		seen.set(key, [...(seen.get(key) ?? []), entry]);
	}
	return [...seen.values()]
		.filter(list => list.length > 1)
		.map(list => ({ path: list.at(-1).to, items: list.map(entry => entry.item) }));
}

/**
 * Downloads one item and gives its files with their final paths.
 * Lines with the level "note" are for whoever takes care of the list, and "repacked" is the same for visitors.
 */
export async function collectFiles({ slug, item, choice, deps, onLog, signal, onProgress, viaSite }) {
	const { bytes, info } = await fetchItem(deps, slug, item, choice, onLog, { signal, onProgress, viaSite });
	const type = detectType(bytes);

	if (!sourceFor(item, choice)?.unpack || type === 'file' || type === 'html') {
		return [{ to: joinPath(item.folder, info.filename), bytes }];
	}

	const archive = await openArchive(bytes, deps);
	const { files, unmatched, outerMissing, changed } = applyRules([...archive.keys()], item);
	for (const rule of unmatched) {
		onLog({ level: 'note', text: `${item.name}: the rule "${rule}" matches nothing in this archive any more` });
	}
	if (outerMissing) {
		onLog({ level: 'note', text: `${item.name}: there is no single outer folder to skip in this archive` });
	}
	if (changed && Object.keys(item.sources).length === 1) { // With several files, a rule can be for one of the others.
		deps.repacked?.(slug, item, choice);
		onLog({ level: 'repacked', text: `${item.name}: its newest version is packed differently, so some of its files may be in the wrong place` });
	}
	if (!files.length) {
		throw new Error('No files were left after applying the rules. The archive has probably changed');
	}
	return Promise.all(files.map(async ({ from, to }) => ({ to, bytes: await archive.get(from)() })));
}

/** Lets tasks wait for each other. */
function oneByOne() {
	let last = Promise.resolve();
	return task => {
		const next = last.then(task, task);
		last = next.catch(() => {});
		return next;
	};
}

/** Adds up how far all downloads together are, and never goes back. */
function createTracker({ items, sizeOf, share, onProgress }) {
	const states = new Map(items.map(item => [item.id, { item, size: sizeOf(item) ?? 0, received: 0, waiting: false, active: false, done: false }]));
	let percent = 0;
	const report = () => {
		const all = [...states.values()];
		const known = all.filter(({ size }) => size > 0);
		const usual = known.length ? known.reduce((sum, { size }) => sum + size, 0) / known.length : 1;
		const weights = all.map(state => ({ weight: state.size || usual, part: state.done ? 1 : state.size ? Math.min(1, state.received / state.size) : 0 }));
		const total = weights.reduce((sum, { weight }) => sum + weight, 0);
		percent = Math.max(percent, share * weights.reduce((sum, { weight, part }) => sum + weight * part, 0) / total);
		onProgress({
			phase: 'download', percent: Math.floor(percent), total: items.length, done: all.filter(({ done }) => done).length,
			active: all.filter(({ active }) => active).map(({ item, received, size, waiting }) => ({ name: item.name, received, size, waiting })),
		});
	};
	return {
		change(item, values) {
			Object.assign(states.get(item.id), values);
			report();
		},
	};
}

/**
 * Downloads everything and puts it in order.
 * @param {object} options
 * @param {object} options.data the console
 * @param {?object} options.preset its rules decide about the final files
 * @param {(item: object) => ?number} options.sizeOf
 * @param {number} options.share how many percent of the whole work the downloads are
 * @param {(failures: {item: object, message: string}[]) => Promise<'retry'|'skip'|'cancel'>} options.onFailure
 * @param {(step: {phase: string, percent: number, done: number, total: number, active: object[]}) => void} options.onProgress
 * @param {boolean} options.forEditor notes count as warnings. Visitors cannot do anything about them
 * @param {AbortSignal} options.signal stops everything
 * @returns {Promise<{files: {to: string, bytes: Uint8Array, item: string}[], entries: object[], conflicts: object[], warnings: number} | null>}
 *   null if there is nothing
 */
export async function collectBundle({ slug, items, choice, preset = null, deps, onLog, onFailure, signal, onProgress = () => {}, sizeOf = () => null, share = 95, forEditor = false }) {
	const results = new Map();
	const warnings = new Map(); // Per download, so those of a failed attempt do not count.
	const tracker = createTracker({ items, sizeOf, share, onProgress });
	const viaSite = oneByOne();
	const cancelled = () => {
		onLog({ level: 'info', text: 'Cancelled' });
		return null;
	};
	let pending = items;

	const get = async (item, failures) => {
		if (signal?.aborted) {
			return;
		}
		tracker.change(item, { active: true, received: 0, waiting: false });
		warnings.set(item.id, 0);
		const log = line => {
			const level = line.level === 'note' ? (forEditor ? 'warning' : 'info') : line.level === 'repacked' ? (forEditor ? 'info' : 'warning') : line.level;
			warnings.set(item.id, warnings.get(item.id) + (level === 'warning' ? 1 : 0));
			onLog({ ...line, level });
		};
		onLog({ level: 'info', text: `${item.name}: downloading` });
		try {
			results.set(item.id, await collectFiles({
				slug, item, choice, deps, onLog: log, signal, viaSite,
				onProgress: ({ received, size, waiting = false }) => tracker.change(item, { waiting, ...(received && { received }), ...(size && { size }) }),
			}));
			tracker.change(item, { active: false, waiting: false, done: true });
		} catch (error) {
			tracker.change(item, { active: false, waiting: false });
			if (!signal?.aborted) {
				console.error(item.name, error);
				onLog({ level: 'error', text: `${item.name}: FAILED. ${error.message}` });
				failures.push({ item, message: error.message });
			}
		}
	};

	await stoppable(deps.start?.(slug), signal);
	while (pending.length) {
		const failures = [];
		// Several hosts at once are faster. This site is asked for one file after the other.
		const site = pending.filter(item => needsSite(sourceFor(item, choice)));
		const direct = pending.filter(item => !site.includes(item));
		const worker = async list => {
			while (list.length) {
				await get(list.shift(), failures);
			}
		};
		await Promise.all([worker(site), ...Array.from({ length: DIRECT_AT_ONCE }, () => worker(direct))]);
		if (signal?.aborted) {
			return cancelled();
		}
		if (!failures.length) {
			break;
		}
		failures.sort((a, b) => items.indexOf(a.item) - items.indexOf(b.item));
		const answer = await onFailure(failures);
		if (answer === 'cancel') {
			return cancelled();
		}
		if (answer === 'skip') {
			onLog({ level: 'warning', text: `Left out: ${failures.map(f => f.item.name).join(', ')}` });
			break;
		}
		pending = failures.map(f => f.item);
	}

	if (!results.size) {
		onLog({ level: 'info', text: 'Nothing is left to download' });
		return null;
	}

	// In list order, so a later download wins no matter which one was retried.
	const entries = items.flatMap(item => (results.get(item.id) ?? []).map(file => ({ ...file, item: item.name, id: item.id })));
	const conflicts = findConflicts(entries);
	for (const { path, items: names } of conflicts) {
		onLog({ level: 'warning', text: `${path} is in ${names.join(' and ')}. The one from ${names.at(-1)} is used` });
	}
	const { files, notes } = arrange([...new Map(entries.map(entry => [pathKey(entry.to), entry])).values()], preset);
	notes.forEach(text => onLog({ level: forEditor ? 'warning' : 'info', text }));
	for (const { to, item } of files) {
		onLog({ level: 'info', text: `${to}  (${item})` });
	}
	const count = [...results.keys()].reduce((sum, id) => sum + warnings.get(id), conflicts.length + (forEditor ? notes.length : 0));
	return { files, entries, conflicts, warnings: count };
}

/**
 * What a preset says about the final zip. Its rules are only for its own downloads, so nothing is lost
 * that a visitor ticked in addition. Its folder is for everything.
 * @returns {{files: object[], notes: string[]}}
 */
export function arrange(files, preset) {
	if (!preset?.rules) {
		return { files, notes: [] };
	}
	const isOwn = file => preset.items.includes(file.id);
	const paths = files.filter(isOwn).map(({ to }) => to);
	const { files: kept, unmatched } = applyRules(paths, { folder: preset.folder, rules: preset.rules });
	const places = new Map(kept.map(({ from, to }) => [from, to]));
	const placed = files.flatMap(file => {
		const to = isOwn(file) ? places.get(file.to) : joinPath(preset.folder, file.to);
		return to ? [{ ...file, to }] : [];
	});
	if (!placed.length) {
		throw new Error(`No files were left after the rules of the preset "${preset.name}"`);
	}
	// A rule for something the visitor unticked is fine.
	const complete = preset.items.every(id => files.some(file => file.id === id));
	return {
		files: [...new Map(placed.map(file => [pathKey(file.to), file])).values()],
		notes: [
			...findConflicts(placed).map(({ path, items }) => `${path}: the preset "${preset.name}" puts ${items.length} files there. The one from ${items.at(-1)} is used`),
			...(complete ? unmatched : []).map(rule => `Preset "${preset.name}": the rule "${rule}" matches nothing any more`),
		],
	};
}

/**
 * The same as collectBundle(), as one zip.
 * @returns {Promise<{blob: Blob, name: string, files: object[], entries: object[], conflicts: object[], warnings: number} | null>} null if there is no zip
 */
export async function buildBundle(options) {
	const { data, items, preset, deps, onLog, signal, onProgress = () => {} } = options;
	const bundle = await collectBundle(options);
	if (!bundle) {
		return null;
	}
	const step = percent => onProgress({ phase: 'zip', percent: Math.floor(95 + percent / 20), done: items.length, total: items.length, active: [] });
	step(0);
	onLog({ level: 'info', text: 'Making the zip' });
	const blob = await packZip(bundle.files, deps, step);
	if (signal?.aborted) {
		onLog({ level: 'info', text: 'Cancelled' });
		return null;
	}
	const name = `${zipNameOf(options)}-${isoDate(deps.now())}.zip`;
	onLog({ level: 'info', text: `Done: ${name}, ${bundle.files.length} file${bundle.files.length === 1 ? '' : 's'}, ${formatSize(blob.size)}` });
	return { blob, name, files: bundle.files, entries: bundle.entries, conflicts: bundle.conflicts, warnings: bundle.warnings };
}

const zipNameOf = ({ data, preset }) => preset?.zipName || data.zipName;

function packZip(files, { JSZip }, onPercent) {
	const zip = new JSZip();
	for (const { to, bytes } of files) {
		zip.file(to, bytes, { createFolders: false });
	}
	return zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 3 } }, ({ percent }) => onPercent?.(percent));
}

/** A zip with the files that could not be written to the card. */
export async function packRest(files, options) {
	return { blob: await packZip(files, options.deps), name: `${zipNameOf(options)}-rest-${isoDate(options.deps.now())}.zip` };
}

function isoDate(date) {
	const two = number => String(number).padStart(2, '0');
	return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
