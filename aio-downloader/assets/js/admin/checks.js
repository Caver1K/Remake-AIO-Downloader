/** What an editor can run for the whole console: check the links, check for file conflicts, update the stored files. */
import { createDeps, el } from '#aio/browser';
import { collectFiles, findConflicts } from '#aio/bundle';
import { formatAge, formatSize } from '#aio/download';
import { loadShop } from '#aio/shop';
import { pathKey } from '#aio/paths';
import { optionOf } from '#aio/sources';
import { fileFor, fixedHint, isRefused, REFUSED } from '#aio-admin/items';
import { ask, button, notice, openPanel, run } from '#aio-admin/ui';

const AT_ONCE = 3;

/** The name of a download, and which of its files this is if there are several. */
const nameOf = (data, item, system) => item.name + (fileFor(data, item, system) && ` (${fileFor(data, item, system)})`);
const sourcesOf = (data, items = data.items) => items.flatMap(item => Object.entries(item.sources).map(([system, source]) => ({ item, system, source, name: nameOf(data, item, system) })));

async function eachOf(list, task) {
	const waiting = [...list];
	await Promise.all(Array.from({ length: AT_ONCE }, async () => {
		while (waiting.length) {
			await task(waiting.shift());
		}
	}));
}

const probe = ({ app, draft }, { system, source }) => app.api('POST', '/admin/try', { console: draft.slug, system, source })
	.catch(error => ({ ok: false, message: error.message }));

/** Asks for the start of every file. */
export async function checkLinks(context) {
	const all = sourcesOf(context.draft.data);
	const status = el('p', { role: 'status' }, 'Checking...');
	const body = el('tbody', {});
	openPanel({ title: 'Check all links', wide: true, body: el('div', {}, status, el('table', { class: 'widefat striped' }, body)), onClose: () => context.refresh() });

	let done = 0;
	let broken = 0;
	const say = () => {
		status.textContent = `${done} of ${all.length} checked. ${broken ? `${broken} ${broken === 1 ? 'does' : 'do'} not work.` : 'No problems so far.'}`;
	};
	await eachOf(all, async entry => {
		if (!status.isConnected) {
			return; // The panel was closed.
		}
		const answer = await probe(context, entry);
		const problem = !answer.ok ? answer.message : isRefused(entry.source, answer) ? `${REFUSED} Switch on "Send it through this site (CORS proxy)".` : '';
		done++;
		broken += problem ? 1 : 0;
		const line = el('tr', { class: problem ? 'aio-broken' : '' }, el('td', {}, problem ? '✗' : '✓'), el('td', {}, entry.name), el('td', {}, [problem || answer.version, fixedHint(entry.source)].filter(Boolean).join(' ')));
		body[problem ? 'prepend' : 'append'](line);
		say();
	});
	if (!broken) {
		status.textContent = `${done} of ${all.length} checked. Everything works.`;
	}
}

/** Downloads everything that is switched on and compares the paths. */
export async function checkConflicts(context) {
	const { app, draft } = context;
	const all = sourcesOf(draft.data, draft.data.items.filter(({ enabled }) => enabled));

	const shop = new Map((await loadShop().catch(() => [])).map(entry => [entry.slug, entry.assets?.archive?.size]));
	const sizes = [];
	await eachOf(all, async entry => {
		sizes.push(entry.source.type === 'osc' ? shop.get(entry.source.slug) : (await probe(context, entry)).size);
	});
	const known = sizes.filter(size => size > 0);
	const amount = formatSize(known.reduce((sum, size) => sum + size, 0));
	const unknown = all.length - known.length;
	if (!await ask('Check file conflicts', `This downloads everything that is switched on: ${all.length} download${all.length === 1 ? '' : 's'}, about ${amount}${unknown ? `, and ${unknown} of unknown size` : ''}. Nothing is saved on your PC.`, 'Start')) {
		return;
	}

	const status = el('p', { role: 'status' });
	const result = el('div', {});
	openPanel({ title: 'Check file conflicts', wide: true, body: el('div', {}, status, result) });
	const deps = createDeps({ ...app.config, api: app.api, draft: true });
	const found = [];
	const failed = [];
	const warnings = [];
	const onLog = ({ level, text }) => {
		console.info(text);
		if (level === 'warning' || level === 'note') {
			warnings.push(text);
		}
	};
	for (const [i, entry] of all.entries()) {
		if (!status.isConnected) {
			return;
		}
		status.textContent = `${i + 1} of ${all.length}: ${entry.name}`;
		try {
			const files = await collectFiles({ slug: draft.slug, item: entry.item, choice: entry.system, deps, onLog });
			found.push({ ...entry, paths: files.map(({ to }) => to) });
		} catch (error) {
			console.error(entry.name, error);
			failed.push(`${entry.name}: ${error.message}`);
		}
	}

	status.textContent = 'Finished.';
	const conflicts = conflictsBetween(found, draft.data.models);
	result.replaceChildren(...[
		failed.length > 0 && notice(`Could not be checked. ${failed.join('. ')}`),
		warnings.length > 0 && notice(`Please check. ${warnings.join('. ')}`),
		conflicts.length
			? el('table', { class: 'widefat striped' }, el('thead', {}, el('tr', {}, el('th', {}, 'File in the zip'), el('th', {}, 'In'))),
				el('tbody', {}, conflicts.map(({ path, items, oneCard }) => el('tr', {}, el('td', {}, path), el('td', {}, `${items.join(', ')}${oneCard ? ' (on one card, so always together)' : ''}`)))))
			: notice('No two downloads write the same file.', 'success'),
		conflicts.length > 0 && el('p', { class: 'description' }, 'If a zip has both, the file of the lower one in the list is used.'),
	].filter(Boolean));
}

/** Only downloads that one visitor can tick together: same PC system, same model and same choices. */
export function conflictsBetween(found, models) {
	const conflicts = new Map();
	const files = new Map();
	for (const entry of found.filter(({ system }) => optionOf(system))) {
		files.set(entry.item.section, [...files.get(entry.item.section) ?? [], entry]);
	}
	/** Every way to choose something in each dropdown: section -> file. */
	const choices = [...files].reduce((ways, [section, entries]) => ways.flatMap(way =>
		[...new Set(entries.map(({ system }) => system))].map(key => ({ ...way, [section]: key }))), [{}]);
	for (const system of ['windows', 'linux', 'mac']) {
		for (const model of models.length ? models.map(({ id }) => id) : ['']) {
			for (const chosen of choices) {
				const together = found.filter(entry => [system, 'any', chosen[entry.item.section]].includes(entry.system)
					&& (models.length < 2 || !entry.item.models.length || entry.item.models.includes(model)));
				const entries = together.flatMap(({ item, paths }) => paths.map(to => ({ item: item.name, to })));
				for (const conflict of findConflicts(entries)) {
					const cards = together.filter(({ paths }) => paths.some(path => pathKey(path) === pathKey(conflict.path))).map(({ item }) => item.card || item.id || item.name);
					if (new Set(cards).size === 1) {
						conflict.oneCard = true;
					}
					conflicts.set(JSON.stringify(conflict), conflict);
				}
			}
		}
	}
	return [...conflicts.values()];
}

const LONGEST_WAIT = 8 * 60_000;
const pause = () => new Promise(done => setTimeout(done, 5000));

/** Updates one stored file. Waits while the site is busy, or while its web server gave up but the file is still coming. */
async function updateFile(draft, { item, system }, onWait) {
	const started = Date.now();
	let coming = false;
	for (;;) {
		try {
			if (!coming) {
				return await draft.api('POST', `${draft.path}/cache`, { item, system });
			}
			const file = (await draft.api('GET', `${draft.path}/cache`)).find(entry => entry.item === item && entry.system === system);
			if (file && file.age !== null && file.age * 1000 < Date.now() - started) {
				return file;
			}
		} catch (error) {
			coming ||= !error.code && [502, 504, 522, 524].includes(error.status);
			if ((!coming && error.status !== 503) || Date.now() - started > LONGEST_WAIT) {
				throw error;
			}
		}
		if (Date.now() - started > LONGEST_WAIT) {
			throw new Error('This takes unusually long. Please look again later.');
		}
		onWait();
		await pause();
	}
}

/** The files that are stored on this site, and getting them again by hand. */
export async function showCache({ draft }) {
	const files = await draft.api('GET', `${draft.path}/cache`);
	const status = el('p', { role: 'status' });
	const rows = files.map(file => {
		const name = nameOf(draft.data, draft.data.items.find(({ id }) => id === file.item) ?? { name: file.name }, file.system);
		const text = el('td', {});
		const show = ({ version, size, age }) => {
			text.className = '';
			text.textContent = age === null ? 'Not stored yet' : [version, formatSize(size), `checked ${formatAge(age)}`].filter(Boolean).join(', ');
		};
		const update = async () => {
			text.className = '';
			text.textContent = 'Updating...';
			try {
				show(await updateFile(draft, file, () => { text.textContent = 'Waiting, the site is busy...'; }));
				return true;
			} catch (error) {
				text.className = 'aio-problem';
				text.textContent = error.message;
				return false;
			}
		};
		show(file);
		const single = el('button', { type: 'button', class: 'button', 'aria-label': `Update ${name}`, onclick: event => run(event.target, update) }, 'Update');
		return { update, node: el('tr', {}, el('td', {}, name), text, el('td', {}, single)) };
	});

	const updateAll = async () => {
		let failed = 0;
		for (const [i, { update }] of rows.entries()) {
			if (!status.isConnected) {
				return; // The panel was closed.
			}
			status.textContent = `${i + 1} of ${rows.length}`;
			failed += await update() ? 0 : 1;
		}
		status.textContent = `${rows.length} of ${rows.length} done.${failed ? ` ${failed} failed.` : ''}`;
	};
	openPanel({
		title: 'Update cache',
		wide: true,
		body: el('div', {},
			el('p', {}, 'Downloads that go through this site are stored here, so they are not fetched again for every visitor. When someone makes a zip, the site asks the host whether there is a newer version, at most every 5 minutes. A few hosts cannot tell, so those files are then fetched again. All other downloads come directly from their host and are always new.'),
			rows.length
				? [button('Update all', event => run(event.target, updateAll), { primary: true }), status, el('table', { class: 'widefat striped' }, el('tbody', {}, rows.map(({ node }) => node)))]
				: notice('Nothing to update: every download of this console comes directly from its host.', 'info')),
	});
}
