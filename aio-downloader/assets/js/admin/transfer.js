/**
 * Export files: what can be chosen from a console, and how it gets into another one.
 *
 * A file is {aio: 2, consoles: [entry]}. An entry is {slug, name, data, needs}: `data` is like the data of a
 * console but has only what was ticked, `needs` has the sections and models which those downloads use.
 */
import { helpTexts, NEXT, ownHelp, PARTS, STEPS } from '#aio/help';
import { optionKey, optionOf } from '#aio/sources';
import { newId } from '#aio-admin/ui';

const VERSION = 2;
export const SETTINGS = {
	name: 'Name', description: 'Description', icon: 'Icon', zipName: 'Name of the zip', visible: 'Visible for visitors', sdCard: 'Write straight to the SD card',
	shopBrowser: 'Homebrew store API', shopTitle: 'Homebrew store API: text on the button', shopUrl: 'Homebrew store API: address', shopProxy: 'Homebrew store API: through this site (CORS proxy)',
	sections: 'All sections, their order and dropdowns', models: 'All models and their order',
};
const LISTS = ['sections', 'models', 'presets', 'items'];

const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
const byId = (list, id) => list?.find(entry => entry.id === id);
const defined = ({ data, needs }, key) => [...(data[key] ?? []), ...(needs?.[key] ?? []).filter(({ id }) => !byId(data[key], id))];

/** The groups of ticks for a console. A key such as "items.priiloader" names one tick. */
export function partsOf(entry) {
	const { data } = entry;
	const sections = defined(entry, 'sections');
	const list = (key, detail = () => '') => (data[key] ?? []).map(one => ({ key: `${key}.${one.id}`, label: one.name, detail: detail(one) }));
	return [
		{ label: 'Settings', parts: Object.entries(SETTINGS).filter(([key]) => key in data).map(([key, label]) => ({ key: `settings.${key}`, label, detail: typeof data[key] === 'string' ? data[key] : '' })) },
		{ label: 'Tutorial', parts: data.help ? [{ key: 'help', label: 'Texts, guide, timestamps and "What now?"', detail: '' }] : [] },
		{ label: 'Presets', parts: list('presets') },
		{ label: 'Downloads', parts: list('items', ({ section }) => byId(sections, section)?.name ?? '') },
	].filter(({ parts }) => parts.length);
}

/** The entry with only what is ticked, or null if that is nothing. */
export function pick(entry, keys) {
	const { slug, name, data } = entry;
	if (!keys.size) {
		return null;
	}
	const chosen = {};
	for (const [key, value] of Object.entries(data)) {
		if (key === 'items' || key === 'presets') {
			const ticked = value.filter(({ id }) => keys.has(`${key}.${id}`));
			if (ticked.length) {
				chosen[key] = ticked;
			}
		} else if (keys.has(key === 'help' ? key : `settings.${key}`)) {
			chosen[key] = value;
		}
	}
	const items = chosen.items ?? [];
	return { slug, name, data: chosen, needs: {
		sections: defined(entry, 'sections').filter(({ id }) => items.some(({ section }) => section === id)),
		models: defined(entry, 'models').filter(({ id }) => items.some(({ models }) => models?.includes(id))),
	} };
}

export const fileText = entries => JSON.stringify({ aio: VERSION, consoles: entries }, null, '\t');

/** Reads an export file. The server checks every value again, this only makes sure that it can be shown. */
export function readFile(text) {
	let file = null;
	try {
		file = JSON.parse(text);
	} catch {
		// Handled below, together with other files that do not fit.
	}
	if (file?.aio > VERSION) {
		throw new Error('This file comes from a newer version of the AIO Downloader. Please update the plugin here first.');
	}
	if (!Array.isArray(file?.consoles) || !file.consoles.length || !file.consoles.every(entry => isObject(entry?.data) && typeof entry.slug === 'string' && /^[a-z0-9-]{1,64}$/.test(entry.slug))) {
		throw new Error('This is not an export file of the AIO Downloader.');
	}
	const tidy = list => (Array.isArray(list) ? list : []).filter(one => isObject(one) && typeof one.id === 'string').map(one => ({ ...one, name: typeof one.name === 'string' ? one.name : one.id }));
	const withDropdown = ({ dropdown, ...section }) => (!isObject(dropdown) ? section
		: { ...section, dropdown: { enabled: dropdown.enabled === true, name: typeof dropdown.name === 'string' ? dropdown.name : '', options: tidy(dropdown.options) } });
	const texts = list => (Array.isArray(list) ? list : []).filter(one => typeof one === 'string');
	return file.consoles.map(({ slug, name, data, needs }) => {
		const clean = { ...data };
		for (const key of LISTS.filter(key => key in data)) {
			clean[key] = tidy(data[key]);
		}
		clean.sections &&= clean.sections.map(withDropdown);
		clean.items?.forEach(item => { item.models = texts(item.models); });
		clean.presets?.forEach(preset => { preset.items = texts(preset.items); });
		if (isObject(clean.help)) {
			clean.help = tidyHelp(clean.help, texts);
		} else {
			delete clean.help;
		}
		if (typeof clean.name !== 'string') {
			delete clean.name;
		}
		return { slug, name: [name, clean.name].find(text => typeof text === 'string' && text) ?? slug, data: clean, needs: { sections: tidy(needs?.sections).map(withDropdown), models: tidy(needs?.models) } };
	});
}

/** Only what the tutorial can have, so that its texts can be compared with the built-in ones. */
function tidyHelp(help, texts) {
	const only = (from, keys) => Object.fromEntries(keys.filter(key => typeof from[key] === 'string').map(key => [key, from[key]]));
	return {
		...only(help, [...Object.keys(PARTS), 'guideName', 'guideUrl']),
		...(isObject(help.titles) && { titles: only(help.titles, Object.keys(STEPS)) }),
		...('hidden' in help && { hidden: texts(help.hidden) }),
		...('chapters' in help && { chapters: (Array.isArray(help.chapters) ? help.chapters : []).filter(one => typeof one?.time === 'string' && typeof one.name === 'string') }),
		...(isObject(help.next) && { next: {
			title: typeof help.next.title === 'string' ? help.next.title : '',
			steps: (Array.isArray(help.next.steps) ? help.next.steps : []).filter(step => isObject(step) && (step.kind === 'own' || Object.hasOwn(NEXT, step.kind)))
				.map(step => ({ kind: step.kind, when: '', show: step.show !== false, title: '', text: '', ...only(step, ['when', 'title', 'text']) })),
		} }),
	};
}

/**
 * Puts what is ticked into a console.
 * @param {string} slug of the console it goes to
 * @param {?object} target its data, null for a new console
 * @param {boolean} replace throws away its own downloads and presets first
 * @returns {object} the new data
 */
export function merge(slug, target, entry, keys, replace = false) {
	const { data } = entry;
	const has = key => keys.has(`settings.${key}`) && key in data;
	const to = target ? structuredClone(target) : { name: entry.name, zipName: `${entry.name.replace(/[\\/:*?"<>|\s]+/g, '-')}-AIO`, sections: [], models: [], presets: [], items: [] };
	if (replace) {
		Object.assign(to, { presets: [], items: [], ...(has('sections') && { sections: [] }), ...(has('models') && { models: [] }) });
	}
	for (const key of ['name', 'description', 'icon', 'zipName', 'visible', 'sdCard', 'shopBrowser', 'shopTitle', 'shopUrl', 'shopProxy'].filter(has)) {
		to[key] = data[key];
	}
	const items = (data.items ?? []).filter(({ id }) => keys.has(`items.${id}`));
	const sections = mergeNames(to.sections, defined(entry, 'sections'), items.map(({ section }) => section), has('sections'),
		id => items.some(item => item.section === id && optionsOf(item).length));
	const models = mergeNames(to.models, defined(entry, 'models'), items.flatMap(({ models: some }) => some ?? []), has('models'));
	to.sections = sections.list.length ? sections.list : [{ id: 'downloads', name: 'Downloads' }];
	to.models = models.list;
	put(to.items, items.map(item => ({
		...item, section: sections.ids.get(item.section) ?? item.section, models: (item.models ?? []).map(id => models.ids.get(id) ?? id),
		...(optionsOf(item).length && { sources: rename(item.sources, sections.options.get(item.section)) }),
	})));
	put(to.presets, (data.presets ?? []).filter(({ id }) => keys.has(`presets.${id}`)));
	if (keys.has('help') && data.help) {
		to.help = { ...(to.help?.next && { next: to.help.next }), ...helpFor(slug, to.name, entry) }; // Files from before version 0.1.4 have no "What now?".
	}
	return structuredClone(to);
}

const optionsOf = ({ sources }) => Object.keys(isObject(sources) ? sources : {}).map(optionOf).filter(Boolean);
/** The files for the choices of a dropdown, with the ids those choices have here. */
const rename = (sources, options) => Object.fromEntries(Object.entries(sources).map(([key, source]) => [options?.has(optionOf(key)) ? optionKey(options.get(optionOf(key))) : key, source]));

/** Replaces entries with the same id where they are, and adds the others at the end. */
function put(list, entries) {
	for (const entry of entries) {
		const place = list.findIndex(({ id }) => id === entry.id);
		list.splice(place < 0 ? list.length : place, place < 0 ? 0 : 1, entry);
	}
}

/**
 * Adds sections or models. One with the same id or name is used instead of a second one.
 * @param {boolean} all not only the needed ones, and with the names and the order of the file
 * @param {(id: string) => boolean} usesDropdown do the ticked downloads need the dropdown of this section?
 * @returns {{list: object[], ids: Map<string, string>, options: Map<string, Map<string, string>>}} ids: which id each one of the file has here,
 *   options: the same for the choices of its dropdown
 */
function mergeNames(own, given, needed, all, usesDropdown = () => false) {
	const list = [...own];
	const ids = new Map();
	const options = new Map();
	for (const { id, name, dropdown: other } of given.filter(one => all || needed.includes(one.id))) {
		const same = byId(list, id) ?? list.find(one => one.name.toLowerCase() === name.toLowerCase());
		if (!same) {
			list.push({ id, name, ...(other && { dropdown: other }) });
		} else if (all || usesDropdown(id)) {
			const dropdown = mergeDropdown(same.dropdown, other, all);
			options.set(id, dropdown.ids);
			list[list.indexOf(same)] = { id: same.id, name: all ? name : same.name, ...(dropdown.now && { dropdown: dropdown.now }) };
		}
		ids.set(id, same?.id ?? id);
	}
	const order = all ? [...ids.values()] : [];
	const place = ({ id }) => (order.includes(id) ? order.indexOf(id) : order.length);
	return { list: [...list].sort((a, b) => place(a) - place(b)), ids, options };
}

/** Choices that are there stay, because downloads which are there can have files for them. */
function mergeDropdown(own, given, all) {
	const ids = new Map();
	if (!own || !given) {
		return { now: own ?? given, ids };
	}
	const options = [...own.options];
	const named = (list, name) => list.find(one => one.name.toLowerCase() === name.toLowerCase());
	for (const { id, name } of given.options) {
		const sameId = byId(options, id);
		// The same id with another name was renamed. Unless the file has that name too: then the id means something else there.
		const same = named(own.options, name) ?? (sameId && !named(given.options, sameId.name) ? sameId : undefined);
		if (!same) {
			const free = sameId ? newId(name, [...options, ...given.options].map(one => one.id)) : id;
			options.push({ id: free, name });
			ids.set(id, free);
			continue;
		} else if (all) {
			options[options.indexOf(same)] = { id: same.id, name };
		}
		ids.set(id, same?.id ?? id);
	}
	return { now: { enabled: all ? given.enabled : own.enabled || given.enabled, name: (all && given.name) || own.name || given.name, options }, ids };
}

/** Built-in texts belong to the address of a console. For another address, they have to come along. */
function helpFor(slug, name, entry) {
	const { help } = entry.data;
	if (slug === entry.slug) {
		return help;
	}
	// With the name of the console it goes to, because some built-in texts say it.
	return { ...ownHelp(slug, { help: {} }, helpTexts(entry.slug, { help })), extract: help.extract ?? '', ...(help.next && { next: help.next }) };
}

/**
 * Ticked presets whose downloads are not all ticked.
 * @returns {{preset: string, names: string[], own: string[]}[]} names: what is missing afterwards,
 *   own: other downloads which the console has under the same id, so the preset ticks those
 */
export function missingIn({ data }, keys, target = null) {
	return (data.presets ?? []).filter(({ id }) => keys.has(`presets.${id}`)).map(({ name, items }) => {
		const rest = (items ?? []).filter(id => !(keys.has(`items.${id}`) && byId(data.items, id)));
		const isOther = (own, given) => own && given && (own.name !== given.name || JSON.stringify(own.sources) !== JSON.stringify(given.sources));
		return {
			preset: name,
			names: rest.filter(id => !byId(target?.items, id)).map(id => byId(data.items, id)?.name ?? id),
			own: rest.map(id => byId(target?.items, id)).filter(own => own && isOther(own, byId(data.items, own.id))).map(own => own.name),
		};
	}).filter(({ names, own }) => names.length || own.length);
}

/** Downloads and presets that are gone or different after an import. */
export function losses(before, after) {
	const lost = { gone: [], changed: [] };
	for (const key of ['items', 'presets']) {
		for (const own of before[key]) {
			const now = byId(after[key], own.id);
			if (!now) {
				lost.gone.push(own.name);
			} else if (!isSame(now, own)) {
				lost.changed.push(own.name);
			}
		}
	}
	return lost;
}

/** The same entry can have its fields in another order. */
const sortedText = value => JSON.stringify(value, (_, inner) => (isObject(inner) ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : 1))) : inner));

/** Lists from before version 0.1.6 have no "card". */
const isSame = (a, b) => sortedText(isObject(a) ? { card: '', ...a } : a) === sortedText(isObject(b) ? { card: '', ...b } : b);

/** What a tick would do to the console it goes to. */
export function stateOf(key, { data }, target) {
	if (!target) {
		return '';
	}
	const [group, ...rest] = key.split('.');
	const of = from => (group === 'help' ? from.help : group === 'settings' ? from[rest[0]] : byId(from[group], rest.join('.')));
	const own = of(target);
	const given = of(data);
	if (own === undefined || isSame(own, given)) {
		return own === undefined ? 'new' : 'same as yours';
	}
	return own.name && own.name !== given.name ? `replaces your "${own.name}"` : 'replaces yours';
}

/** A free address for a new console. */
export const freeSlug = (slug, taken) => newId(slug, taken);
