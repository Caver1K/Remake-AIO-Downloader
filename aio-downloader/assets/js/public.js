/** The download page. Also used as the test page, which shows the draft. */
import { createApi, createDeps, el, guessSystem, patiently, picture, save, withLinks } from '#aio/browser';
import { buildBundle, collectBundle, packRest } from '#aio/bundle';
import { formatSize } from '#aio/download';
import { chapterLink, contentsOf, fill, FOLDERS, helpTexts, inLines, nextSteps } from '#aio/help';
import { canWrite, findExisting, isEmpty, looksLikeFolder, writeFiles } from '#aio/sdcard';
import { openSession } from '#aio/session';
import { appsFor, extraItem, loadShop, shopSlug, shopSource } from '#aio/shop';
import { openShop } from '#aio/shop-browser';
import { createHosts, createSizes } from '#aio/sizes';
import { isForPc, keyFor, optionOf } from '#aio/sources';
import { openStored } from '#aio/stored';
import { t, useTexts } from '#aio/texts';
import { choiceSteps, startTour } from '#aio/tour';

/** More than this is hard for phones and small PCs, because the zip is made in their memory. */
const LARGE = 500 * 1024 * 1024;
const SYSTEMS = { windows: 'Windows', linux: 'Linux', mac: 'Mac' };

for (const root of document.querySelectorAll('.aio')) {
	start(root, JSON.parse(root.dataset.config));
}

async function start(root, config) {
	useTexts(config.texts);
	const query = new URLSearchParams(location.search);
	root.dataset.started = '1'; // Otherwise the page says after a while that the scripts could not load.
	const api = createApi(config);
	let canGoBack = false;
	try {
		let slug = config.console || query.get('aio');
		const { consoles, help } = config.console || config.draft ? { consoles: [] } : await api('GET', '/consoles');
		canGoBack = consoles.length > 1;
		if (!slug) {
			if (!consoles.length) {
				root.replaceChildren(el('p', {}, t('empty')));
				return;
			}
			if (consoles.length > 1) {
				consoleChoice(root, consoles, help);
				return;
			}
			slug = consoles[0].slug;
		}
		const load = () => api('GET', `/console/${encodeURIComponent(slug)}`, undefined, config.draft ? { draft: 1 } : {});
		const { data, sizes } = await load();
		// Editors test with fresh files.
		const stored = config.draft ? null : await openStored();
		const preset = !query.get('aio') || query.get('aio') === slug ? query.get('preset') : null;
		downloadPage(root, { config, api, slug, load, data, sizes, stored, preset, canGoBack });
	} catch (error) {
		if (error.status === 404 && config.console && !config.draft) { // Not there, not published or hidden.
			root.replaceChildren(el('p', {}, t('notAvailable')));
			return;
		}
		if (error.status === 404 && !config.draft) { // An old link.
			root.replaceChildren(el('div', { role: 'alert', class: 'aio-card' },
				el('p', {}, t('consoleGone')), el('a', { class: 'aio-back', href: linkTo('') }, t('allConsoles'))));
			return;
		}
		root.replaceChildren(el('div', { role: 'alert', class: 'aio-card' },
			el('p', {}, t('loadFailed', { reason: error.message })),
			el('button', { type: 'button', onclick: () => start(root, config) }, t('tryAgain'))));
	}
}

function linkTo(slug) {
	const url = new URL(location.href);
	url.searchParams.delete('preset');
	url.searchParams.delete('aio');
	if (slug) {
		url.searchParams.set('aio', slug);
	}
	return url.href;
}

const madeBy = () => el('p', { class: 'aio-made-by' }, `${t('madeBy')} `,
	el('a', { href: 'https://github.com/Caver1K/Remake-AIO-Downloader', target: '_blank', rel: 'noopener' }, t('sourceCode')));

function consoleChoice(root, consoles, help) {
	const group = el('div', { class: 'aio-consoles' }, consoles.map(({ slug, name, description, icon }) =>
		el('a', { class: 'aio-card', href: linkTo(slug) }, picture(icon, 'aio-console-icon'),
			el('span', { class: 'aio-console-text' }, name, description && el('span', { class: 'aio-description' }, description)))));
	root.replaceChildren(
		el('div', { class: 'aio-head' }, el('h2', {}, t('choiceTitle'))),
		group,
		el('div', { class: 'aio-bottom' }, lostButton(root, () => choiceSteps(() => group, help))),
		madeBy());
}

/** How this page was opened: "navigate", "reload" or "back_forward". */
const openedBy = () => performance.getEntriesByType('navigation')[0]?.type ?? 'navigate';

/** At the bottom right, or left if the theme already has something there. */
function lostButton(root, steps) {
	const node = el('button', { type: 'button', class: 'aio-lost', onclick: () => startTour(root, steps()) }, t('lost'));
	const look = () => {
		node.classList.remove('aio-lost-left');
		const { left, top, width, height } = node.getBoundingClientRect();
		const above = document.elementFromPoint(left + width / 2, top + height / 2);
		node.classList.toggle('aio-lost-left', Boolean(above) && !root.contains(above) && !above.contains(root));
	};
	// Chat buttons come late, and "back to top" only after scrolling.
	let timer;
	const lookSoon = () => { clearTimeout(timer); timer = setTimeout(look, 300); };
	[1, 3, 8, 15].forEach(seconds => setTimeout(look, seconds * 1000));
	addEventListener('resize', lookSoon);
	addEventListener('scroll', lookSoon, { passive: true });
	return node;
}

function downloadPage(root, { config, api, slug, load, data, sizes: known, stored, preset: firstPreset, canGoBack }) {
	const session = openSession(slug + (config.draft ? ':draft' : ''));
	const wanted = data.presets.find(({ id }) => id === firstPreset);
	// Someone who just clicked a link to a preset wants that one, whatever was ticked before.
	const saved = (wanted && openedBy() === 'navigate' ? null : session.read()) ?? {};
	/** Dropdowns of sections: section -> its dropdown. */
	const dropdowns = new Map(data.sections.filter(({ dropdown }) => dropdown?.enabled).map(({ id, dropdown }) => [id, dropdown]));
	const isExtra = extra => !data.items.some(item => shopSlug(item) === shopSlug(extra));
	/** The store may have been switched to this site, or back, since the visitor added the app. */
	const asStoreIsNow = extra => {
		const { proxy: _, ...source } = extra.sources.any;
		return { ...extra, sources: { any: { ...source, ...(data.shopProxy && source.list === data.shopUrl && { proxy: true }) } } };
	};
	/** Downloads on the same card have one tick. */
	const cardOf = item => item.card || item.id;
	const byCard = new Map();
	for (const item of data.items) {
		byCard.set(cardOf(item), [...byCard.get(cardOf(item)) ?? [], item]);
	}
	const sameCard = id => {
		const item = data.items.find(item => item.id === id);
		return item ? byCard.get(cardOf(item)).map(({ id }) => id) : [id];
	};
	const wholeCards = (ids = []) => new Set(ids.flatMap(sameCard));
	const state = {
		ticked: wholeCards(saved.ticked ?? wanted?.items),
		// Stays until another one or "Clear", so its zip settings stay too, also when the ticks are changed.
		preset: data.presets.find(({ id }) => id === ('preset' in saved ? saved.preset : wanted?.id))?.id ?? null,
		system: Object.hasOwn(SYSTEMS, saved.system) ? saved.system : guessSystem(navigator),
		options: Object.fromEntries([...dropdowns].map(([section, { options }]) => [section, (options.find(({ id }) => id === saved.options?.[section]) ?? options[0]).id])),
		model: (data.models.find(({ id }) => id === saved.model) ?? data.models[0])?.id ?? '',
		// Apps the visitor added from the Open Shop Channel. One that is in the list by now is taken from there.
		extras: (saved.extras ?? []).filter(isExtra).map(asStoreIsNow),
		cleared: saved.cleared ?? null, // What "Clear" took away, until something changes.
		busy: false,
		running: null, // "zip" or "card". Still there after a reload if that was interrupted.
		pass: null, // Of the zip that is being made, so an interrupted one can go on.
		done: null, // What the last zip was, for "What now?".
		waitUntil: 0,
	};
	const lines = [];
	const hosts = createHosts({
		fetch: (...args) => fetch(...args),
		shop: address => (address && address === data.shopUrl && data.shopProxy
			? patiently(() => api('GET', `/shop/${encodeURIComponent(slug)}`, undefined, config.draft ? { draft: 1 } : {}, { cache: 'no-cache' })) : loadShop(address)),
	});
	const sizes = createSizes(hosts, known);
	const texts = helpTexts(slug, data);

	// Items and sections -----------------------------------------------------

	const tick = (id, on) => sameCard(id).forEach(id => state.ticked[on ? 'add' : 'delete'](id));

	/** One card. @param {object[]} items usually one, or several that share the card */
	const makeRow = items => {
		const input = el('input', { type: 'checkbox', value: items[0].id, onchange: () => {
			tick(items[0].id, input.checked);
			update();
		} });
		const parts = items.map(item => {
			const version = el('span', { class: 'aio-version' });
			const content = [
				picture(item.icon, 'aio-icon'),
				el('span', { class: 'aio-item-text' },
					el('span', { class: 'aio-item-name' }, item.name, ' ', version),
					item.writesNand && el('span', { class: 'aio-nand' }, t('nand')),
					item.warning && el('span', { class: 'aio-nand' }, item.warning),
					item.description && el('span', { class: 'aio-description' }, item.description)),
			];
			return { item, version, content, node: items.length > 1 && el('span', { class: 'aio-part' }, content) };
		});
		const node = el('label', { class: 'aio-item' }, input,
			items.length > 1 ? el('span', { class: 'aio-parts' }, parts.map(({ node }) => node)) : parts[0].content);
		return { items, input, node, parts };
	};
	const rows = [...byCard.values()].map(makeRow);
	const itemsOf = section => section.rows.flatMap(({ items }) => items);
	const makeSection = (name, rows, id) => {
		const items = el('div', { class: 'aio-items' }, rows.map(row => row.node));
		const empty = el('p', { class: 'aio-note' });
		return { id, rows, items, empty, node: el('fieldset', { class: 'aio-section' }, el('legend', {}, name), items, empty) };
	};
	const added = makeSection(t('added'), []);
	// What a visitor added, and then the sections in the order of the panel.
	const sections = [added, ...data.sections
		.map(({ id, name }) => makeSection(name, rows.filter(({ items: [first] }) => first.section === id), id))
		.filter(({ rows }) => rows.length)];
	const browse = (data.items.some(shopSlug) || data.shopUrl) && data.shopBrowser !== false
		&& el('button', { type: 'button', class: 'aio-browse', onclick: browseShop }, data.shopTitle || t(data.shopUrl ? 'browseOther' : 'browse'));
	/** @param {object} object where the choice is kept, under `key` */
	const choose = (label, object, key, options) => el('label', { class: 'aio-choice' }, label, ' ',
		el('select', { onchange: event => { object[key] = event.target.value; update(); } },
			options.map(([value, text]) => el('option', { value, selected: value === object[key] }, text))));

	/** The first section with programs for a PC. The choice is right above it, like the dropdown of each section. */
	const pcSection = sections.find(section => itemsOf(section).some(isForPc));
	const system = pcSection && choose(t('pc'), state, 'system', Object.entries(SYSTEMS));
	for (const section of sections) {
		const dropdown = itemsOf(section).some(({ sources }) => Object.keys(sources).some(optionOf)) && dropdowns.get(section.id);
		section.dropdown = dropdown && choose(dropdown.name, state.options, section.id, dropdown.options.map(({ id, name }) => [id, name]));
		section.choices = [section === pcSection && system, section.dropdown].filter(Boolean);
	}

	function showAdded() {
		added.rows = state.extras.map(extra => makeRow([extra]));
		added.items.replaceChildren(...added.rows.map(({ node }) => node));
		showVersions();
	}

	function browseShop() {
		const listed = app => data.items.find(item => shopSlug(item) === app.slug);
		const idOf = app => listed(app)?.id ?? extraItem(app, data).id;
		openShop(root, {
			name: data.shopUrl ? data.shopTitle || t('shopTitleOther') : t('shopTitle'),
			load: async () => appsFor([...(await hosts.shopList(data.shopUrl)).values()], slug, data).filter(app => fits(listed(app) ?? extraItem(app, data))),
			isChosen: app => state.ticked.has(idOf(app)),
			warning: app => listed(app)?.warning,
			choose: (app, on) => {
				const id = idOf(app);
				tick(id, on);
				if (!listed(app)) {
					state.extras = state.extras.filter(extra => extra.id !== id);
					if (on) {
						state.extras.push(extraItem(app, data));
					}
					showAdded();
				}
				update();
			},
		});
	}

	const fitsModel = item => !item.models.length || data.models.length < 2 || item.models.includes(state.model);
	const fits = item => keyFor(item, state) !== null && fitsModel(item);
	/** What these downloads have no version for. */
	const forWhom = items => [...new Set(items.flatMap(item => [
		!fitsModel(item) && t('yourModel'),
		keyFor(item, state) === null && (isForPc(item) ? SYSTEMS[state.system] : dropdowns.get(item.section)?.options.find(({ id }) => id === state.options[item.section])?.name ?? t('yourChoice')),
	]).filter(Boolean))].join(` ${t('or')} `);
	/** Ticks of things that do not fit the PC, the model or another choice stay, in case the visitor changes it back. */
	const chosen = () => chosenFrom(data.items);
	/** What visitors added comes first, because the lower one wins if two downloads have the same file. */
	const chosenFrom = items => [...state.extras, ...items].filter(item => state.ticked.has(item.id) && fits(item));

	// The model and the store above the list, presets at the side ----------------------------

	const applyPreset = preset => {
		state.preset = preset?.id ?? null;
		state.ticked = wholeCards(preset?.items);
		if (!preset) {
			state.extras = [];
			showAdded();
		}
		update();
	};
	const model = data.models.length > 1 && choose(t('model'), state, 'model', data.models.map(({ id, name }) => [id, name]));
	const controls = (model || browse) && el('div', { class: 'aio-controls' }, model, browse);
	const presetButtons = data.presets.map(preset => ({
		id: preset.id,
		items: preset.items,
		node: el('button', { type: 'button', class: 'aio-preset', 'aria-pressed': 'false', onclick: () => applyPreset(preset) },
			el('span', { class: 'aio-preset-name' }, preset.name),
			preset.description && el('span', { class: 'aio-description' }, preset.description)),
	}));
	/** Everything a visitor can choose. The same text means that nothing has changed. */
	const choices = () => JSON.stringify([[...state.ticked], state.extras.map(({ id }) => id), state.preset, state.system, state.options, state.model]);
	const clear = el('button', { type: 'button', onclick: () => {
		const { ticked, extras, preset } = state;
		applyPreset(null);
		if (ticked.size || preset) {
			state.cleared = { ticked: [...ticked], extras, preset, then: choices() };
			update();
		}
	} }, t(data.presets.length ? 'clear' : 'untickAll'));
	const undo = el('button', { type: 'button', hidden: true, onclick: () => {
		const { ticked, extras, preset } = state.cleared;
		state.ticked = new Set(ticked);
		state.extras = extras.filter(isExtra);
		state.preset = data.presets.find(({ id }) => id === preset)?.id ?? null;
		showAdded();
		update();
		clear.focus({ preventScroll: true }); // This button is gone now.
	} }, t('undo'));
	const side = el('div', { class: 'aio-side', role: 'group', 'aria-label': t('presets') },
		data.presets.length > 0 && el('h3', {}, t('presets')), presetButtons.map(({ node }) => node), el('div', { class: 'aio-clear' }, clear, undo));

	// Below the list ---------------------------------------------------------

	const count = el('span', { class: 'aio-count' });
	const button = el('button', { type: 'button', class: 'aio-download', onclick: () => download(makeZip, 'zip') }, t('zip'));
	const card = data.sdCard && canWrite() && el('button', { type: 'button', onclick: toCard }, t('card'));
	const stop = el('button', { type: 'button', hidden: true, onclick: () => stopper.abort() }, t('stop'));
	let stopper;
	const large = el('p', { class: 'aio-note' });
	const unfit = el('p', { class: 'aio-note', role: 'status' });
	const status = el('p', { class: 'aio-status', role: 'status' });
	const amount = el('p', { class: 'aio-status aio-amount' }); // Changes too often to be read out loud.
	const bar = el('progress', { max: '100', 'aria-label': t('progress') });
	const percent = el('span', { class: 'aio-percent' });
	const progress = el('div', { class: 'aio-progress', hidden: true }, bar, percent);
	const said = el('p', { class: 'aio-only-heard', role: 'status' });
	const failure = el('div', { class: 'aio-failures' });
	const next = el('div', {});
	const log = el('pre', { class: 'aio-log', tabindex: '0' });
	const copy = el('button', { type: 'button', onclick: copyLog }, t('copyLog'));
	const logBox = el('details', { class: 'aio-log-box' }, el('summary', {}, t('showLog')), copy, log);
	const kept = el('p', { class: 'aio-kept', hidden: true });

	const list = el('div', { class: 'aio-list' },
		sections.map(({ choices, node }) => [choices.length > 0 && el('div', { class: 'aio-controls' }, choices), node]).flat());
	const barCard = el('div', { class: 'aio-card aio-bar' }, failure, count, stop, card, button, unfit, large, status, progress, amount, said);

	function update() {
		for (const { items, input, node, parts } of [...rows, ...added.rows]) {
			const usable = items.some(fits);
			node.hidden = !usable;
			input.checked = usable && state.ticked.has(items[0].id);
			input.disabled = state.busy;
			for (const part of parts.filter(({ node }) => node)) {
				part.node.hidden = !fits(part.item);
			}
		}
		for (const section of sections) {
			const empty = section.rows.every(row => row.node.hidden);
			const stays = section.choices.length > 0; // Otherwise the choice above it would be about nothing.
			section.node.hidden = empty && !stays;
			section.empty.textContent = empty && stays ? t('nothingFor', { choice: forWhom(itemsOf(section)) }) : '';
		}
		for (const node of [...[model, ...sections.flatMap(({ choices }) => choices)].filter(Boolean).map(node => node.querySelector('select')), ...side.querySelectorAll('button'), ...(browse ? [browse] : [])]) {
			node.disabled = state.busy;
		}
		if (state.cleared && state.cleared.then !== choices()) {
			state.cleared = null;
		}
		undo.hidden = !state.cleared;
		for (const { id, items, node } of presetButtons) { // Only marked as long as nothing is added or taken away.
			const own = wholeCards(items);
			node.setAttribute('aria-pressed', String(id === state.preset && own.size === state.ticked.size && [...own].every(item => state.ticked.has(item))));
		}
		for (const node of [button, card].filter(Boolean)) {
			node.disabled = state.busy || !chosen().length;
		}
		const missing = [...added.rows, ...rows].filter(({ items, node }) => state.ticked.has(items[0].id) && node.hidden).flatMap(({ items }) => items);
		unfit.textContent = missing.length ? t('unfit', { choice: forWhom(missing), names: missing.map(({ name }) => name).join(', ') }) : '';
		if (state.done && !state.busy && state.done.what !== choices()) { // The last zip is not about what comes now.
			state.done = null;
			next.replaceChildren();
			if (!state.waitUntil) {
				status.replaceChildren();
			}
		}
		remember();
		showSize();
		sizes.load(chosen(), state).then(() => showSize(true));
	}

	/** @param {boolean} asked every host has answered, or could not */
	function showSize(asked = false) {
		const items = chosen();
		const { bytes, complete } = sizes.total(items, state);
		count.textContent = !items.length ? t('nothing')
			: t(bytes ? (complete ? 'selectedSize' : 'selectedAtLeast') : asked ? 'selectedUnknown' : 'selected', { count: new Set(items.map(cardOf)).size, size: formatSize(bytes) });
		large.textContent = bytes > LARGE ? t('large') : '';
	}

	function remember() {
		const { ticked, extras, preset, cleared, system, options, model, running, pass, done, waitUntil } = state;
		session.write({
			ticked: [...ticked], extras, preset, cleared, system, options, model, running, pass, done, waitUntil, lines,
			status: state.busy ? '' : status.textContent, logOpen: logBox.open, scroll: scrollY,
		});
	}

	/** Puts back what update() does not: the log, the instructions and the place on the page. */
	function putBack() {
		(saved.lines ?? []).forEach(drawLine);
		logBox.open = Boolean(saved.logOpen);
		state.pass = saved.pass ?? null;
		if (saved.running) {
			status.textContent = saved.running === 'card' ? t('reloadedCard', { button: t('card') }) : `${t('reloadedZip', { button: t('zip') })}${stored ? ` ${t('reloadedKept')}` : ''}`;
		} else if (saved.done) {
			state.done = saved.done;
			showDone();
		} else if (!saved.waitUntil) {
			status.textContent = saved.status ?? '';
		}
		if (saved.waitUntil > Date.now()) {
			status.textContent = saved.status;
			countDown(saved.waitUntil);
		}
		if (openedBy() !== 'navigate' && saved.scroll) {
			requestAnimationFrame(() => scrollTo({ top: saved.scroll, behavior: 'instant' }));
		}
	}

	function addLine({ level, text }) {
		const time = new Date().toLocaleTimeString('en-GB');
		drawLine({ level, line: `${time}  ${level === 'info' ? '' : `${level.toUpperCase()}: `}${text}\n` });
	}

	function drawLine({ level, line }) {
		lines.push({ level, line });
		log.append(el('span', { class: `aio-log-${level}` }, line));
		log.scrollTop = log.scrollHeight;
	}

	async function copyLog() {
		try {
			await navigator.clipboard.writeText(lines.map(({ line }) => line).join(''));
			copy.textContent = t('copied');
			setTimeout(() => { copy.textContent = t('copyLog'); }, 2000);
		} catch {
			getSelection().selectAllChildren(log);
			copy.textContent = t('copyByHand');
		}
	}

	/** Shows a question in the bar. @param {[string, string][]} answers text and value */
	function askInBar(text, list, answers) {
		return new Promise(done => {
			const buttons = answers.map(([name, value]) => el('button', { type: 'button', onclick: () => {
				failure.replaceChildren();
				stop.hidden = false;
				progress.hidden = false;
				done(value);
			} }, name));
			status.textContent = '';
			amount.textContent = '';
			stop.hidden = true;
			progress.hidden = true;
			failure.replaceChildren(el('div', { class: 'aio-failure', role: 'alert' },
				el('p', {}, text), list.length > 0 && el('ul', {}, list.map(line => el('li', {}, line))), el('div', { class: 'aio-buttons' }, buttons)));
			buttons[0].focus();
		});
	}

	const askAboutFailures = failures => askInBar(
		t(failures.length === 1 ? 'failedOne' : 'failed', { count: failures.length }),
		failures.map(({ item, message }) => [el('strong', {}, item.name), `: ${message}`]),
		[[t('retry'), 'retry'], [t('skip'), 'skip'], [t('stop'), 'cancel']]);

	const askToStay = event => event.preventDefault();

	let latest = null;
	/** Many parts arrive every second, so only the newest state is drawn. */
	function showProgress(step) {
		if (!latest) {
			requestAnimationFrame(() => {
				const { phase, percent: value, done, total, active } = latest;
				latest = null;
				if (!state.busy) {
					return;
				}
				bar.value = value;
				percent.textContent = t('percent', { percent: value });
				if (value >= 25 && Math.floor(value / 25) > Number(said.dataset.quarter ?? 0)) {
					said.dataset.quarter = Math.floor(value / 25);
					said.textContent = t('percent', { percent: said.dataset.quarter * 25 });
				}
				const names = { download: t('downloading'), zip: t('zipping'), write: t('writing') };
				if (status.textContent !== names[phase] && !failure.hasChildNodes()) {
					status.textContent = names[phase];
				}
				if (phase !== 'download' || !active.length) {
					amount.textContent = '';
					return;
				}
				const { name, received, size, waiting } = active.find(({ waiting }) => !waiting) ?? active[0];
				const how = waiting ? t('fileWaiting') : size ? t('fileSize', { received: formatSize(received), size: formatSize(size) }) : received ? formatSize(received) : t('fileStarting');
				amount.textContent = t(active.length > 1 ? 'fileMore' : 'file', { number: done + 1, total, name, state: how, more: active.length - 1 });
			});
		}
		latest = step;
	}

	let countdown;
	/** Shows how long it still takes. It is not read out loud every second. */
	function countDown(until) {
		clearInterval(countdown);
		state.waitUntil = until;
		const show = () => {
			const left = Math.ceil((until - Date.now()) / 1000);
			amount.textContent = left > 0 ? t(left === 1 ? 'waitOne' : 'wait', { seconds: left }) : '';
			if (left <= 0) {
				clearInterval(countdown);
				state.waitUntil = 0;
				status.textContent = t('again');
				remember();
			}
		};
		countdown = setInterval(show, 1000);
		show();
	}

	/**
	 * @param {(options: object) => Promise<?{title: string, files: object[], warnings: number}>} finish makes the zip or writes the files
	 * @param {'zip'|'card'} kind
	 */
	async function download(finish, kind) {
		state.busy = true;
		state.running = kind;
		state.waitUntil = 0;
		stopper = new AbortController();
		stop.hidden = false;
		addEventListener('beforeunload', askToStay);
		const used = kind === 'card' ? card : button; // Waits now, so the focus goes to "Stop" and comes back at the end.
		if ([used, document.body].includes(document.activeElement)) {
			stop.focus({ preventScroll: true });
		}
		update();
		clearInterval(countdown);
		// If this one is refused, the log and the instructions of the last zip stay.
		const before = { lines: lines.splice(0), log: [...log.childNodes], next: [...next.childNodes], done: state.done };
		state.done = null;
		log.replaceChildren();
		next.replaceChildren();
		status.textContent = t('starting');
		said.textContent = '';
		delete said.dataset.quarter;
		bar.value = 0;
		percent.textContent = '';
		progress.hidden = false;
		addLine({ level: 'info', text: `AIO Downloader ${config.version}, ${data.name}${config.draft ? ' (test page)' : ''}, for ${[SYSTEMS[state.system], ...[...dropdowns].map(([section, { name, options }]) => `${name}: ${options.find(({ id }) => id === state.options[section]).name}`)].join(', ')}, ${new Date().toISOString()}` });

		const choice = { system: state.system, options: { ...state.options } };
		let gone = [];
		let waitSeconds = 0;
		let leftOut = [];
		let started = false;
		try {
			// The page may have been open for a while, so everything is taken from the list as it is now.
			const { data: now } = await load();
			started = true;
			const items = chosenFrom(now.items);
			gone = chosen().filter(({ id }) => !items.some(item => item.id === id)).map(({ name }) => name);
			if (gone.length) {
				addLine({ level: 'warning', text: `No longer available: ${gone.join(', ')}` });
			}
			leftOut = gone;
			const preset = now.presets.find(({ id }) => id === state.preset) ?? null;
			if (preset) {
				addLine({ level: 'info', text: `Preset: ${preset.name}` });
			}
			const result = await finish({
				slug, data: now, preset, items, choice,
				deps: createDeps({ ...config, api, hosts, stored, pass: state.pass ?? '', onPass: pass => { state.pass = pass; remember(); } }),
				forEditor: config.draft,
				sizeOf: item => sizes.of(item, choice),
				signal: stopper.signal,
				onLog: addLine,
				onProgress: showProgress,
				onFailure: async failures => {
					const choice = await askAboutFailures(failures);
					leftOut = [...gone, ...(choice === 'skip' ? failures.map(({ item }) => item.name) : [])];
					return choice;
				},
			});
			if (result) {
				const warnings = result.warnings + (gone.length ? 1 : 0);
				state.done = {
					title: result.title, note: result.note, zip: result.zip, written: result.written, warnings, leftOut, system: state.system, what: choices(),
					contents: { ...contentsOf(result.files, now.items, slug), ...(result.rest && { folder: contentsOf(result.rest, now.items, slug).folder }) },
				};
				showDone();
				next.scrollIntoView({ block: 'end', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
			} else {
				status.textContent = leftOut.length && !stopper.signal.aborted ? t('noZip') : t('stopped');
			}
		} catch (error) {
			const stopped = stopper.signal.aborted;
			if (!stopped) {
				console.error(error);
				addLine({ level: 'error', text: error.message });
			}
			status.textContent = stopped ? t('stopped') : error.code === 'aio_offline' && !navigator.onLine ? t('offline') : error.message;
			if (!stopped && (error.status === 429 || !started)) { // Nothing new was made, so what is there from the last time stays.
				status.textContent = error.status === 429 ? error.message.replace(/ Please try again in \d+ seconds?\./, '') : status.textContent;
				lines.splice(0, lines.length, ...before.lines);
				log.replaceChildren(...before.log);
				next.replaceChildren(...before.next);
				state.done = before.done;
				waitSeconds = error.seconds;
			}
		} finally {
			state.busy = false;
			state.running = null;
			state.pass = null;
			const goBack = document.activeElement === stop;
			stop.hidden = true;
			progress.hidden = true;
			amount.textContent = '';
			said.textContent = '';
			if (waitSeconds) {
				countDown(Date.now() + waitSeconds * 1000);
			}
			removeEventListener('beforeunload', askToStay);
			update();
			if (goBack) {
				used.focus({ preventScroll: true });
			}
			showKept();
		}
	}

	async function makeZip(options) {
		const result = await buildBundle(options);
		if (result) {
			save(result.blob, result.name);
		}
		return result && { title: t('ready', { name: result.name }), warnings: result.warnings, files: result.files, zip: result.name.replace(/\.zip$/, '') };
	}

	async function toCard() {
		let root;
		try {
			root = await showDirectoryPicker({ id: 'aio-sd-card', mode: 'readwrite' }); // Has to come first, right after the click.
		} catch (error) {
			if (error.name !== 'AbortError') {
				status.textContent = t('cardProblem', { reason: error.message });
			}
			return;
		}
		await download(async options => {
			const folder = looksLikeFolder(root);
			const empty = await isEmpty(root);
			if (folder || !empty) {
				const answer = await askInBar(
					empty ? t('cardCheck') : texts.backup,
					folder ? [t('cardFolder', { name: root.name })] : [],
					[[t('cardGoOn'), 'go'], [t('stop'), 'cancel']]);
				if (answer === 'cancel') {
					return null;
				}
			}
			const bundle = await collectBundle({ ...options, share: 50 });
			if (!bundle) {
				return null;
			}
			let { files } = bundle;
			const existing = new Set(await findExisting(root, files.map(({ to }) => to)));
			if (existing.size) {
				const some = [...existing].slice(0, 10);
				const answer = await askInBar(
					t(existing.size === 1 ? 'cardExistsOne' : 'cardExists', { count: existing.size }),
					[...some, ...(existing.size > some.length ? [t('cardMore', { count: existing.size - some.length })] : [])],
					[[t('cardReplace'), 'replace'], [t('cardKeep'), 'keep'], [t('stop'), 'cancel']]);
				if (answer === 'cancel') {
					return null;
				}
				if (answer === 'keep') {
					files = files.filter(({ to }) => !existing.has(to));
				}
			}
			const total = options.items.length;
			const refused = await writeFiles(root, files, {
				signal: options.signal,
				onProgress: (written, all) => showProgress({ phase: 'write', percent: 50 + Math.floor(written / all * 50), done: total, total, active: [] }),
			});
			const count = files.length - refused.length;
			addLine({ level: 'info', text: `Done: ${count} files written to "${root.name}"` });
			const done = { title: existing.size && !files.length ? t('writtenNothing') : t(count === 1 ? 'writtenOne' : 'written', { count }), warnings: bundle.warnings, files: bundle.files, written: true };
			if (!refused.length) {
				return done;
			}
			addLine({ level: 'warning', text: `The browser did not allow: ${refused.map(({ to }) => to).join(', ')}` });
			const { blob, name } = await packRest(refused, options);
			save(blob, name);
			addLine({ level: 'info', text: `They are in ${name}` });
			const kinds = [...new Set(refused.map(({ to }) => to.match(/\.[^./]+$/)?.[0].toLowerCase() ?? to.split('/').at(-1)))].join(', ');
			return { ...done, rest: refused, zip: name.replace(/\.zip$/, ''), note: t(refused.length === 1 ? 'cardRestOne' : 'cardRest', { count: refused.length, kinds, name }) };
		}, 'card');
	}

	function showDone() {
		const { title, note, leftOut, warnings } = state.done;
		status.replaceChildren(
			el('strong', {}, title),
			...(note ? [el('br'), note] : []),
			...(leftOut.length ? [el('br'), t('leftOut', { names: leftOut.join(', ') })] : []),
			...(warnings ? [el('br'), t(warnings === 1 ? 'warning' : 'warnings', { count: warnings })] : []));
		next.replaceChildren(...[whatNow(state.done)].filter(Boolean));
	}

	/** Shown when everything is ready. Every console can have its own steps. */
	function whatNow({ contents: { folder, pcFolders, onlyPc }, zip = '', written = false, system }) {
		const fits = {
			extract: written ? Boolean(zip) : !onlyPc, extractPc: !written && onlyPc, eject: !onlyPc,
			programs: pcFolders.length > 0 && (written || !onlyPc), guide: Boolean(texts.guideUrl),
		};
		const { title, steps } = nextSteps(slug, data, { folder, zip, system });
		const now = steps.filter(({ kind, when, show }) => show && (fits[kind] ?? (when === 'any' || (when === 'card') === written)));
		const names = { zip, folder, folders: pcFolders.map(name => `"${name}"`).join(', ') };
		return now.length > 0 && el('div', { class: 'aio-card aio-next' },
			el('h3', {}, fill(title, names)),
			el('ol', {}, now.map(step => el('li', {},
				el('strong', {}, fill(step.title, names).replace(/([^.!?:])$/, '$1.')), ' ', withLinks(inLines(fill(step.text, names))),
				step.kind === 'guide' && [step.text && ' ', guideLink()]))));
	}

	const guideLink = () => el('a', { href: texts.guideUrl, target: '_blank', rel: 'noopener' }, texts.guideName);

	/** The steps of the tutorial. Parts this page does not have are left out. */
	const steps = () => [
		['about'],
		model && ['model', model],
		data.presets.length > 0 && ['presets', side],
		['downloads', list],
		system && ['system', system],
		['zip', barCard],
		card && ['card', card],
		['extract'],
		['end'],
	].filter(step => step && !texts.hidden.includes(step[0])).map(([key, target]) => ({
		title: texts.titles[key],
		text: key !== 'extract' ? texts[key]
			: `${card ? `${t('tourOnlyZip', { button: t('zip') })} ` : ''}${fill(helpTexts(slug, data, { system: state.system }).extract, { zip: 'name-of-the-zip', folder: FOLDERS[slug] ?? 'apps' })}`,
		target: () => target,
		...(key === 'end' && texts.guideUrl && {
			link: { name: texts.guideName, url: texts.guideUrl },
			times: texts.chapters.map(chapter => ({ ...chapter, url: chapterLink(texts.guideUrl, chapter.time) })),
		}),
	}));

	async function showKept() {
		const size = await stored?.size().catch(() => 0) ?? 0;
		kept.hidden = !size;
		kept.replaceChildren(`${t('kept', { size: formatSize(size) })} `,
			el('button', { type: 'button', onclick: async () => { await stored.clear(); showKept(); } }, t('deleteKept')));
	}

	// Put together -----------------------------------------------------------

	root.replaceChildren(...[
		config.draft && el('p', { class: 'aio-banner' }, el('strong', {}, 'Test page.'), ' This is the saved draft. Visitors do not see it until it is published.'),
		canGoBack && el('a', { class: 'aio-back', href: linkTo('') }, t('otherConsole')),
		el('div', { class: 'aio-head' }, el('h2', {}, t('title', { console: data.name }))),
		data.description && el('p', { class: 'aio-about' }, data.description),
		el('div', { class: 'aio-page' }, el('div', { class: 'aio-columns' },
			side,
			controls,
			el('div', { class: 'aio-main' },
				list,
				!rows.length && el('p', {}, t('empty'))))),
		el('div', { class: 'aio-bottom' },
			steps().length > 0 && lostButton(root, steps),
			barCard),
		next,
		kept,
		logBox,
		madeBy(),
	].filter(Boolean));
	try {
		showAdded();
		putBack();
	} catch (error) { // For example something an older version of this page kept.
		console.warn('Not everything could be put back:', error);
	}
	update();
	// Phones close pages in the background without another word.
	addEventListener('pagehide', remember);
	document.addEventListener('visibilitychange', remember);
	stored?.tidy().then(showKept, () => {});

	/** The page works the same without them. */
	async function showVersions() {
		const all = [...rows, ...added.rows].flatMap(({ parts }) => parts).filter(({ item }) => shopSlug(item));
		await Promise.all(all.map(async ({ item, version }) => {
			const { slug: app, list } = shopSource(item);
			try {
				version.textContent = (await hosts.shopList(list)).get(app)?.version ?? '';
			} catch (error) {
				console.warn('The version is not shown:', error);
			}
		}));
	}
}
