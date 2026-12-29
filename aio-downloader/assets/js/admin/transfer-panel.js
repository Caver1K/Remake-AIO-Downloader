/** The side panels "Export" and "Import", where everything can be ticked on its own. */
import { el, save } from '#aio/browser';
import { fileText, freeSlug, losses, merge, missingIn, partsOf, pick, readFile, stateOf } from '#aio-admin/transfer';
import { ask, button, notice, openPanel, selectField, textField, toast, touched } from '#aio-admin/ui';

const NEW = '+';
const ADD = 'add:';
const REPLACE = 'replace:';

/** The Wii and the Wii mode of the Wii U look the same, but their system files are different. */
const canBreak = (from, to) => from !== to && [from, to].every(slug => ['wii', 'vwii'].includes(slug));

/** The drafts of these consoles, or of all that this person may edit. */
async function loadDrafts(app, slugs) {
	const wanted = slugs ?? (await app.api('GET', '/admin/consoles')).map(({ slug }) => slug);
	return Promise.all(wanted.map(async slug => ({ slug, ...await app.api('GET', `/admin/console/${slug}`) })));
}

/**
 * A console with a tick for each of its parts. A tick above a group is for the whole group.
 * @param {Set<string>} keys what is ticked, changed by the ticks
 * @param {(key: string) => string} mark a word behind a part, such as "new"
 */
function tickTree(entry, keys, { mark = () => '', onChange = () => {} } = {}) {
	const boxes = [];
	const box = (label, some, one = false) => {
		const input = el('input', { type: 'checkbox', onchange: () => {
			some.forEach(key => (input.checked ? keys.add(key) : keys.delete(key)));
			sync();
			onChange(some);
		} });
		boxes.push(() => {
			const ticked = some.filter(key => keys.has(key)).length;
			input.checked = ticked === some.length;
			input.indeterminate = !one && ticked > 0 && ticked < some.length;
		});
		return el('label', { class: 'aio-check' }, input, ' ', label);
	};
	const sync = () => boxes.forEach(update => update());

	const groups = partsOf(entry);
	const node = el('div', { class: 'aio-pick' },
		box(el('strong', {}, `Everything of ${entry.name}`), groups.flatMap(({ parts }) => parts.map(({ key }) => key))),
		groups.map(({ label, parts }) => {
			const count = el('span', { class: 'aio-pick-count' });
			boxes.push(() => { count.textContent = `${parts.filter(({ key }) => keys.has(key)).length} of ${parts.length}`; });
			return el('details', { open: label !== 'Settings' }, el('summary', {}, box(label, parts.map(({ key }) => key)), ' ', count),
				el('div', { class: 'aio-inside' }, parts.map(({ key, label: name, detail }) => {
					const state = mark(key);
					return el('div', {}, box(name, [key], true), detail && el('span', { class: 'aio-pick-detail' }, detail), state && el('span', { class: 'aio-mark' }, state));
				})));
		}));
	sync();
	return node;
}

const missingText = (missing, end) => missing.flatMap(({ preset, names, own }) => [
	names.length > 0 && notice(`The preset "${preset}" ${end} without: ${names.join(', ')}`, 'warning'),
	own.length > 0 && notice(`The preset "${preset}" will use your own: ${own.join(', ')}`, 'warning'),
].filter(Boolean));

/** @param {string} [slug] only this console */
export async function openExport(app, slug) {
	const entries = (await loadDrafts(app, slug && [slug])).map(draft => {
		const entry = { slug: draft.slug, name: draft.data.name, data: draft.data, needs: {} };
		return { entry, keys: new Set(partsOf(entry).flatMap(({ parts }) => parts.map(({ key }) => key))) };
	});
	openPanel({
		title: 'Export',
		saveLabel: 'Export',
		wide: true,
		body: el('div', {},
			el('p', {}, 'Tick what you want in the file. It holds the drafts, so changes that are not published yet too. Users and the GitHub token are never in it.'),
			entries.map(({ entry, keys }) => {
				const missing = el('div', {});
				const check = () => missing.replaceChildren(...missingText(missingIn(entry, keys), 'is exported'));
				return el('fieldset', {}, el('legend', {}, entry.name), tickTree(entry, keys, { onChange: check }), missing);
			})),
		onSave: async () => {
			const chosen = entries.map(({ entry, keys }) => pick(entry, keys)).filter(Boolean);
			if (!chosen.length) {
				throw new Error('Tick at least one thing.');
			}
			const name = chosen.length === 1 ? `-${chosen[0].slug}` : '';
			save(new Blob([fileText(chosen)], { type: 'application/json' }), `aio-downloader${name}-${new Date().toISOString().slice(0, 10)}.json`);
		},
	});
}

/**
 * @param {string} [slug] the console that was open, so things go there unless someone chooses another one
 * @param {(slugs: string[]) => void} onDone gets the consoles that changed
 */
export async function openImport(app, { slug, onDone }) {
	const [drafts, premade] = await Promise.all([loadDrafts(app), app.api('GET', '/admin/premade')]);
	const isTwin = ({ data }) => drafts.filter(other => other.data.name === data.name).length > 1;
	const names = new Map(drafts.map(draft => [draft.slug, draft.data.name + (isTwin(draft) ? ` (${draft.slug})` : '')]));
	const list = el('div', {});
	const problem = el('div', {});
	let rows = [];

	const show = (text, isPremade = false) => {
		panel.clear();
		problem.replaceChildren();
		rows = [];
		list.replaceChildren();
		try {
			rows = readFile(text).map((entry, i) => importRow(entry, i, isPremade));
			list.replaceChildren(...rows.map(({ node }) => node));
			touched(list);
		} catch (error) {
			problem.replaceChildren(notice(error.message));
		}
	};
	const file = el('input', { type: 'file', accept: '.json,application/json', 'aria-label': 'File', onclick: () => { file.value = ''; }, onchange: async () => {
		if (file.files.length) {
			show(await file.files[0].text());
		}
	} });

	/** One console of the file: what of it, and where to. */
	function importRow(entry, i, isPremade) {
		const every = partsOf(entry).flatMap(({ parts }) => parts.map(({ key }) => key));
		const row = { entry, keys: new Set(every), slug: freeSlug(entry.slug, [...names.keys()]) };
		const isSetting = key => key === 'help' || key.startsWith('settings.');
		let chosen = false; // Did this person tick settings? Then their choice stays.
		// A whole premade console belongs into the open one only if it is for the same console.
		const fitsOpen = names.has(slug) && !canBreak(entry.slug, slug) && (!isPremade || entry.slug === slug);
		row.to = fitsOpen ? ADD + slug : names.has(entry.slug) ? ADD + entry.slug : app.config.isAdmin ? NEW : '';

		const target = () => drafts.find(draft => draft.slug === row.to.slice(row.to.indexOf(':') + 1));
		row.target = target;
		const tree = el('div', {});
		const below = el('div', {});
		const missing = el('div', {});
		const danger = el('div', {});
		const check = () => missing.replaceChildren(...missingText(missingIn(entry, row.keys, row.to.startsWith(ADD) ? target()?.data : null), 'is imported'));
		const draw = () => {
			if (!chosen) {
				// Someone who adds downloads to a console rarely wants another name and tutorial for it.
				every.filter(isSetting).forEach(key => (row.to.startsWith(ADD) ? row.keys.delete(key) : row.keys.add(key)));
			}
			tree.replaceChildren(tickTree(entry, row.keys, {
				mark: key => stateOf(key, entry, target()?.data),
				onChange: some => { chosen ||= some.some(isSetting); check(); },
			}));
			danger.replaceChildren(...(canBreak(entry.slug, target()?.slug) ? [notice(`This list is for the ${entry.name}, and ${names.get(target().slug)} is another console. WAD files of the Wii can break a vWii, and the other way round.`, 'error')] : []));
			below.replaceChildren(row.to === NEW
				? textField('Address name', row.slug, text => { row.slug = text.trim(); }, { name: `slug-${i}`, help: 'Used in links. Small letters, numbers and "-". It cannot be changed later. The built-in tutorials belong to wii, wii-u, vwii and switch.' })
				: el('p', { class: 'description' }, row.to.startsWith(ADD) ? 'Only what is ticked is added or replaced. Everything else stays.'
					: row.to ? 'Its downloads and presets are thrown away first, so only the ticked ones are in it afterwards. Settings without a tick stay.' : ''));
			check();
		};
		const options = [
			...(row.to ? [] : [['', 'Choose a console']]),
			...(app.config.isAdmin ? [[NEW, 'A new console']] : []),
			...[...names].flatMap(([to, name]) => [[ADD + to, `Add to ${name}`], [REPLACE + to, `Replace ${name}`]]),
		];
		row.node = el('fieldset', {}, el('legend', {}, entry.name),
			selectField('Where to', row.to, options, to => { row.to = to; draw(); }, { name: `to-${i}` }), danger, below, tree, missing);
		draw();
		return row;
	}

	/** What is sent to the server. Two consoles of the file can go into the same one, and it is emptied before the first if any of them replaces it. */
	function collect() {
		const replaced = new Set(rows.filter(row => row.keys.size && row.to.startsWith(REPLACE)).map(({ to }) => to.slice(REPLACE.length)));
		const results = new Map(); // slug -> {slug, data, rev}
		for (const [i, row] of rows.entries()) {
			if (!row.keys.size) {
				continue;
			}
			if (!row.to) {
				throw Object.assign(new Error('Choose where this goes.'), { field: `to-${i}` });
			}
			const draft = row.target();
			const to = draft?.slug ?? row.slug;
			if (!draft && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(to) || to.length > 64)) {
				throw Object.assign(new Error('Use only small letters, numbers and "-".'), { field: `slug-${i}` });
			}
			if (!draft && (names.has(to) || results.has(to))) {
				throw Object.assign(new Error('There already is a console with this address name.'), { field: `slug-${i}` });
			}
			const before = results.get(to)?.data ?? draft?.data ?? null;
			results.set(to, { slug: to, rev: draft?.rev ?? 0, data: merge(to, before, row.entry, row.keys, replaced.has(to) && !results.has(to)) });
		}
		if (!results.size) {
			throw new Error(rows.length ? 'Tick at least one thing.' : 'Choose a file or one of the premade consoles first.');
		}
		return { consoles: [...results.values()], replaced: [...replaced] };
	}

	const panel = openPanel({
		title: 'Import',
		saveLabel: 'Import',
		wide: true,
		body: el('div', {},
			el('p', {}, 'Choose an export file, or a list that comes with the plugin. Everything goes into the drafts, so visitors see nothing of it until you publish.'),
			el('div', { class: 'aio-toolbar' }, file, el('span', {}, 'or premade:'),
				premade.consoles.map(entry => button(entry.name, () => { file.value = ''; show(fileText([entry]), true); }))),
			problem, list),
		onSave: async () => {
			const { consoles, replaced } = collect();
			const question = replaced.flatMap(to => {
				const { gone, changed } = losses(drafts.find(draft => draft.slug === to).data, consoles.find(console => console.slug === to).data);
				return [
					gone.length > 0 && el('p', {}, `${names.get(to)} loses: ${gone.join(', ')}`),
					changed.length > 0 && el('p', {}, `Overwritten in ${names.get(to)}: ${changed.join(', ')}`),
					!gone.length && !changed.length && el('p', {}, `${names.get(to)} loses no download and no preset.`),
				];
			}).filter(Boolean);
			if (replaced.length && !await ask('Replace?', el('div', {}, question), 'Replace', { no: 'Keep editing', danger: true })) {
				throw new Error('Nothing was imported.');
			}
			toast('');
			await app.api('POST', '/admin/import', { consoles });
			toast('Imported as draft');
			onDone(consoles.map(({ slug: to }) => to));
		},
	});
}
