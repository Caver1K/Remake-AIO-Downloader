/** The file explorer: on the left what the download has, on the right how it will be in the zip. */
import { browserDeps, el } from '#aio/browser';
import { createHosts } from '#aio/sizes';
import { openArchive, detectType } from '#aio/archive';
import { fetchItem } from '#aio/download';
import { joinPath, pathKey } from '#aio/paths';
import { ON_THE_CARD, outerFolder, suggestPattern } from '#aio/rules';
import { clash, moved, nameOf, nameProblem, onlyNow, parentOf, placesOf, rulesFromPlaces } from '#aio-admin/places';
import { ask, askText, button, notice, openPanel, selectField, textField, touched } from '#aio-admin/ui';

const MANY = 60; // Folders with more files are closed at first.
const isFolder = path => path.endsWith('/');
const isIn = (path, place) => (isFolder(path) ? place.startsWith(path) : place === path);

/** Downloads what the form currently says, also if it is not saved yet. */
export async function openFileChooser({ app, draft }, item, system, suggest, onUse) {
	const deps = {
		...browserDeps(app.config),
		markOf: createHosts({ fetch: (...args) => fetch(...args) }).markOf,
		resolve: () => app.api('POST', '/admin/try', { console: draft.slug, source: item.sources[system], name: item.name, system, lookup: true }),
	};
	// With the name its host gives it, not the one it gets in the zip.
	const { bytes, info } = await fetchItem(deps, draft.slug, { ...item, filename: '' }, system, ({ text }) => console.info(text));
	const about = [info.filename, info.version].filter(Boolean).join(', ');
	if (['file', 'html'].includes(detectType(bytes)) || !item.sources[system].unpack) {
		openExplorer(item, [info.filename], { about, suggest, single: true, onUse });
		return;
	}
	const paths = [...(await openArchive(bytes, deps)).keys()].sort((a, b) => a.localeCompare(b));
	if (!paths.length) {
		throw new Error('This archive is empty.');
	}
	openExplorer(item, paths, { about, suggest, shared: Object.keys(item.sources).length > 1, onUse });
}

/**
 * @param {object} item a download or a preset. Its folder, name and rules are changed when someone clicks "Use this".
 * @param {string[]} paths its files
 * @param {object} options
 * @param {string} options.about what is on the left
 * @param {string} [options.problem] what is missing on the left
 * @param {string[]} [options.suggest] folders that other downloads use
 * @param {boolean} [options.single] one file that is not unpacked
 * @param {boolean} [options.fixed] see rulesFromPlaces()
 * @param {boolean} [options.shared] see rulesFromPlaces()
 * @param {(text: string) => void} options.onUse gets a short summary
 */
export function openExplorer(item, paths, { about, problem = '', suggest = [], single = false, fixed = false, shared = false, onUse }) {
	const before = single ? { kept: new Set(paths), places: new Map([[paths[0], joinPath(item.folder, item.filename || paths[0])]]), unmatched: [], outerMissing: false } : placesOf(paths, item);
	/** folders: new ones, which are still empty */
	let state = { kept: before.kept, places: before.places, folders: new Set() };
	let mode = item.rules.mode;
	const undo = [];
	let selected = new Set(); // Paths on the right.
	let anchor = ''; // Where a selection of several rows starts.
	let several = false; // For fingers: every tap adds to the selection.
	let dragged = null; // {side: 'download' | 'zip', items: string[]}
	const closed = { download: new Set(), zip: new Set() };
	for (const [side, all] of [['download', paths], ['zip', [...before.places.values()]]]) {
		for (const folder of foldersOf(all)) {
			if ((folder === outerFolder(all, true) ? childrenIn(all, folder) : all.filter(path => path.startsWith(folder)).length) > MANY) {
				closed[side].add(folder);
			}
		}
	}

	// What there is right now ----------------------------------------------------

	let list = []; // The files on the right, and their folders.
	let listed = new Set();
	let listFolders = new Set();
	const readList = () => {
		list = [...state.kept].map(file => state.places.get(file)).sort((a, b) => a.localeCompare(b));
		listed = new Set(list);
		listFolders = foldersOf(list);
	};
	const known = path => listFolders.has(path) || listed.has(path) || state.folders.has(path);
	const rules = () => rulesFromPlaces({ paths, ...state, mode, item, fixed, shared });

	// Changes --------------------------------------------------------------------

	const said = el('p', { class: 'aio-explorer-said', role: 'status' });
	const say = (text, isProblem = false) => {
		said.textContent = text;
		said.classList.toggle('aio-problem', isProblem);
	};

	/** Shows a change, or says why it is not possible. */
	function change(values, text, select = selected) {
		const next = { ...state, ...values };
		const place = clash(state, next);
		if (place) {
			say(`Nothing was changed, because there would be two things called ${place}. Rename or move one of them first.`, true);
			draw();
			return;
		}
		undo.push(state);
		state = next;
		selected = new Set(select);
		draw();
		say(text);
		touched(body);
	}

	/** Puts things into a folder, "" is the main folder. */
	function put({ side, items }, folder) {
		let { kept, places, folders } = state;
		const targets = [];
		for (const path of items.filter(path => !items.some(other => other !== path && isFolder(other) && path.startsWith(other)))) {
			const to = folder + nameOf(path);
			if (side === 'zip' && isFolder(path) && folder.startsWith(path)) {
				say('A folder cannot go into itself.', true);
				return;
			}
			const from = places;
			places = moved(places, side === 'zip' ? file => from.get(file) : file => file, path, to);
			if (side === 'zip') {
				folders = new Set([...folders].map(name => (isIn(path, name) ? to + name.slice(path.length) : name)));
			} else {
				kept = new Set([...kept, ...paths.filter(file => isIn(path, file))]);
			}
			targets.push(to);
		}
		if (side === 'zip' && targets.every(to => items.includes(to))) {
			return; // Dropped where it was.
		}
		closed.zip.delete(folder);
		change({ kept, places, folders }, `${targets.map(nameOf).join(', ')} is now in ${folder || 'the main folder'}.`, targets);
	}

	function rename(path, to, text) {
		const { places } = state;
		const folders = new Set([...state.folders].map(name => (isIn(path, name) ? to + name.slice(path.length) : name)).filter(Boolean));
		change({ places: moved(places, file => places.get(file), path, to), folders }, text, to && to !== parentOf(path) ? [to] : []);
	}

	async function askName() {
		const [path] = selected;
		const old = nameOf(path).replace(/\/$/, '');
		const name = await askText(`Rename ${old}`, 'New name', old, 'Rename', { check: nameProblem, help: isFolder(path) ? '' : 'Later versions of this file get this name too.' });
		if (name !== null && name !== old) {
			rename(path, parentOf(path) + name + (isFolder(path) ? '/' : ''), `${old} is now called ${name}.`);
		}
		focusOn([...selected][0]);
	}

	/** In the selected folder, or next to the selected file. */
	const here = () => {
		const [path = ''] = selected;
		return isFolder(path) ? path : parentOf(path);
	};

	async function newFolder() {
		const parent = here();
		const name = await askText(`New folder in ${parent || 'the main folder'}`, 'Name', '', 'Create', { check: nameProblem });
		if (name !== null) {
			closed.zip.delete(parent);
			change({ folders: new Set([...state.folders, `${parent}${name}/`]) }, `The folder ${name} is empty. Drag something into it, or it will not be in the zip.`, [`${parent}${name}/`]);
			focusOn(`${parent}${name}/`);
		}
	}

	/** The same as dragging, for the keyboard and for phones. */
	async function chooseFolder() {
		const items = [...selected];
		const folders = ['', ...new Set([...listFolders, ...state.folders, ...suggestions()])].filter(folder => !items.some(path => isFolder(path) && folder.startsWith(path))).sort((a, b) => a.localeCompare(b));
		let folder = '';
		let name = '';
		const fields = el('div', {},
			selectField('Folder', '', folders.map(path => [path, path || 'Main folder']), value => { folder = value; }),
			textField('New folder in it', '', text => { name = text.trim(); }, { help: 'Can stay empty.' }));
		if (await ask(`Move ${items.map(path => nameOf(path)).join(', ')}`, fields, 'Move')) {
			const problem = name && nameProblem(name);
			if (problem) {
				say(problem, true);
			} else {
				put({ side: 'zip', items }, name ? `${folder}${name}/` : folder);
			}
		}
		focusOn([...selected][0]);
	}

	function takeOut() {
		const [path] = selected;
		rename(path, parentOf(path), `Everything in ${nameOf(path)} is now in ${parentOf(path) || 'the main folder'}.`);
	}

	function leaveOut() {
		const items = [...selected];
		change({
			kept: new Set([...state.kept].filter(file => !items.some(path => isIn(path, state.places.get(file))))),
			folders: new Set([...state.folders].filter(name => !items.some(path => isIn(path, name)))),
		}, `Left out: ${items.map(nameOf).join(', ')}. Tick it on the left to get it back.`, []);
	}

	/** Folders such as "apps" that are inside others. On an SD card they have to be in the main folder. */
	function buried() {
		const all = [...listFolders].map(path => ({ path, name: nameOf(path) })).filter(({ name }) => ON_THE_CARD.test(name)).sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
		return all.some(({ path, name }) => path === name) ? [] : all.filter(({ path }) => parentOf(path) === parentOf(all[0].path));
	}
	function raise() {
		const found = buried();
		const names = found.map(({ name }) => name);
		change({ places: found.reduce((places, { path, name }) => moved(places, file => places.get(file), path, name), state.places) }, `${names.join(' and ')} ${names.length > 1 ? 'are' : 'is'} in the main folder now. Leave out the rest if you do not need it.`, names);
	}

	const tools = {
		new: button('New folder', newFolder),
		rename: button('Rename', askName),
		move: button('Move to...', chooseFolder),
		contents: button('Remove folder, keep contents', takeOut, { title: 'Puts what is in this folder one level higher' }),
		...(!single && { out: button('Leave out', leaveOut) }),
		undo: button('Undo', () => {
			state = undo.pop();
			selected = new Set();
			draw();
			say('Undone.');
		}),
		several: button('Select several', () => {
			several = !several;
			tools.several.setAttribute('aria-pressed', String(several));
		}, { class: 'button aio-for-fingers', 'aria-pressed': 'false' }),
		reset: button('Start again', () => change({
			kept: new Set(paths), places: new Map(paths.map(path => [path, fixed ? joinPath(item.folder, path) : path])), folders: new Set(),
		}, 'Everything is as it is in the download.', [])),
	};

	// The two sides ----------------------------------------------------------------

	const suggestions = () => suggest.map(name => `${name}/`).filter(folder => !known(folder) && ![...listFolders, ...state.folders].some(other => pathKey(other) === pathKey(folder)));
	const left = el('div', { class: 'aio-tree', role: 'group', 'aria-label': 'In the download' });
	const right = el('div', { class: 'aio-tree', role: 'tree', 'aria-label': 'In the zip', 'aria-multiselectable': 'true' });
	const main = droppable(el('div', { class: 'aio-node aio-main', style: '--level:0' }, el('span', { class: 'aio-folder', 'aria-hidden': 'true' }), 'Main folder of the SD card'), '');

	/** Makes a row, or the empty space below all rows, a place to drop something. The folder that gets it is marked, also for a file in it. */
	function droppable(node, folder) {
		let timer;
		const target = () => (folder ? right.querySelector(`[data-path="${CSS.escape(folder)}"]`) : main) ?? node;
		const leave = () => { clearTimeout(timer); target().classList.remove('aio-drop'); };
		node.addEventListener('dragover', event => {
			if (!dragged) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			if (!target().classList.contains('aio-drop')) {
				target().classList.add('aio-drop');
				timer = setTimeout(() => { // A closed folder opens after a moment.
					if (closed.zip.delete(folder)) {
						draw();
					}
				}, 700);
			}
		});
		node.addEventListener('dragleave', leave);
		node.addEventListener('drop', event => {
			event.preventDefault();
			event.stopPropagation();
			leave();
			if (dragged) {
				put(dragged, folder);
			}
			dragged = null;
		});
		return node;
	}

	const draggable = (side, path) => ({
		draggable: 'true',
		ondragstart: event => {
			event.stopPropagation();
			dragged = { side, items: side === 'zip' && selected.has(path) ? [...selected] : [path] };
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', path);
		},
		ondragend: () => { dragged = null; },
	});
	const indent = path => `--level:${path.replace(/\/$/, '').split('/').length - 1}`;
	const sign = path => el('span', { class: isFolder(path) ? 'aio-folder' : 'aio-page-sign', 'aria-hidden': 'true' });

	function fold(side, path) {
		const isClosed = closed[side].has(path);
		return el('button', {
			type: 'button', class: 'aio-fold', 'aria-expanded': String(!isClosed), 'aria-label': `${isClosed ? 'Open' : 'Close'} ${path}`, ...(side === 'zip' && { tabindex: '-1' }),
			onclick: event => { event.stopPropagation(); toggle(side, path); },
		}, isClosed ? '▸' : '▾');
	}
	function toggle(side, path) {
		closed[side][closed[side].has(path) ? 'delete' : 'add'](path);
		draw();
		if (side === 'zip') {
			focusOn(path);
		} else {
			left.querySelector(`[data-path="${CSS.escape(path)}"] .aio-fold`)?.focus();
		}
	}

	function leftRow(path) {
		const files = isFolder(path) ? paths.filter(file => file.startsWith(path)) : [path];
		const count = files.filter(file => state.kept.has(file)).length;
		const tick = el('input', { type: 'checkbox', checked: count === files.length, disabled: single, 'aria-label': `Keep ${path}`, onchange: () => {
			const kept = new Set(state.kept);
			files.forEach(file => kept[tick.checked ? 'add' : 'delete'](file));
			change({ kept }, tick.checked ? `Added: ${nameOf(path)}` : `Left out: ${nameOf(path)}`, []);
			left.querySelector(`[data-path="${CSS.escape(path)}"] input`)?.focus();
		} });
		tick.indeterminate = count > 0 && count < files.length;
		const isSame = [...selected].some(place => files.some(file => state.kept.has(file) && isIn(place, state.places.get(file))));
		return el('div', { class: `aio-node${count ? '' : ' aio-left-out'}${isSame ? ' aio-same' : ''}`, 'data-path': path, style: indent(path), ...draggable('download', path) },
			isFolder(path) ? fold('download', path) : el('span', { class: 'aio-fold' }),
			el('label', {}, tick, sign(path), el('span', { class: 'aio-file' }, nameOf(path).replace(/\/$/, ''))));
	}

	function rightRow(path, isSuggested) {
		const isNew = !isSuggested && isFolder(path) && !listFolders.has(path);
		const node = el('div', {
			class: `aio-node${isSuggested || isNew ? ' aio-empty' : ''}`, role: 'treeitem', tabindex: '-1', 'data-path': path, style: indent(path),
			'aria-level': String(path.replace(/\/$/, '').split('/').length), 'aria-selected': String(selected.has(path)), 'aria-label': `${path}${isSuggested ? ', used by other downloads' : isNew ? ', empty' : ''}`,
			...(isFolder(path) && !isSuggested && !isNew && { 'aria-expanded': String(!closed.zip.has(path)) }),
			...(!isSuggested && draggable('zip', path)),
			onclick: event => {
				if (event.shiftKey) {
					selectTo(path);
				} else {
					select(path, several || event.ctrlKey || event.metaKey);
				}
				focusOn(path);
			},
			ondblclick: () => (isFolder(path) ? !isNew && !isSuggested && toggle('zip', path) : askName()),
		}, isFolder(path) && !isSuggested && !isNew ? fold('zip', path) : el('span', { class: 'aio-fold' }),
		sign(path), el('span', { class: 'aio-file' }, nameOf(path).replace(/\/$/, '')),
		(isSuggested || isNew) && el('span', { class: 'aio-target' }, isSuggested ? 'used by other downloads' : 'empty'));
		return droppable(node, isFolder(path) ? path : parentOf(path));
	}

	/** Everything from where the selection started to this row. */
	function selectTo(path) {
		const all = [...right.children].map(row => row.dataset.path);
		const [from, to] = [Math.max(0, all.indexOf(anchor)), all.indexOf(path)].sort((a, b) => a - b);
		selected = new Set(all.slice(from, to + 1).filter(known));
		draw();
	}
	function select(path, more) {
		anchor = path;
		selected = more ? new Set([...selected].includes(path) ? [...selected].filter(other => other !== path) : [...selected, path]) : new Set([path]);
		draw();
	}
	function focusOn(path) {
		const node = path && right.querySelector(`[data-path="${CSS.escape(path)}"]`);
		(node || right.querySelector('[tabindex="0"]'))?.focus();
	}

	right.addEventListener('keydown', event => {
		const rows = [...right.children];
		const at = rows.indexOf(document.activeElement);
		if (at < 0 || event.ctrlKey || event.altKey || event.metaKey) {
			return;
		}
		const { path } = rows[at].dataset;
		const isClosed = closed.zip.has(path);
		const actions = {
			ArrowDown: () => go(rows[at + 1], event.shiftKey), ArrowUp: () => go(rows[at - 1], event.shiftKey), Home: () => go(rows[0]), End: () => go(rows.at(-1)),
			ArrowRight: () => isFolder(path) && (isClosed ? toggle('zip', path) : go(rows[at + 1])),
			ArrowLeft: () => (isFolder(path) && !isClosed && rows[at].hasAttribute('aria-expanded') ? toggle('zip', path) : go(rows.find(row => row.dataset.path === parentOf(path)))),
			Enter: () => tools.move.click(), ' ': () => select(path, true), F2: () => tools.rename.click(), Delete: () => tools.out?.click(),
		};
		if (actions[event.key]) {
			event.preventDefault();
			actions[event.key]();
			if (event.key === ' ') {
				focusOn(path);
			}
		}
	});
	function go(row, more = false) {
		if (row) {
			(more ? selectTo : select)(row.dataset.path);
			focusOn(row.dataset.path);
		}
	}

	/** Rows of everything that is not inside a closed folder, folders first. */
	function rowsOf(all, isClosed, make) {
		const inside = base => {
			const names = [...new Set(all.filter(path => path.startsWith(base) && path !== base).map(path => {
				const rest = path.slice(base.length);
				return base + (rest.includes('/') ? rest.slice(0, rest.indexOf('/') + 1) : rest);
			}))].sort((a, b) => Number(isFolder(b)) - Number(isFolder(a)) || a.localeCompare(b));
			return names.flatMap(path => [make(path), ...(isFolder(path) && !isClosed(path) ? inside(path) : [])]);
		};
		return inside('');
	}

	const hint = el('p', { class: 'aio-explorer-hint' });
	let hintFor = []; // It takes a while with thousands of files.
	const count = el('span', { class: 'description' });
	const shortcut = button('', raise, { class: 'button aio-shortcut' });
	function draw() {
		readList();
		const scroll = [left.scrollTop, right.scrollTop];
		const suggested = suggestions();
		selected = new Set([...selected].filter(path => known(path) || suggested.includes(path)));
		left.replaceChildren(...rowsOf(paths, path => closed.download.has(path), leftRow));
		right.replaceChildren(...rowsOf([...list, ...state.folders], path => closed.zip.has(path), path => rightRow(path, false)), ...suggested.map(path => rightRow(path, true)));
		(right.querySelector('[aria-selected=true]') ?? right.firstElementChild)?.setAttribute('tabindex', '0');
		[left.scrollTop, right.scrollTop] = scroll;

		const items = [...selected];
		const isReal = items.length > 0 && !items.some(path => suggested.includes(path));
		tools.rename.disabled = !isReal || items.length > 1;
		tools.move.disabled = !isReal;
		tools.contents.disabled = !isReal || items.length > 1 || !listFolders.has(items[0]);
		if (tools.out) {
			tools.out.disabled = !isReal;
		}
		tools.undo.disabled = !undo.length;
		const names = fixed || single ? [] : buried().map(({ name }) => name.replace(/\/$/, ''));
		shortcut.hidden = !names.length;
		shortcut.textContent = `Put ${names.join(' and ')} in the main folder`;
		count.textContent = `${state.kept.size} of ${paths.length} file${paths.length === 1 ? '' : 's'}`;

		if (hintFor[0] === state && hintFor[1] === mode) {
			return; // Only something else is selected now.
		}
		hintFor = [state, mode];
		hint.textContent = '';
		if (!single && state.kept.size) {
			try {
				const now = rules().rules;
				const numbered = now.moves.map(({ to }) => to).find(to => suggestPattern(to) !== to);
				const [old] = onlyNow(now);
				hint.textContent = numbered ? `"${numbered}" has a version number in its name. It stays like this for later versions too, so better rename it.`
					: old ? `There is more than one like "${old}" here, so this place is only for exactly that name. After a new version with another number, choose again.` : '';
			} catch (error) {
				hint.textContent = error.message;
			}
		}
	}

	// The window -------------------------------------------------------------------

	const body = el('div', { class: 'aio-explorer' },
		before.unmatched.length > 0 && notice(shared ? `These rules match nothing in this file. They stay, because this download has other files too: ${before.unmatched.join(', ')}`
			: before.changed ? `${item.name || 'This'} is packed differently now. These choices from before fit nothing any more and will be removed: ${before.unmatched.join(', ')}. Please check the places again.`
				: `Not in the download any more, so there is nothing to leave out: ${before.unmatched.join(', ')}`, before.changed || shared ? 'warning' : 'info'),
		before.outerMissing && !shared && notice('This archive has no single outer folder any more. Please check the places again.', 'warning'),
		problem && notice(problem, 'warning'),
		el('p', { class: 'description aio-for-mouse' }, single ? 'Drag the file on the right to the folder where it should be.'
			: 'Tick on the left what you want. On the right, drag files and folders to where they should be. You can also drag from the left to the right. Hold Ctrl or Shift to select several.'),
		el('p', { class: 'description aio-for-fingers' }, single ? 'Tap the file, then "Move to...".' : 'First what is in the download: tick what you want. Below that is the SD card: tap something, then "Move to...".'),
		el('div', { class: 'aio-sides' },
			el('section', {}, el('h3', {}, 'In the download'), el('div', { class: 'aio-toolbar' }, el('span', { class: 'description' }, about), count), left),
			el('section', {}, el('h3', {}, 'In the zip'), el('div', { class: 'aio-toolbar' }, shortcut, Object.values(tools)), el('div', {}, main, droppable(right, '')))),
		said, hint,
		!single && selectField('Files that a later version adds', mode, [['keep-except', 'Keep them'], ['keep-only', 'Leave them out, unless they are in a folder you kept']], value => { mode = value; draw(); }),
		el('p', { class: 'description' }, 'The newest version is downloaded every time. These places are kept for all later versions, also if their files have another version number in their names.'));

	openPanel({
		title: item.name ? `Files of ${item.name}` : 'Files',
		wide: 'full',
		saveLabel: 'Use this',
		body,
		onSave: async () => {
			if (!state.kept.size) {
				throw new Error('Keep at least one file.');
			}
			if (single) {
				const place = state.places.get(paths[0]);
				const name = nameOf(place);
				item.folder = parentOf(place).replace(/\/$/, '');
				item.filename = name === paths[0] ? '' : name;
			} else {
				const answer = rules();
				item.rules = answer.rules;
				if (!fixed) {
					item.folder = answer.folder;
					item.skipOuter = answer.skipOuter;
				}
			}
			const tops = [...new Set(list.map(path => (path.includes('/') ? path.slice(0, path.indexOf('/') + 1) : path)))];
			onUse(`${state.kept.size} of ${paths.length} file${paths.length === 1 ? '' : 's'}, in: ${tops.slice(0, 6).join(', ')}${tops.length > 6 ? ` and ${tops.length - 6} more` : ''}. Not saved yet.`);
		},
	});
	draw();
}

/** How many files and folders are right in a folder. */
const childrenIn = (all, folder) => new Set(all.map(path => path.slice(folder.length).split('/')[0])).size;

/** Every folder in these paths, also those around other folders. */
function foldersOf(list) {
	return new Set(list.flatMap(path => path.split('/').slice(0, -1).map((_, i, parts) => `${parts.slice(0, i + 1).join('/')}/`)));
}
