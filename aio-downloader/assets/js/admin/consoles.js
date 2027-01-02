/** The list of consoles, and the page of one console with its downloads and presets. */
import { createDeps, el, picture } from '#aio/browser';
import { collectFiles } from '#aio/bundle';
import { chapterLines, helpTexts, NEXT, nextSteps, ownHelp, ownNext, readChapters, STEPS } from '#aio/help';
import { pathKey } from '#aio/paths';
import { loadShop, SHOP_LIST } from '#aio/shop';
import { TEXTS } from '#aio/texts';
import { optionKey } from '#aio/sources';
import { checkConflicts, checkLinks, showCache } from '#aio-admin/checks';
import { openExplorer } from '#aio-admin/files';
import { editItem, fileFor, fixedHint, newItem, rulesForm, sourceText, usedFolders } from '#aio-admin/items';
import { itemFromStore, openStorePicker } from '#aio-admin/pickers';
import { openExport, openImport } from '#aio-admin/transfer-panel';
import { ask, button, checkField, fillIds, namesEditor, newId, openPanel, run, selectField, signButton, swap, switchable, tell, textField, toast, touched } from '#aio-admin/ui';

/** @param {number} time seconds */
const dateText = time => new Date(time * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const downloads = number => `${number} download${number === 1 ? '' : 's'}`;
const state = ({ live, unpublished, visible }) => (!live ? 'Not published yet' : `${unpublished ? 'Changes not published' : 'Published'}${visible ? '' : ', hidden from visitors'}`);

export async function consoleList(app) {
	const [consoles, settings] = await Promise.all([app.api('GET', '/admin/consoles'), app.config.isAdmin ? app.api('GET', '/admin/settings').catch(() => null) : null]);
	const refused = settings?.github.filter(token => token.refused) ?? [];
	return el('div', {},
		refused.length > 0 && el('div', { class: 'notice notice-warning inline' }, el('p', {}, `GitHub refuses the token …${refused.map(({ end }) => end).join(', …')}. It has probably ended. `, el('a', { href: '#settings' }, 'Settings'))),
		el('div', { class: 'aio-toolbar' },
			app.config.isAdmin && button('Add console', () => addConsole(app), { primary: true }),
			(app.config.isAdmin || consoles.length > 0) && button('Import', event => run(event.target, () => openImport(app, { onDone: slugs => (slugs.length === 1 ? app.go(`console/${slugs[0]}`) : app.refresh()) }))),
			consoles.length > 0 && button('Export', event => run(event.target, () => openExport(app)))),
		consoles.length
			? el('table', { class: 'widefat striped' }, el('tbody', {}, consoles.map(entry => el('tr', {},
				el('td', {}, el('a', { class: 'row-title', href: `#console/${entry.slug}` }, entry.name)),
				el('td', {}, downloads(entry.items)),
				el('td', {}, state(entry), entry.dead > 0 && el('span', { class: 'aio-dead' }, ` ✗ ${entry.dead} dead link${entry.dead === 1 ? '' : 's'}`),
					entry.repacked > 0 && el('span', { class: 'aio-dead' }, ` ✗ ${downloads(entry.repacked)} packed differently now`))))))
			: el('p', {}, app.config.isAdmin ? 'There are no consoles yet. "Import" has premade lists for the Wii, Wii U and vWii.' : 'No console is assigned to you yet. Ask an AIO admin.'));
}

function addConsole(app) {
	const values = { name: '', slug: '' };
	let typed = false;
	const slug = textField('Address name', '', text => { typed = true; values.slug = text; }, {
		name: 'slug', help: 'Used in links. Small letters, numbers and "-". It cannot be changed later.',
	});
	openPanel({
		title: 'Add console',
		saveLabel: 'Add',
		enter: true,
		body: el('div', {},
			textField('Name', '', text => {
				values.name = text;
				if (!typed) {
					values.slug = text ? newId(text, []) : '';
					slug.querySelector('input').value = values.slug;
				}
			}, { name: 'name', placeholder: 'My console' }),
			slug),
		onSave: async () => app.go(`console/${(await app.api('POST', '/admin/consoles', values)).slug}`),
	});
}

/** One console. `data` is always the last saved draft. */
class Draft {
	#queue = Promise.resolve();

	constructor(api, slug) {
		this.api = api;
		this.slug = slug;
		this.path = `/admin/console/${slug}`;
	}

	load() {
		return this.#next(async () => Object.assign(this, await this.api('GET', this.path)));
	}

	/** Saves a change. */
	change(edit) {
		return this.#next(async () => {
			const data = structuredClone(this.data);
			edit(data);
			Object.assign(this, await this.api('POST', this.path, { rev: this.rev, data }));
		});
	}

	/** Two quick changes wait for each other, so they never collide. */
	#next(todo) {
		const task = this.#queue.then(todo);
		this.#queue = task.catch(() => {});
		return task;
	}
}

/** What new or separated cards mean for the presets, because a preset has all downloads of a card. */
export function cardNotes(before, after) {
	const old = new Map(before.items.map(item => [item.id, item]));
	const moved = after.items.filter(({ id, card }) => (old.get(id)?.card || '') !== (card || ''));
	const names = ids => ids.map(id => after.items.find(item => item.id === id).name).join(', ');
	return !moved.length ? [] : after.presets.flatMap(({ id, name, items }) => {
		const had = before.presets.find(preset => preset.id === id)?.items ?? items;
		const added = items.filter(one => !had.includes(one));
		const left = moved.filter(({ id, card }) => !card && had.includes(id) && after.items.some(item => item.id === old.get(id)?.card)).map(({ id }) => id);
		return [
			added.length > 0 && `The preset "${name}" now also has ${names(added)}, because of their card`,
			left.length > 0 && `The preset "${name}" still has ${names(left)}`,
		].filter(Boolean);
	});
}

/** @param {string} open "tutorial" to start with it */
export async function consoleView(app, slug, open) {
	const draft = new Draft(app.api, slug);
	const content = el('div', {});
	const context = { app, draft, reload, refresh, save, publish: () => publish(context) };
	let last = null; // What was used last. A button loses the focus while it waits for the server.
	const use = node => { last = node?.getAttribute('aria-label') ?? null; };
	content.addEventListener('focusin', event => use(event.target));
	content.addEventListener('pointerdown', event => use(event.target.closest('button, input'))); // Dragging uses no button.

	async function reload() {
		const [list] = await Promise.all([app.api('GET', '/admin/consoles'), draft.load()]);
		context.status = list.find(entry => entry.slug === slug);
		draw();
	}

	/** Shows which links are dead now. Not important enough to disturb anyone if it fails. */
	async function refresh() {
		try {
			await reload();
		} catch (error) {
			console.warn('The marks may be old:', error);
		}
	}

	/** Saves and shows the result. Throws if it was refused. */
	async function save(edit) {
		toast('');
		const before = draft.data;
		await draft.change(edit);
		context.status = { ...context.status, unpublished: draft.unpublished };
		draw();
		toast([draft.unpublished ? 'Saved as draft' : 'Saved. Visitors already see it like this', ...cardNotes(before, draft.data)].join('. '));
	}

	function draw() {
		const isHere = document.activeElement === document.body || content.contains(document.activeElement);
		const panel = document.querySelector('dialog[open]');
		const used = last;
		content.replaceChildren(header(context), items(context), presets(context));
		const focus = () => {
			const same = used && content.querySelector(`[aria-label="${CSS.escape(used)}"]`);
			(same?.disabled ? same.parentElement.querySelector('button:not(:disabled)') : same)?.focus();
		};
		if (panel) { // The button that opened it was just replaced, so the browser cannot go back to it.
			panel.addEventListener('close', focus, { once: true });
		} else if (isHere) {
			focus();
		}
	}

	await reload();
	if (open === 'tutorial') {
		history.replaceState(null, '', `#console/${slug}`); // Otherwise it would open again after every change.
		editHelp(context);
	}
	return content;
}

function header(context) {
	const { app, draft, status } = context;
	return el('div', {},
		el('p', {}, el('a', { href: '#consoles' }, '← All consoles')),
		el('div', { class: 'aio-toolbar' },
			el('h2', {}, draft.data.name), el('span', { class: 'aio-state' }, state(status)),
			button('Edit console', () => editConsole(context)),
			button('Edit tutorial', () => editHelp(context)),
			button('Edit "What now?"', () => editNext(context)),
			button('Open test page', () => {
				if (needsPage(app)) {
					open(`${withQuery(app.config.pageUrl, { aio_test: draft.slug })}`, '_blank', 'noopener');
				}
			}),
			button('History', event => run(event.target, () => showHistory(context))),
			button('Import', event => run(event.target, () => openImport(app, { slug: draft.slug, onDone: slugs => (slugs.includes(draft.slug) || slugs.length > 1 ? context.reload() : app.go(`console/${slugs[0]}`)) }))),
			button('Export', event => run(event.target, () => openExport(app, draft.slug)))),
		status.unpublished && el('div', { class: 'aio-unpublished' },
			el('span', {}, status.live ? 'Saved as draft. Visitors do not see the changes yet.' : 'Saved as draft. Visitors do not see this console yet.'),
			button('Publish', event => run(event.target, () => publish(context)), { primary: true }),
			status.live && button('Discard changes', event => run(event.target, () => discard(context)))),
		el('div', { class: 'aio-toolbar' },
			button('Check all links', event => run(event.target, () => checkLinks(context))),
			button('Check file conflicts', event => run(event.target, () => checkConflicts(context))),
			button('Update cache', event => run(event.target, () => showCache(context))),
			el('span', { class: 'description' }, `All links are checked by themselves once a day. ${draft.checked ? `Last time: ${dateText(draft.checked)}.` : 'That has not happened yet.'}`)));
}

/** Shows what visitors will see from now on, and asks. */
async function publish({ draft, status, reload }) {
	const { added, on, off, changed, removed, settings, visible } = await draft.api('GET', `${draft.path}/changes`);
	if (status.live && !settings && visible === null && ![added, on, off, changed, removed].some(names => names.length)) {
		await draft.api('POST', `${draft.path}/discard`, { rev: draft.rev });
		await reload();
		await tell('Nothing to publish', 'Visitors already see everything as it is here.');
		return;
	}
	const line = (title, names) => names.length > 0 && el('li', {}, el('strong', {}, `${title}: `), names.join(', '));
	const body = el('div', {},
		el('p', {}, draft.data.visible ? visible ? 'Visitors will see this console again, right away.' : 'Visitors will see this right away.'
			: visible === false ? `${draft.data.name} disappears for visitors right away, because "Visible for visitors" is off.` : `Visitors will not see it, because "Visible for visitors" is off under "Edit console".`),
		draft.data.visible && !draft.data.items.some(({ enabled }) => enabled) && notice('This console has no downloads that visitors can see.', 'warning'),
		el('ul', { class: 'ul-disc' }, line('Added', added), line('Shown again', on), line('Hidden', off), line('Changed', changed), line('Removed', removed),
			settings && el('li', {}, el('strong', {}, 'Also changed: '), 'order, sections, presets, texts or settings of the console')));
	if (await ask(`Publish ${draft.data.name}?`, body, 'Publish now', { no: 'Keep as draft' })) {
		await draft.api('POST', `${draft.path}/publish`, { rev: draft.rev });
		await reload();
		toast('Published');
	}
}

async function discard({ draft, reload }) {
	if (await ask('Discard all changes?', 'The draft becomes the same as what visitors see now. This cannot be undone.', 'Discard', { danger: true })) {
		await draft.api('POST', `${draft.path}/discard`, { rev: draft.rev });
		await reload();
		toast('Changes discarded');
	}
}

async function showHistory({ draft, reload }) {
	const versions = await draft.api('GET', `${draft.path}/history`);
	const panel = openPanel({
		title: 'History',
		body: versions.length ? el('div', {},
			el('p', {}, 'The last 30 published versions, newest first.'),
			el('table', { class: 'widefat striped' }, el('tbody', {}, versions.map(({ id, time, user, items }) => el('tr', {},
				el('td', {}, new Date(time).toLocaleString()), el('td', {}, user), el('td', {}, downloads(items)),
				el('td', {}, button('Restore', event => run(event.target, async () => {
					if (await ask('Make this version live again?', 'Visitors will see it right away. Changes that are not published yet stay in the draft.', 'Restore')) {
						await draft.api('POST', `${draft.path}/restore`, { id });
						panel.close();
						await reload();
						toast('Restored');
					}
				})))))))) : el('p', {}, 'Nothing was published yet.'),
	});
}

function needsPage(app) {
	if (!app.config.pageUrl) {
		tell('No download page yet', app.config.isAdmin
			? 'Choose the page visitors use in the settings first.'
			: 'An AIO admin has to choose the page visitors use in the settings first.');
	}
	return Boolean(app.config.pageUrl);
}

function withQuery(address, values) {
	const url = new URL(address);
	for (const [key, value] of Object.entries(values)) {
		url.searchParams.set(key, value);
	}
	return url.href;
}

const PROXY = 'Send it through this site (CORS proxy)';

/** Can visitors get the list and the apps straight from this store? @returns {Promise<string>} why not, or "" */
async function tryStore(address) {
	const tick = `Tick "${PROXY}".`;
	let apps;
	try {
		apps = await loadShop(address);
	} catch (error) {
		return `The app list could not be loaded. ${error instanceof TypeError ? `Its server cannot be reached, or it refuses other websites (CORS). ${tick}` : error.message}`;
	}
	const files = new Map(apps.map(({ assets }) => [new URL(assets.archive.url).host, assets.archive.url])); // One of each server.
	const tried = await Promise.all([...files.values()].slice(0, 4).map(async file => {
		const stopper = new AbortController();
		const timer = setTimeout(() => stopper.abort(), 10_000);
		try {
			await fetch(file, { cache: 'no-store', signal: stopper.signal });
			return true;
		} catch (error) {
			return !(error instanceof TypeError); // Too slow says nothing about it.
		} finally {
			clearTimeout(timer);
			stopper.abort(); // The answer is enough, the file is not needed.
		}
	}));
	return tried.every(Boolean) ? '' : `The app list works, but ${tried.some(Boolean) ? 'some of its files' : 'its files'} refuse other websites (CORS). ${tick}`;
}

function editConsole({ app, draft, save, publish }) {
	const { items: _, presets: __, help: ___, ...values } = structuredClone(draft.data);
	const help = helpTexts(draft.slug, draft.data);
	const used = test => draft.data.items.filter(test).length;
	const shopProxy = checkField(PROXY, values.shopProxy, on => { values.shopProxy = on; }, {
		name: 'shopProxy', help: 'Tick this if the store refuses downloads for other websites. The panel tells you when you save. Its list and the chosen apps then use the traffic of your server, but each file is fetched only once for all visitors. The Open Shop Channel does not need it.',
	});
	const showProxy = () => { shopProxy.querySelector('input').disabled = !values.shopUrl; };
	showProxy();
	const panel = openPanel({
		title: `Edit ${draft.data.name}`,
		body: el('div', {},
			textField('Name', values.name, text => { values.name = text; }, { name: 'name' }),
			textField('Description', values.description, text => { values.description = text; }, { name: 'description', help: 'One short line for visitors, where they choose their console and on its page. For example which console it is not for. Empty shows nothing.' }),
			textField('Icon', values.icon, text => { values.icon = text; }, { name: 'icon', placeholder: 'https://', help: 'Address of a picture. Can stay empty.' }),
			textField('Name of the zip', values.zipName, text => { values.zipName = text; }, { name: 'zipName', help: `The date is added by itself: ${draft.data.zipName}-2026-12-31.zip` }),
			checkField('Visible for visitors', values.visible, on => { values.visible = on; }),
			switchable('Write straight to the SD card', values.sdCard, on => { values.sdCard = on; }, { help: 'Adds a second button next to "Download ZIP". Only Chrome, Edge and similar browsers on a PC show it. It asks before it replaces files.' },
				textField('Question when the card is not empty', help.backup, text => { help.backup = text; }, {
					name: 'help.backup', area: 5, help: 'Visitors see it after they chose their SD card, with the buttons "Continue" and "Stop". Empty the field to get the built-in text back.',
				})),
			switchable('Homebrew store API', values.shopBrowser, on => { values.shopBrowser = on; },
				{ help: 'Adds a button for visitors that shows every app of a homebrew store, to add them to the zip. The apps come straight from the store and cost no traffic here, unless you send them through this site.' },
				textField('Text on the button', values.shopTitle ?? '', text => { values.shopTitle = text; }, { name: 'shopTitle', placeholder: TEXTS.browse }),
				textField('Address of the API', values.shopUrl ?? '', text => { values.shopUrl = text.trim(); showProxy(); }, {
					name: 'shopUrl', placeholder: SHOP_LIST,
					help: 'Empty is the Open Shop Channel (Wii, vWii). Then the button is only there if your list has at least one app from it. Another store needs the same format. It is tried when you save. Downloads in your own list stay as they are.',
				}),
				shopProxy),
			el('h3', {}, 'Sections'),
			el('p', { class: 'description' }, 'Each section can have a dropdown for visitors. It is under "Edit section", next to the name of the section in the list.'),
			namesEditor(values.sections, {
				one: 'section', name: 'sections',
				mayRemove: ({ id, name }) => (used(item => item.section === id) ? `${name} is not empty. Move or delete its downloads first.` : ''),
			}),
			el('h3', {}, 'Models'),
			el('p', { class: 'description' }, 'With two or more, visitors choose theirs and downloads can be limited to some of them.'),
			namesEditor(values.models, {
				one: 'model', name: 'models',
				mayRemove: ({ id, name }) => (used(item => item.models.includes(id)) ? `Some downloads are only for ${name}. Change those first.` : ''),
			})),
		onSave: async () => {
			if (values.shopUrl && values.shopBrowser && (values.shopUrl !== draft.data.shopUrl || values.shopProxy !== Boolean(draft.data.shopProxy))) {
				if (!/^https:\/\/[^\s/]/i.test(values.shopUrl)) {
					throw Object.assign(new Error('Use a full address that starts with https://'), { field: 'shopUrl' });
				}
				const failed = values.shopProxy
					? await app.api('POST', '/admin/shop', { url: values.shopUrl }).then(() => '', error => `The app list could not be loaded. ${error.message}`)
					: await tryStore(values.shopUrl);
				if (failed && !await ask('Save it anyway?', failed, 'Save anyway', { no: 'Keep editing' })) {
					throw Object.assign(new Error(`Not saved. ${failed}`), { field: 'shopUrl' });
				}
			}
			fillIds(values.sections);
			fillIds(values.models);
			return save(data => Object.assign(data, values, { help: { ...data.help, backup: ownHelp(draft.slug, draft.data, help).backup } }));
		},
		publish,
		extra: app.config.isAdmin ? [button('Delete console', event => run(event.target, async () => {
			let typed = '';
			const { name } = draft.data;
			if (!await ask(`Delete ${name}?`, el('div', {},
				el('p', {}, 'This deletes the console, all its downloads and its history. It disappears for visitors right away and cannot be brought back.'),
				textField('Type the name to delete it', '', text => { typed = text; }, { placeholder: name })), 'Delete', { danger: true })) {
				return;
			}
			if (typed.trim() !== name) {
				throw new Error('The name was not the same, so nothing was deleted.');
			}
			await draft.api('DELETE', draft.path);
			panel.close();
			app.go('consoles');
		}), { danger: true })] : [],
	});
}

/** The "I'm lost" tutorial of a console: each step with its title and text, in the order visitors see them. */
function editHelp({ draft, save, publish }) {
	const { data, slug } = draft;
	const values = structuredClone(helpTexts(slug, data));
	let chapters = chapterLines(values.chapters);
	const field = (key, label, options) => textField(label, values[key], text => { values[key] = text; }, { name: `help.${key}`, ...options });
	const shown = (key, label) => checkField(label, !values.hidden.includes(key), on => {
		values.hidden = on ? values.hidden.filter(name => name !== key) : [...values.hidden, key];
	});
	const steps = Object.keys(STEPS).filter(key => (key !== 'model' || data.models.length > 1) && (key !== 'card' || data.sdCard));
	openPanel({
		title: `Tutorial of ${data.name}`,
		body: el('div', {},
			el('p', {}, 'Visitors see these steps when they click "I\'m lost". Empty a field to get the built-in text back.'),
			steps.map((key, i) => el('fieldset', { class: 'aio-step' },
				el('legend', {}, `${i + 1}. ${STEPS[key]}`),
				shown(key, 'Show this step'),
				textField('Title', values.titles[key], text => { values.titles[key] = text; }, { name: `help.titles.${key}` }),
				field(key, 'Text', { area: 4, help: key === 'extract' ? 'Also shown under "What now?" when a zip is ready. {zip} and {folder} become the name of the zip and its first folder.' : undefined }),
				key === 'end' && [
					field('guideUrl', 'Link to the guide', { placeholder: 'https://', help: 'Also shown under "What now?" when a zip is ready.' }),
					field('guideName', 'Name of the link'),
					textField('Timestamps', chapters, text => { chapters = text; }, {
						name: 'help.chapters', area: 10, placeholder: '0:00 Overview',
						help: 'For a video on YouTube. One in each line, for example "2:05 What you need". You can copy them from below the video.',
					}),
				]))),
		onSave: () => {
			values.chapters = readChapters(chapters);
			return save(current => { current.help = { ...current.help, ...ownHelp(slug, data, values) }; });
		},
		publish,
	});
}

/** "What now?", the steps visitors see when their zip is ready. */
function editNext({ draft, save, publish }) {
	const { data, slug } = draft;
	const values = nextSteps(slug, data);
	const list = el('div', {});
	const change = (task, focus) => {
		task();
		fillList();
		touched(list);
		list.querySelectorAll('fieldset')[focus]?.querySelector('input[type=text]').focus();
	};
	function fillList() {
		const { steps } = values;
		list.replaceChildren(...steps.map((step, i) => {
			const name = step.title || `Step ${i + 1}`;
			const isOwn = step.kind === 'own';
			return el('fieldset', { class: 'aio-step' }, el('legend', {}, `${i + 1}. ${isOwn ? 'Your own step' : NEXT[step.kind].title}`),
				el('div', { class: 'aio-inline aio-step-tools' },
					signButton('↑', `Move ${name} up`, () => change(() => swap(steps, i, i - 1), i - 1), i === 0),
					signButton('↓', `Move ${name} down`, () => change(() => swap(steps, i, i + 1), i + 1), i === steps.length - 1),
					isOwn && signButton('✕', `Remove ${name}`, () => change(() => steps.splice(i, 1), Math.max(0, i - 1)))),
				checkField('Show this step', step.show, on => { step.show = on; }, { help: isOwn ? '' : NEXT[step.kind].shown }),
				isOwn && selectField('When', step.when, [['any', 'Always'], ['zip', 'After "Download ZIP"'], ['card', 'After "Write to SD card"']], value => { step.when = value; }),
				textField('Title', step.title, text => { step.title = text; }, { name: `help.next.steps.${i}.title` }),
				textField('Text', step.text, text => { step.text = text; }, { name: `help.next.steps.${i}.text`, area: step.text.length > 200 ? 6 : 3 }));
		}), button('Add a step', () => change(() => steps.push({ kind: 'own', when: 'any', show: true, title: '', text: '' }), steps.length)));
	}
	fillList();
	openPanel({
		title: `"What now?" of ${data.name}`,
		body: el('div', {},
			el('p', {}, 'Visitors see these steps when their zip is ready, and each step only when it fits. Empty a field to get the built-in text back. Addresses that start with https:// can be clicked.'),
			el('p', { class: 'description' }, 'In the texts, {zip} becomes the name of the zip, {folder} its first folder for the console, and {folders} the folders with programs for the PC.'),
			textField('Title', values.title, text => { values.title = text; }, { name: 'help.next.title' }),
			list),
		onSave: () => save(current => { current.help = { ...current.help, next: ownNext(slug, current, values) }; }),
		publish,
	});
}

function addSection({ draft, save }) {
	let name = '';
	openPanel({
		title: 'Add section',
		saveLabel: 'Add',
		enter: true,
		body: textField('Name', '', text => { name = text; }, { name: 'name', placeholder: 'Essentials', help: 'A heading on the page, with downloads below it. Drag it by the dots to sort it.' }),
		onSave: async () => {
			if (!name.trim()) {
				throw Object.assign(new Error('Please enter a name.'), { field: 'name' });
			}
			await save(data => { data.sections.push({ id: newId(name, data.sections.map(({ id }) => id)), name }); });
		},
	});
}

/** Its name, and the dropdown that visitors see right above it. */
function editSection({ draft, save, publish }, section) {
	const values = structuredClone(section);
	const dropdown = { enabled: false, name: '', options: [], ...values.dropdown };
	const inside = draft.data.items.filter(item => item.section === section.id);
	const withFiles = inside.filter(({ sources }) => dropdown.options.some(({ id }) => sources[optionKey(id)]));
	openPanel({
		title: `Edit section ${section.name}`,
		body: el('div', {},
			textField('Name', values.name, text => { values.name = text; }, { name: 'name' }),
			switchable('Dropdown', dropdown.enabled, on => { dropdown.enabled = on; },
				{ name: 'dropdown', help: 'Visitors choose something above this section, for example their region, and each download gives them the file for it.' },
				textField('Text in front of it', dropdown.name, text => { dropdown.name = text; }, { name: 'dropdown.name' }),
				el('h3', {}, 'Choices'),
				el('p', { class: 'description' }, 'The first one is chosen until a visitor changes it.'),
				namesEditor(dropdown.options, {
					one: 'choice', name: 'dropdown.options',
					mayRemove: ({ id, name }) => {
						const users = inside.filter(({ sources }) => sources[optionKey(id)]).map(item => item.name);
						return id && users.length ? `These downloads have a file for ${name}: ${users.join(', ')}. Change those first.` : '';
					},
				}),
				el('p', { class: 'description' }, 'Then edit a download of this section, and choose "Different files per choice" under "Which file". The dropdown appears as soon as one download has that. A download without a file for the choice is hidden.'))),
		onSave: async () => {
			if (!dropdown.enabled) {
				dropdown.options = dropdown.options.filter(({ name }) => name.trim());
				if (section.dropdown?.enabled && withFiles.length && !await ask('Switch the dropdown off?', `These downloads have different files per choice, so visitors do not see them while it is off: ${withFiles.map(({ name }) => name).join(', ')}`, 'Switch off', { no: 'Keep editing' })) {
					throw new Error('Not saved.');
				}
			}
			fillIds(dropdown.options);
			return save(data => {
				const place = data.sections.findIndex(({ id }) => id === section.id);
				if (place < 0) {
					throw new Error('This section was deleted in the meantime.');
				}
				data.sections[place] = { ...values, dropdown };
			}).catch(error => {
				error.field = error.field?.replace(/^sections\.\d+\./, '');
				throw error;
			});
		},
		publish,
	});
}

// Downloads --------------------------------------------------------------------

/** What went wrong the last time someone tried a link of this download. */
const deadLinks = (data, item, marks = []) => marks.map(({ system, message, time }) => el('span', { class: 'aio-dead' },
	`✗ Dead link${fileFor(data, item, system) && ` for ${fileFor(data, item, system)}`}: ${message} (${dateText(time)})`));

/** What else could keep visitors from getting the newest version at the right place. */
const doubts = (item, repacked) => [
	repacked && `✗ Its newest version is packed differently (${dateText(repacked)}). Open "Edit", then "Choose files and folders".`,
	...Object.values(item.sources).map(fixedHint).filter(Boolean).map(text => `⚠ ${text}`),
].filter(Boolean).map(text => el('span', { class: 'aio-dead' }, text));

/** Shows where something will land: above or below this node, null for neither. */
function markDrop(node, below) {
	node.classList.toggle('aio-drop-above', below === false);
	node.classList.toggle('aio-drop-below', below === true);
}

function items(context) {
	const { draft, save } = context;
	const { sections, items } = draft.data;
	let dragged = null; // The id of a download.
	let draggedSection = null; // Or the place of a section.

	/** @param {(on: boolean) => void} set @param {() => Element} image what hangs on the mouse */
	const handle = (name, set, image) => el('span', {
		class: 'aio-handle', draggable: 'true', title: 'Drag to move',
		ondragstart: event => {
			set(true);
			event.dataTransfer.effectAllowed = 'move';
			event.dataTransfer.setData('text/plain', name);
			event.dataTransfer.setDragImage(image(), 10, 10);
		},
		ondragend: () => set(false),
	}, '⠿');

	const moveSection = ({ id }, target) => save(data => {
		const from = data.sections.findIndex(section => section.id === id);
		const to = data.sections.findIndex(section => section.id === target.id);
		if (from < 0 || to < 0) {
			throw new Error('This section was deleted in the meantime.');
		}
		data.sections.splice(to, 0, ...data.sections.splice(from, 1));
	});

	/** Puts the dragged download next to `target`, or at the end of an empty section. The others on its card come along. */
	const drop = (section, target, below) => {
		const id = dragged;
		dragged = null;
		if (id === null || id === target) {
			return;
		}
		run(el('i'), () => save(data => {
			const [item] = data.items.splice(data.items.findIndex(entry => entry.id === id), 1);
			item.section = section;
			data.items.filter(({ card }) => card === id).forEach(part => { part.section = section; });
			if (item.card && item.card !== target && data.items.find(entry => entry.id === target)?.card !== item.card) {
				item.card = ''; // Dragged away from its card.
			}
			const place = data.items.findIndex(entry => entry.id === target);
			data.items.splice(place < 0 ? data.items.length : place + (below ? 1 : 0), 0, item);
		}));
	};

	const row = (item, group) => {
		const place = group.indexOf(item);
		// A card moves as a whole, and its other downloads only within it.
		const alike = group.filter(({ card }) => (card || '') === (item.card || ''));
		const step = alike.indexOf(item);
		const move = by => event => run(event.target, () => save(({ items }) => {
			swap(items, items.findIndex(({ id }) => id === item.id), items.findIndex(({ id }) => id === alike[step + by].id));
		}));
		const node = el('div', { class: `aio-row${item.enabled ? '' : ' aio-off'}${item.card ? ' aio-row-part' : ''}`, 'data-id': item.id },
			handle(item.name, on => { dragged = on ? item.id : null; }, () => node),
			signButton('↑', `Move ${item.name} up`, move(-1), step === 0),
			signButton('↓', `Move ${item.name} down`, move(1), step === alike.length - 1),
			picture(item.icon, 'aio-row-icon'),
			el('span', { class: 'aio-row-name' }, item.name, deadLinks(draft.data, item, draft.dead[item.id]), doubts(item, draft.repacked[item.id])),
			el('span', { class: 'aio-row-source' }, sourceText(draft.data, item)),
			el('label', { class: 'aio-check' }, el('input', {
				type: 'checkbox', checked: item.enabled, 'aria-label': `${item.name} is visible for visitors`,
				onchange: event => run(event.target, () => save(data => {
					data.items.find(({ id }) => id === item.id).enabled = event.target.checked;
				})).finally(() => { event.target.checked = draft.data.items.find(({ id }) => id === item.id)?.enabled; }),
			}), ' Visible'),
			button('Edit', () => editItem(context, item), { 'aria-label': `Edit ${item.name}` }));

		/** Where it lands: moving down below the row under the mouse, moving up above it. Next to a whole card, if that is not its own. Null if nothing would change. */
		const landing = event => {
			const moving = items.find(({ id }) => id === dragged);
			const cardId = item.card || item.id;
			const isOwn = moving && (moving.card || moving.id) === cardId;
			if (!moving || moving === item || (isOwn && !moving.card)) {
				return null;
			}
			if (isOwn && !item.card) {
				return { id: item.id, row: node, below: true }; // The first one stays the first.
			}
			const card = isOwn ? [item] : group.filter(({ id, card }) => id === cardId || card === cardId);
			const rows = card.map(({ id }) => node.parentElement.querySelector(`[data-id="${CSS.escape(id)}"]`));
			const from = group.indexOf(moving);
			const below = from < 0 ? event.clientY > (rows[0].getBoundingClientRect().top + rows.at(-1).getBoundingClientRect().bottom) / 2 : from < place;
			return { id: card.at(below ? -1 : 0).id, row: rows.at(below ? -1 : 0), below };
		};
		let marked = null;
		const mark = to => {
			if (marked && marked !== to?.row) {
				markDrop(marked, null);
			}
			marked = to?.row ?? null;
			if (marked) {
				markDrop(marked, to.below);
			}
		};
		node.addEventListener('dragover', event => {
			event.preventDefault();
			mark(draggedSection === null ? landing(event) : null);
		});
		node.addEventListener('dragleave', () => mark(null));
		node.addEventListener('drop', event => {
			if (draggedSection !== null) {
				return; // The section around this row takes it.
			}
			event.preventDefault();
			event.stopPropagation();
			mark(null);
			const to = landing(event);
			if (to) {
				drop(item.section, to.id, to.below);
			}
		});
		return node;
	};

	/** A section with its downloads. It lands below the section under the mouse on the way down, and above it on the way up. */
	const sectionGroup = (section, place) => {
		const group = items.filter(item => item.section === section.id);
		const move = by => event => run(event.target, () => moveSection(section, sections[place + by]));
		const head = el('div', { class: 'aio-group-head' },
			sections.length > 1 && [
				handle(section.name, on => { draggedSection = on ? place : null; }, () => head),
				signButton('↑', `Move section ${section.name} up`, move(-1), place === 0),
				signButton('↓', `Move section ${section.name} down`, move(1), place === sections.length - 1),
			],
			el('h3', {}, section.name),
			button('Edit section', () => editSection(context, section), { 'aria-label': `Edit section ${section.name}` }),
			section.dropdown?.enabled && el('span', { class: 'description' }, `Dropdown "${section.dropdown.name}": ${section.dropdown.options.map(({ name }) => name).join(', ')}`));
		const node = el('div', {
			class: 'aio-group',
			ondragover: event => {
				event.preventDefault();
				markDrop(node, draggedSection === null || draggedSection === place ? null : draggedSection < place);
			},
			ondragleave: () => markDrop(node, null),
			ondrop: event => {
				event.preventDefault();
				markDrop(node, null);
				const from = draggedSection;
				draggedSection = null;
				if (from === null) {
					drop(section.id, group.at(-1)?.id, true);
				} else if (from !== place) {
					run(el('i'), () => moveSection(sections[from], section));
				}
			},
		}, head, group.length ? group.map(item => row(item, group)) : el('p', { class: 'description' }, 'Empty'));
		return node;
	};

	return el('section', {},
		el('div', { class: 'aio-toolbar' },
			el('h2', {}, 'Downloads'),
			button('Add download', () => editItem(context, newItem(draft.data), true), { primary: true }),
			button('Add section', () => addSection(context)),
			button('Add from homebrew store', () => openStorePicker(draft, (app, store) => editItem(context, itemFromStore(app, store, draft.data), true)))),
		sections.length ? '' : el('p', {}, 'Add a section first, for example "Essentials". Downloads are shown in sections.'),
		sections.map(sectionGroup));
}

// Presets ----------------------------------------------------------------------

const NEW_PRESET = { id: '', name: '', description: '', zipName: '', folder: '', rules: { mode: 'keep-except', patterns: [], moves: [] }, items: [] };

function presets(context) {
	const { app, draft, save } = context;
	const list = draft.data.presets;
	const move = (i, by) => event => run(event.target, () => save(data => swap(data.presets, i, i + by)));
	/** Counted like visitors see it: one card is one download. */
	const cardsOf = ({ items }) => new Set(draft.data.items.filter(({ id }) => items.includes(id)).map(({ id, card }) => card || id)).size;

	return el('section', {},
		el('div', { class: 'aio-toolbar' }, el('h2', {}, 'Presets'), button('Add preset', () => editPreset(context, NEW_PRESET))),
		el('p', { class: 'description' }, 'A preset ticks several downloads at once, and can have its own zip name and folders. Visitors can still change every tick.'),
		el('div', { class: 'aio-group' }, list.map((preset, i) => el('div', { class: 'aio-preset-row' },
			signButton('↑', `Move ${preset.name} up`, move(i, -1), i === 0),
			signButton('↓', `Move ${preset.name} down`, move(i, 1), i === list.length - 1),
			el('span', { class: 'aio-row-name' }, preset.name),
			el('span', { class: 'aio-row-source' }, downloads(cardsOf(preset))),
			button('Copy link', async event => {
				const { target } = event;
				if (needsPage(app)) {
					await copy(withQuery(app.config.pageUrl, { aio: draft.slug, preset: preset.id }));
					target.textContent = 'Copied';
					if (context.status.unpublished) {
						toast('Copied. For visitors, the link opens the preset as it is once you have published it.');
					}
					setTimeout(() => { target.textContent = 'Copy link'; }, 2000);
				}
			}),
			button('Edit', () => editPreset(context, preset), { 'aria-label': `Edit ${preset.name}` })))));
}

async function copy(text) {
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		await tell('Copy this link', text);
	}
}

function editPreset(context, preset) {
	const { app, draft, save, publish } = context;
	const values = structuredClone({ ...NEW_PRESET, ...preset }); // Lists from version 0.0.1 do not have every field.
	const ticked = new Set(values.items);
	const { sections, items } = draft.data;
	const rules = rulesForm(values, { outer: false });
	const status = el('p', { role: 'status' });
	const result = el('p', { class: 'aio-works', role: 'status' });

	/** Shows every file the preset puts in the zip, to tick what stays. */
	async function chooseFiles() {
		const chosen = items.filter(({ id }) => ticked.has(id));
		if (!chosen.length) {
			throw new Error('Tick at least one download first.');
		}
		const deps = createDeps({ ...app.config, api: app.api, draft: true });
		const paths = new Map();
		const failed = [];
		for (const [i, item] of chosen.entries()) {
			status.textContent = `${i + 1} of ${chosen.length}: ${item.name}`;
			const choice = item.sources.any || item.sources.windows ? 'windows' : Object.keys(item.sources)[0];
			const files = await collectFiles({ slug: draft.slug, item, choice, deps, onLog: ({ text }) => console.info(text) })
				.catch(error => { failed.push(`${item.name}: ${error.message}`); return []; });
			files.forEach(({ to }) => paths.set(pathKey(to), to));
		}
		const list = [...paths.values()].sort((a, b) => a.localeCompare(b));
		if (!list.length) {
			throw new Error(failed.join(' '));
		}
		openExplorer(values, list, {
			problem: failed.length ? `Not everything is here. What you chose for the missing files stays. ${failed.join(' ')}` : '', shared: failed.length > 0 || chosen.some(({ sources }) => Object.keys(sources).length > 1),
			about: `${chosen.length} download${chosen.length === 1 ? '' : 's'}`, suggest: usedFolders(draft), fixed: true,
			onUse: text => { rules.draw(); touched(rules); result.textContent = text; },
		});
	}

	const panel = openPanel({
		title: preset.id ? `Edit ${preset.name}` : 'Add preset',
		body: el('div', {},
			textField('Name', values.name, text => { values.name = text; }, { name: 'name', placeholder: 'Standard setup' }),
			textField('Description', values.description, text => { values.description = text; }, { name: 'description', help: 'Shown below the name. Can stay empty.' }),
			el('h3', {}, 'Downloads'),
			sections.map(section => {
				const group = items.filter(item => item.section === section.id);
				return group.length ? el('fieldset', { class: 'aio-ticks' }, el('legend', {}, section.name),
					group.filter(({ card }) => !card).map(first => {
						const card = group.filter(({ id, card }) => id === first.id || card === first.id);
						return checkField(card.map(({ name }) => name).join(' + '), ticked.has(first.id), on => card.forEach(({ id }) => ticked[on ? 'add' : 'delete'](id)));
					})) : null;
			}),
			el('h3', {}, 'Final zip'),
			textField('Name of the zip', values.zipName, text => { values.zipName = text; }, { name: 'zipName', placeholder: draft.data.zipName, help: 'Empty uses the name from the console. The date is added by itself.' }),
			textField('Put everything in this folder', values.folder, text => { values.folder = text; }, { name: 'folder', placeholder: 'Main folder of the SD card', help: 'Normally empty, so the zip can be extracted straight onto the SD card.' }),
			el('p', { class: 'description' }, 'You can also leave out files of these downloads and put them somewhere else, only for this preset. What visitors tick in addition always stays.'),
			el('p', {}, button('Choose files and folders', event => run(event.target, chooseFiles).finally(() => { status.textContent = ''; }), { class: 'button aio-explore' })),
			status, result, rules),
		onSave: () => save(data => {
			values.items = data.items.map(({ id }) => id).filter(id => ticked.has(id));
			const place = data.presets.findIndex(({ id }) => id === preset.id);
			if (place < 0) {
				values.id = newId(values.name, data.presets.map(({ id }) => id));
				data.presets.push(values);
			} else {
				data.presets[place] = values;
			}
		}),
		publish,
		extra: preset.id ? [button('Duplicate', () => {
			panel.close();
			editPreset(context, { ...values, id: '', name: `${values.name} (copy)`, items: [...ticked] });
		}), button('Delete', async () => {
			if (await ask(`Delete ${preset.name}?`, 'The downloads themselves stay.', 'Delete', { danger: true })) {
				await save(data => { data.presets = data.presets.filter(({ id }) => id !== preset.id); });
				panel.close();
			}
		}, { danger: true })] : [],
	});
}
