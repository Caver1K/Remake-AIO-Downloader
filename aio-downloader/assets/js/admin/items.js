/** The side panel for one download. */
import { el } from '#aio/browser';
import { formatSize } from '#aio/download';
import { FOLDERS } from '#aio/help';
import { suggestPattern } from '#aio/rules';
import { itemFromShop } from '#aio/shop';
import { isForPc, needsSite, optionKey, optionOf } from '#aio/sources';
import { openFileChooser } from '#aio-admin/files';
import { assetPattern, driveId, driveLink, itemFromStore, openReleasePicker, openStorePicker } from '#aio-admin/pickers';
import { ask, button, checkField, choose, newId, notice, openPanel, run, selectField, signButton, textField, touched } from '#aio-admin/ui';

const TYPES = { osc: 'Open Shop Channel (Wii, vWii)', hbas: 'Homebrew App Store (Wii U, Switch)', github: 'GitHub, newest release', drive: 'Google Drive', url: 'Direct link' };
export const SYSTEMS = { windows: 'Windows', linux: 'Linux', mac: 'Mac' };
const EMPTY = {
	osc: { slug: '' },
	hbas: { store: 'wiiu', slug: '' },
	github: { repo: '', asset: '', prerelease: false },
	drive: { fileId: '' },
	url: { url: '', proxy: false, fresh: false },
};

const dropdownOf = ({ sections }, item) => sections.find(({ id }) => id === item.section)?.dropdown;

/** Who gets this file of a download, such as "Windows" or a choice of the dropdown. "" if it is for everyone. */
export function fileFor(data, item, key) {
	return SYSTEMS[key] ?? dropdownOf(data, item)?.options.find(({ id }) => id === optionOf(key))?.name ?? '';
}

/** For the list: where a download comes from. */
export function sourceText(data, item) {
	const names = Object.keys(item.sources).map(key => fileFor(data, item, key)).filter(Boolean);
	const types = [...new Set(Object.values(item.sources).map(({ type }) => TYPES[type]))];
	return types.join(' / ') + (names.length ? ` (${names.join(', ')})` : '');
}

export const REFUSED = 'Visitors cannot get this file yet, because its host refuses other websites.';
/** @param {object} answer of the test */
export const isRefused = (source, answer) => source.type === 'url' && answer.ok && !answer.cors && !source.proxy;

/** A link to one version on GitHub, as a source that always gives the newest one. Null for other links. */
export function frozenRelease(url) {
	const [, repo, version, name] = url.match(/^https:\/\/(?:www\.)?github\.com\/([\w.-]+\/[\w.-]+)\/releases\/download\/([^/]+)\/([^/?#]+)(?:[?#].*)?$/i) ?? [];
	try {
		// Without a number it is a tag such as "latest", which its makers move to the newest version themselves.
		return repo && /\d/.test(version) ? { version: decodeURIComponent(version), repo, asset: assetPattern(decodeURIComponent(name), decodeURIComponent(version)) } : null;
	} catch {
		return null; // Not UTF-8.
	}
}

/** The part of an address that looks like one certain version, as in ".../Tool-1.2.exe". "" if there is none. */
export function fixedPart(url) {
	if (!URL.canParse(url)) {
		return '';
	}
	const parts = new URL(url).pathname.split('/').filter(Boolean).map(part => {
		try {
			return decodeURIComponent(part);
		} catch {
			return part; // Not UTF-8.
		}
	});
	return parts.find((part, i) => {
		const name = part.replace(/(\.tar)?\.[a-z\d]*[a-z][a-z\d]*$/i, ''); // The number in ".7z" is no version.
		return parts[i - 1] !== 'api' && !(/^v\d+$/i.test(part) && !/^(download|tags?)$/i.test(parts[i - 1]) && i < parts.length - 1)
			&& /(?<!\d)\d+\.\d+|(?<!\d|x(?=86))\d+_\d+|(^|[\s_.-])(v|r|rc|beta|alpha|build)[-_.]?\d+(?![a-z\d])|(^|\D)20\d\d([-_]?)\d\d\4\d\d(?!\d)|^[\da-f]{40}$/i.test(name);
	}) ?? '';
}

/** What to say about such an address. "" if nothing. */
export function fixedHint({ type, url }) {
	const part = type === 'url' ? fixedPart(url) : '';
	return part && `"${part}" in the address looks like one certain version. If the address always gives that one, visitors never get a newer one.`;
}

export function newItem({ sections }) {
	return {
		id: '', name: '', description: '', icon: '', section: sections[0]?.id ?? '', enabled: true, models: [], writesNand: false, warning: '',
		skipOuter: false, folder: '', filename: '', sources: { any: newSource('url') }, rules: { mode: 'keep-except', patterns: [], moves: [] },
	};
}

/** Is everything filled in that a test needs? */
export function isComplete(source) {
	switch (source.type) {
		case 'github': return /^[\w-]+\/[\w.-]+$/.test(source.repo) && source.asset !== '';
		case 'drive': return source.fileId !== '';
		case 'url': return URL.canParse(source.url) && source.url.startsWith('https://');
		default: return /^[\w.-]+$/.test(source.slug);
	}
}

/** What is wrong with an address, as far as one can see. "" if nothing. */
export function linkHint({ type, url }) {
	if (type !== 'url' || !url) {
		return '';
	}
	const address = url.replace(/^https?:\/\//i, '');
	if (/^(drive|docs)\.google\.com\//i.test(address)) {
		return 'This is a Google Drive link. Choose "Google Drive" under "Where it comes from".';
	}
	if (/^(www\.)?github\.com\/[\w.-]+\/[\w.-]+\/?(releases(\/latest|\/tag\/[^/]+)?\/?)?$/i.test(address)) {
		return 'This is a page on GitHub, not a file. Choose "GitHub, newest release" under "Where it comes from".';
	}
	return isComplete({ type, url }) ? '' : 'Use a full address that starts with https://';
}

const TEST_AFTER = 800;

const newSource = (type, unpack = true) => ({ type, ...EMPTY[type], unpack });

export function editItem(context, item, isNew = false) {
	const { draft, save, publish } = context;
	const values = structuredClone(item);
	const form = itemForm(context, values, isNew);
	let saved = false; // Then the list has the new marks already.
	const panel = openPanel({
		title: isNew ? 'Add download' : `Edit ${item.name}`,
		body: form,
		onClose: () => !saved && [...form.querySelectorAll('.aio-source')].some(source => source.tested) && context.refresh(),
		onSave: async () => {
			if (!values.models) {
				throw Object.assign(new Error('Tick at least one model.'), { field: 'models' });
			}
			if (values.models.length === draft.data.models.length) {
				values.models = [];
			}
			const failed = [...form.querySelectorAll('.aio-source')].map(source => source.failed).find(Boolean);
			if (failed && !await ask('Save it anyway?', `The test of this download failed: ${failed}`, 'Save anyway', { no: 'Keep editing' })) {
				throw new Error(`Not saved. ${failed}`);
			}
			await save(data => {
				const place = data.items.findIndex(({ id }) => id === item.id);
				if (isNew) {
					data.items.push({ ...values, id: newId(values.name, data.items.map(({ id }) => id)) });
				} else if (place < 0) {
					throw new Error('This download was deleted in the meantime.');
				} else {
					data.items[place] = values;
					data.items.filter(({ card }) => card === item.id).forEach(part => { part.section = values.section; });
				}
			});
			saved = true;
		},
		publish,
		extra: isNew ? [] : [button('Duplicate', () => {
			panel.close();
			editItem(context, { ...values, models: values.models ?? [], id: '', name: `${values.name} (copy)` }, true); // With what is in the form right now.
		}), button('Delete', event => run(event.target, async () => {
			if (await ask(`Delete ${item.name}?`, `It disappears for visitors once you publish.${inPresets(draft.data, item)}`, 'Delete', { danger: true })) {
				await save(data => { data.items = data.items.filter(({ id }) => id !== item.id); });
				panel.close();
			}
		}), { danger: true })],
	});
	if (isNew) {
		form.querySelector('input').focus();
	}
}

function inPresets({ presets }, { id }) {
	const names = presets.filter(({ items }) => items.includes(id)).map(({ name }) => name);
	return names.length ? ` It is also taken out of ${names.length === 1 ? 'this preset' : 'these presets'}: ${names.join(', ')}.` : '';
}

/**
 * After a change of the section: files for the choices of a dropdown which that section does not have make no sense.
 * @returns {string[]} the choices whose files are gone
 */
function fitSources(item, dropdown) {
	const all = Object.entries(item.sources);
	const fits = ([key]) => optionOf(key) === null || dropdown?.options.some(({ id }) => id === optionOf(key));
	const fitting = all.filter(fits);
	if (fitting.length < all.length) {
		item.sources = fitting.length ? Object.fromEntries(fitting) : { any: all[0][1] };
	}
	return all.filter(entry => !fits(entry)).map(([key]) => optionOf(key));
}

/** Which other download has the card this one is on. Empty if there is no other one in the section. */
function cardField({ data }, item) {
	const node = el('div', {});
	const chosen = { [item.section]: item.card }; // Per section, so the old one brings it back.
	const along = item.id ? data.items.filter(({ card }) => card === item.id).map(({ name }) => name) : [];
	node.draw = () => {
		const others = data.items.filter(({ id, section, card }) => id !== item.id && section === item.section && !card);
		item.card = others.find(({ id }) => id === chosen[item.section])?.id ?? '';
		node.replaceChildren(...(others.length ? [selectField('Show on one card with', item.card, [['', 'A card of its own'], ...others.map(({ id, name }) => [id, name])], id => { item.card = id; chosen[item.section] = id; }, {
			name: 'card', help: 'Visitors then see one card with one tick for all of its downloads, next to each other. Each keeps its own name, icon, source and folder.',
		})] : []), along.length ? el('p', { class: 'description' }, `Also on this card: ${along.join(', ')}`) : '');
	};
	node.draw();
	return node;
}

/** Says what a change of the section does to the files, and brings them back if the old section is chosen again. */
function sectionField({ data }, item, sources, card) {
	const lost = el('div', { role: 'status' });
	let before = null; // The files before the last change, and what was made of them.
	return [selectField('Section', item.section, data.sections.map(({ id, name }) => [id, name]), id => {
		if (JSON.stringify(item.sources) !== before?.fitted) {
			before = { sources: item.sources, options: dropdownOf(data, item)?.options ?? [] };
		}
		item.section = id;
		item.sources = structuredClone(before.sources);
		const names = fitSources(item, dropdownOf(data, item)).map(gone => before.options.find(option => option.id === gone)?.name ?? gone);
		sources.draw();
		card.draw();
		before.fitted = JSON.stringify(item.sources);
		lost.replaceChildren(...(names.length ? [notice(`This section has no choice for ${names.join(', ')}. If you save it like this, ${item.sources.any
			? `everyone gets the file for ${names[0]}` : 'those files are removed'}. Choose the old section again to get everything back.`, 'warning')] : []));
	}, { name: 'section' }), lost];
}

/** The fields of a download. They change `item` itself. */
function itemForm(context, item, isNew) {
	const { data } = context.draft;
	const sources = sourcesForm(context, item, isNew);
	const places = placeForm(context, item, sources);
	const card = cardField(context.draft, item);
	['input', 'change'].forEach(type => sources.addEventListener(type, places.sourceChanged));
	return el('div', {},
		textField('Name', item.name, text => { item.name = text; }, { name: 'name' }),
		textField('Description', item.description, text => { item.description = text; }, { name: 'description', area: true }),
		textField('Icon', item.icon, text => { item.icon = text; }, { name: 'icon', placeholder: 'https://', help: 'Address of a picture. Can stay empty.' }),
		...sectionField(context.draft, item, sources, card),
		card,
		checkField('Visible for visitors', item.enabled, on => { item.enabled = on; }),
		checkField('Writes to system memory', item.writesNand, on => { item.writesNand = on; }, { help: 'Shows this as a label on the page.' }),
		textField('Warning label', item.warning, text => { item.warning = text; }, { name: 'warning', placeholder: 'Only for ...', help: 'A label of your own, at most 60 characters. Can stay empty.' }),
		data.models.length > 1 && modelTicks(item, data.models),
		el('h3', {}, 'Source'),
		sources,
		el('h3', {}, 'Files in the zip'),
		places);
}

/** The browser cannot open a file whose host refuses other websites. Offers the way through this site first. */
async function mayGoThroughSite({ app, draft }, source, system, sources) {
	if (source.type !== 'url' || source.proxy || !isComplete(source)) {
		return;
	}
	const answer = await app.api('POST', '/admin/try', { console: draft.slug, system, source });
	if (isRefused(source, answer) && await ask('Send it through this site?', 'The host of this file refuses other websites, so neither this window nor your visitors can get it directly. It can go through this server, which costs traffic.', 'Switch the CORS proxy on')) {
		source.proxy = true;
		sources.draw();
		touched(sources);
	}
}

/** Folders that the other downloads of this console use, for the explorer. @param {string} [except] the id of the one it is for */
export function usedFolders({ slug, data }, except) {
	const first = path => path.split('/').find(Boolean);
	const all = [FOLDERS[slug], ...data.items.filter(({ id }) => id !== except).flatMap(({ folder, rules }) => [first(folder), ...(folder ? [] : rules.moves.filter(({ to }) => to.includes('/')).map(({ to }) => first(to)))])];
	return [...new Set(all.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Which files go into the zip, and where. With the explorer, or by hand. */
function placeForm(context, item, sources) {
	const node = el('div', {});
	const result = el('p', { class: 'aio-works', role: 'status' });
	/** Proxy and fresh copy do not change which file it is. */
	const files = () => JSON.stringify(Object.entries(item.sources).map(([key, { proxy: _, fresh: __, ...source }]) => [key, source]));
	let chosenFor = files();
	node.sourceChanged = () => {
		if (files() !== chosenFor) {
			chosenFor = files();
			const { patterns, moves } = item.rules;
			result.textContent = patterns.length || moves.length || item.skipOuter ? 'This is another file now, so please choose its files and folders again.' : '';
		}
	};
	const explore = async () => {
		const { data } = context.draft;
		const keys = Object.keys(item.sources);
		const system = keys.length === 1 ? keys[0]
			: await choose('For which file?', 'This download has several files. The folders and rules are for all of them.', [...keys.map(key => [fileFor(data, item, key), key]), ['Cancel', '']]);
		if (system) {
			await mayGoThroughSite(context, item.sources[system], system, sources);
			await openFileChooser(context, item, system, usedFolders(context.draft, item.id || undefined), text => { draw(); touched(node); result.textContent = `✓ ${text}`; });
		}
	};
	function draw() {
		result.textContent = '';
		node.replaceChildren(
			el('p', { class: 'description' }, 'Opens a window like a file explorer: tick what you want, and drag it to where it should be on the SD card.'),
			button('Choose files and folders', event => run(event.target, explore), { class: 'button aio-explore' }),
			result,
			textField('Folder in the zip', item.folder, text => { item.folder = text; result.textContent = ''; }, { name: 'folder', placeholder: 'Main folder of the SD card', help: 'For example apps, or PC Tools/My Tool. Empty is the main folder of the SD card.' }),
			textField('File name', item.filename, text => { item.filename = text; result.textContent = ''; }, { name: 'filename', help: 'Only for files that are not unpacked. Empty keeps the original name.' }),
			rulesForm(item));
	}
	draw();
	return node;
}

function modelTicks(item, models) {
	const ticked = new Set(item.models.length ? item.models : models.map(({ id }) => id)); // [] means all
	return el('fieldset', { class: 'aio-ticks' }, el('legend', {}, 'Works on'), models.map(({ id, name }) => checkField(name, ticked.has(id), on => {
		ticked[on ? 'add' : 'delete'](id);
		item.models = ticked.size ? [...ticked] : null;
	}, { name: 'models' })));
}

function sourcesForm(context, item, isNew) {
	const node = el('div', {});
	function draw() {
		const dropdown = dropdownOf(context.draft.data, item);
		const kind = item.sources.any ? 'any' : isForPc(item) ? 'pc' : dropdown ? 'dropdown' : 'pc';
		const options = dropdown?.options ?? [];
		const choice = selectField('Which file', kind, [
			['any', 'The same file for everyone'], ['pc', 'Different files for Windows, Linux and Mac'],
			...(options.length ? [['dropdown', `Different files per choice of "${dropdown.name || 'Dropdown'}"${dropdown.enabled ? '' : ' (switched off)'}`]] : []),
		], value => {
			const [first] = Object.values(item.sources);
			item.sources = { [value === 'any' ? 'any' : value === 'pc' ? 'windows' : optionKey(options[0].id)]: first ?? newSource('url') };
			draw();
		}, { name: 'sources', help: options.length ? '' : 'For files per choice of a dropdown of your own, add one to the section first: "Edit section".' });
		node.replaceChildren(choice, ...(kind !== 'any'
			? (kind === 'pc' ? Object.entries(SYSTEMS) : options.map(({ id, name }) => [optionKey(id), name])).map(([system, name]) => el('fieldset', { class: 'aio-system' },
				el('legend', {}, name),
				checkField(`Available for ${name}`, item.sources[system], on => {
					if (on) {
						item.sources[system] = newSource('url');
					} else {
						delete item.sources[system];
					}
					draw();
				}),
				item.sources[system] && sourceForm(context, item, system)))
			: [sourceForm(context, item, 'any')]));
	}
	draw();
	node.draw = draw;
	if (isNew) { // Chosen from a list or copied, so there is already something to test.
		node.querySelectorAll('.aio-source').forEach(source => source.test());
	}
	return node;
}

function sourceForm(context, item, system) {
	const at = `sources.${system}`;
	const node = el('div', { class: 'aio-source' });
	const source = () => item.sources[system];
	const set = key => value => { source()[key] = value; testSoon(); };
	let result;
	let timer;
	let latest = 0;

	/** Every link is tested as soon as it is complete, without clicking anything. */
	function testSoon() {
		clearTimeout(timer);
		latest++;
		node.failed = '';
		result.replaceChildren();
		const hint = linkHint(source());
		if (hint) {
			timer = setTimeout(() => result.replaceChildren(el('p', { class: 'aio-problem' }, hint)), TEST_AFTER);
		} else if (isComplete(source())) {
			timer = setTimeout(() => node.isConnected && testDownload(), TEST_AFTER);
		}
	}
	node.test = testSoon;

	const fields = {
		osc: s => [textField('App', s.slug, set('slug'), {
			name: `${at}.slug`, help: 'The short name of the app in the Open Shop Channel. Its newest version is always used.',
			after: button('Choose app', () => openStorePicker(context.draft, app => {
				Object.assign(s, itemFromShop(app, context.draft.data).sources.any, { unpack: s.unpack });
				redraw();
			}, { stores: ['osc'], start: 'osc' })),
		})],
		hbas: s => [
			selectField('Console of the store', s.store, [['wiiu', 'Wii U'], ['switch', 'Switch']], set('store'), { name: `${at}.store` }),
			textField('App', s.slug, set('slug'), {
				name: `${at}.slug`, help: 'The short name of the app on hb-app.store. Its newest version is always used, straight from the store.',
				after: button('Choose app', () => openStorePicker(context.draft, (app, store) => {
					Object.assign(s, itemFromStore(app, store, context.draft.data).sources.any, { unpack: s.unpack });
					redraw();
				}, { stores: ['wiiu', 'switch'], start: s.store })),
			}),
		],
		github: s => [
			textField('Repository', s.repo, text => { set('repo')(text.trim().replace(/^https:\/\/github\.com\//, '').split('/').slice(0, 2).join('/')); }, { name: `${at}.repo`, placeholder: 'owner/name' }),
			checkField('Include pre-releases', s.prerelease, set('prerelease')),
			textField('File', s.asset, set('asset'), {
				name: `${at}.asset`, help: 'Use * for the part that changes with each version: Tool-v*-windows.zip',
				after: button('Choose file', event => run(event.target, () => openReleasePicker(context.app.api, s, pattern => {
					s.asset = pattern;
					redraw();
				}))),
			}),
		],
		drive: s => [driveField(s, at, testSoon)],
		url: s => [
			textField('Address', s.url, set('url'), { name: `${at}.url`, placeholder: 'https://' }),
			checkField('Send it through this site (CORS proxy)', s.proxy, set('proxy'), { help: 'Only if the host does not allow downloads from other websites. It costs traffic of this server. The test says whether it is needed.' }),
			checkField('Ask for a fresh copy', s.fresh, set('fresh'), { help: 'Only needed if visitors still get an old version after you replaced the file. It adds ?t=... to the address, which some hosts refuse.' }),
		],
	};

	const redraw = () => { draw(); touched(node); testSoon(); };
	function draw() {
		const s = source();
		result = el('div', { class: 'aio-result', role: 'status' });
		node.replaceChildren(
			selectField('Where it comes from', s.type, Object.entries(TYPES), type => {
				item.sources[system] = newSource(type, s.unpack);
				draw();
			}, { name: `${at}.type` }),
			...fields[s.type](s),
			checkField('Unpack archives', s.unpack, set('unpack'), { help: 'For ZIP, 7z, RAR and tar.gz. Off puts the archive itself in the zip.' }),
			el('div', { class: 'aio-inline' }, button('Test download', event => run(event.target, testDownload))),
			result);
	}

	/** Asks for the start of the file only. */
	async function testDownload() {
		clearTimeout(timer);
		const current = ++latest;
		const s = source();
		result.textContent = 'Testing...';
		const answer = await context.app.api('POST', '/admin/try', { console: context.draft.slug, system, source: s })
			.catch(error => ({ ok: false, message: error.message }));
		if (current !== latest) {
			return; // Something else was entered meanwhile.
		}
		node.tested = true;
		const refused = isRefused(s, answer);
		node.failed = refused ? REFUSED : answer.ok ? '' : answer.message;
		const frozen = s.type === 'url' && frozenRelease(s.url);
		const more = frozen ? [
			el('p', {}, `This link always stays at version ${frozen.version}, so visitors never get a newer one. `),
			button('Always use the newest release', () => {
				item.sources[system] = { ...newSource('github', s.unpack), repo: frozen.repo, asset: frozen.asset };
				redraw();
			}),
		] : fixedHint(s) ? [el('p', {}, `${fixedHint(s)} Look for one that stays the same, or choose "GitHub, newest release" above.`)] : [];
		if (node.failed) {
			if (refused && !frozen) {
				more.push(el('p', {}, 'It can go through this server, which costs traffic. '), button('Switch the CORS proxy on', () => { s.proxy = true; redraw(); }));
			}
			result.replaceChildren(el('p', { class: 'aio-problem' }, `✗ ${node.failed}`), ...more);
			result.scrollIntoView({ block: 'nearest' });
			return;
		}
		if (s.type === 'url' && answer.cors && s.proxy) {
			more.push(el('p', {}, 'The CORS proxy is not needed for this link. Without it, the file costs no traffic of this server. '),
				button('Switch the CORS proxy off', () => { s.proxy = false; redraw(); }));
		}
		const size = answer.size === null ? 'size not known' : formatSize(answer.size);
		if (s.type === 'github' && !s.asset.includes('*') && suggestPattern(s.asset) !== s.asset) {
			more.push(el('p', {}, 'This name has a number in it, but no *. If the number is another one in the next release, visitors cannot get it.'));
		}
		if (needsSite(s) && !(s.type === 'url' && answer.cors)) {
			more.push(el('p', {}, `Its host refuses other websites, so it goes through this server${answer.size === null ? '' : `: ${size} of traffic for every visitor`}.`));
		}
		result.replaceChildren(el('p', { class: 'aio-works' }, `✓ It works: ${[answer.filename, answer.version, size].filter(Boolean).join(', ')}`), ...more);
	}
	draw();
	return node;
}

function driveField(source, at, onChange) {
	const hint = el('p', { class: 'aio-problem', role: 'status', hidden: true }, 'Use the link of a single file, with access for everyone who has the link.');
	const node = textField('Share link', driveLink(source.fileId), text => {
		source.fileId = driveId(text.trim()) ?? '';
		hint.hidden = !text || source.fileId !== '';
		onChange();
	}, { name: `${at}.fileId`, help: 'To update the file later, upload a new version of the same file in Google Drive. The link stays the same.' });
	node.append(hint);
	return node;
}

/** Rules by hand. The explorer changes them as well. */
export function rulesForm(item, { outer = true } = {}) {
	const body = el('div', {});
	const node = el('details', { class: 'aio-rules' }, el('summary', {}, 'File rules by hand'), body);
	const change = task => { task(); draw(); touched(node); };

	function draw() {
		const { rules } = item;
		body.replaceChildren(...[
			outer && checkField('Skip the outer folder', item.skipOuter, on => { item.skipOuter = on; }, { help: 'For an archive with everything inside one folder. Only what is in that folder is used.' }),
			selectField('Files', rules.mode, [['keep-except', 'Keep everything except'], ['keep-only', 'Keep only']], mode => { rules.mode = mode; }, { name: 'rules.mode' }),
			textField('Files and folders, one per line', rules.patterns.join('\n'), text => { rules.patterns = text.split('\n').map(line => line.trim()).filter(Boolean); }, {
				area: 4, name: 'rules.patterns', help: 'A folder ends with /. Use * for the part that changes with each version: tool_*/',
			}),
			el('div', { class: 'aio-field' }, el('strong', {}, 'Goes to another folder'),
				el('p', { class: 'description' }, 'For a single file, apps/ puts it in that folder and apps/new.bin also gives it a new name. With / in front, it does not go into the "Folder in the zip": /apps/'),
				rules.moves.map((move, i) => el('div', { class: 'aio-inline' },
					small(`Move ${i + 1}: file or folder`, move, 'from', 'old/'), '→', small(`Move ${i + 1}: goes to`, move, 'to', 'apps/tool'),
					signButton('✕', `Remove move ${i + 1}`, () => change(() => rules.moves.splice(i, 1)))))),
			button('Add a move', () => change(() => rules.moves.push({ from: '', to: '' }))),
		].filter(Boolean));
	}
	draw();
	node.draw = draw;
	return node;
}

function small(label, object, key, placeholder) {
	const input = el('input', { type: 'text', 'aria-label': label, placeholder, 'data-field': 'rules.moves' });
	input.value = object[key];
	input.addEventListener('input', () => { object[key] = input.value; });
	return input;
}
