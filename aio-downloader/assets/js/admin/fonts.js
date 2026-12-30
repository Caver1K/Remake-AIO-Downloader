/** The font of the download page: a window with all fonts, a search, and own ones. */
import { el, ownAddress } from '#aio/browser';
import { formatSize } from '#aio/download';
import { ask, button, field, notice, openPanel, run, selectField, signButton, textField, toast } from '#aio-admin/ui';

const CATALOGUE = 'https://api.fontsource.org/v1/fonts';
const FILES = 'https://cdn.jsdelivr.net/fontsource/fonts';
const KINDS = { 'sans-serif': 'Sans serif', serif: 'Serif', display: 'Display', handwriting: 'Handwriting', monospace: 'Monospace', own: 'My own' };
const SAMPLE = 'Homebrew apps and games, 100% ready for your SD card';
const SITE = { id: '', name: 'Same as the website', category: '', latin: true, url: '' };
/** Fonts whose letters nobody can read (invisible, bars, codes, pictures), and two whose files are missing in the catalogue. */
const USELESS = /^(adobe-blank|redacted|flow-|libre-barcode|linefont|wavefont|yarndings|noto-(color-)?emoji|chiron-(hei|sung)-hk$)/;
/** So many are added at once while scrolling. */
const STEP = 60;

/** The fonts of the catalogue whose letters can be read. DM Sans is in the plugin already. */
export function fromCatalogue(fonts) {
	return fonts.filter(font => font.id !== 'dm-sans' && !USELESS.test(font.id) && KINDS[font.category] && font.subsets?.length && font.weights?.length && font.styles?.length).map(({ id, family, category, subsets, weights, styles, defSubset }) => {
		const latin = subsets.includes('latin');
		const weight = [...weights].sort((a, b) => Math.abs(a - 400) - Math.abs(b - 400) || b - a)[0];
		return { id, name: family, category, latin, url: `${FILES}/${id}@latest/${latin ? 'latin' : defSubset}-${weight}-${styles.includes('normal') ? 'normal' : styles[0]}.woff2` };
	}).sort((a, b) => a.name.localeCompare(b.name));
}

/** Every word has to be in the name. Names that start with the text come first. */
export function search(fonts, text, category = '') {
	const words = text.toLowerCase().split(/\s+/).filter(Boolean);
	const start = words.join(' ');
	const found = fonts.filter(font => (!category || font.category === category)
		&& (words.every(word => font.name.toLowerCase().includes(word)) || font.name.toLowerCase().replaceAll(' ', '').includes(words.join(''))));
	const isFirst = font => font.name.toLowerCase().startsWith(start);
	return start ? [...found.filter(isFirst), ...found.filter(font => !isFirst(font))] : found;
}

/** "My_Font-Regular.woff2" becomes "My Font". */
export function nameOf(file) {
	const name = file.replace(/\.[a-z0-9]+$/i, '').replace(/\[.*\]/, '').replace(/[-_]+/g, ' ').trim();
	return name.replace(/ (regular|normal|variablefont.*)$/i, '').slice(0, 60);
}

/** Tells by the ink of the same text in normal and bold if a font really has a bold. */
export const hasBold = (normal, bold) => normal > 0 && bold > normal * 1.05;

/** Whether one file has every weight. Only the browser can look into every kind of file. */
async function hasEveryWeight(bytes) {
	const face = await new FontFace('aio-weights', bytes, { weight: '100 1000' }).load();
	document.fonts.add(face);
	try {
		const pen = el('canvas', { width: '600', height: '90' }).getContext('2d', { willReadFrequently: true });
		const text = 'Hamburg 0123';
		const width = other => { pen.font = `60px "aio-weights", ${other}`; return pen.measureText(text).width; };
		if (width('monospace') !== width('serif')) {
			return false; // It does not have these letters, so they would be those of another font.
		}
		const ink = weight => {
			pen.clearRect(0, 0, 600, 90);
			pen.font = `${weight} 60px "aio-weights"`;
			pen.fillText(text, 5, 65);
			return pen.getImageData(0, 0, 600, 90).data.reduce((sum, value, i) => (i % 4 === 3 ? sum + value : sum), 0);
		};
		return hasBold(ink(400), ink(700));
	} finally {
		document.fonts.delete(face);
	}
}

const families = new Map();
/** Shows a text in a font. It is loaded once, only for this window. */
async function dress(node, { url }) {
	if (!url) {
		return;
	}
	if (!families.has(url)) {
		const family = `aio-preview-${families.size}`;
		families.set(url, new FontFace(family, `url("${ownAddress(url)}")`).load().then(face => { document.fonts.add(face); return family; }));
	}
	try {
		node.style.fontFamily = `"${await families.get(url)}"`;
	} catch {
		families.delete(url);
		delete node.dataset.url; // So a new preview text does not take its place.
		node.textContent = 'The preview could not be loaded.';
	}
}

/**
 * The part in the settings.
 * @param {object} fonts what the server says about them
 * @param {?object} picked the font that is not saved yet
 */
export function fontView(api, { fonts, font: saved, font_history: history }, picked, onPick) {
	const font = picked ?? fonts.current ?? SITE;
	const sample = el('p', { class: 'aio-font-sample' }, SAMPLE);
	dress(sample, font);
	const change = button('Choose font', () => openFonts(api, fonts, { saved, picked, history }, onPick));
	change.dataset.field = 'font';
	return el('fieldset', { class: 'aio-font-part' },
		el('legend', {}, 'Font'),
		fonts.lost && !picked && notice(`The files of the chosen font are gone, so visitors see DM Sans. ${saved.startsWith('own.') ? 'Import the font again' : 'Choose the font once more'} to get it back.`),
		el('p', { class: 'aio-inline' }, el('strong', {}, font.name), picked && el('span', { class: 'aio-mark' }, 'Not saved yet'),
			font.visitors && el('span', { class: 'description' }, `${formatSize(font.visitors)} per visitor, only at the first visit`)),
		font.id === '' ? el('p', { class: 'description' }, 'The page has the font of your theme, and this panel that of WordPress.') : sample,
		el('div', { class: 'aio-field' }, change,
			el('p', { class: 'description' }, 'For the whole download page and this panel. A font from the catalogue is copied to this site when you save, so visitors never load a font from another company.')));
}

/** Whether the server has to get this font from the catalogue. */
export const isFetched = font => Boolean(font?.id) && font.id !== 'dm-sans' && !font.id.startsWith('own.');

/** Shows how far the server is with a font while the settings are saved. @returns {() => void} ends it */
export function watchFetch(api, font) {
	if (!isFetched(font)) {
		return () => {};
	}
	const move = toast('Getting the font...', { progress: NaN, stay: true });
	let isWaiting = true;
	let timer;
	const look = async () => {
		const { done, total } = await api('GET', '/admin/font-progress', undefined, { id: font.id }).catch(() => ({ total: 0 }));
		if (isWaiting) {
			total && move(done / total);
			timer = setTimeout(look, 700);
		}
	};
	timer = setTimeout(look, 700);
	return () => { isWaiting = false; clearTimeout(timer); };
}

/** Gives the panel the saved font without a reload. */
export function showFont({ css }) {
	const old = [...document.querySelectorAll('link#aio-font-css')]; // More than one if the last one is still loading.
	if ((old.at(-1)?.href ?? '') === css) {
		return;
	}
	const isDone = () => old.forEach(link => link.remove());
	if (css) { // The old font stays until the new one is there.
		document.head.append(el('link', { id: 'aio-font-css', rel: 'stylesheet', href: css, onload: isDone, onerror: isDone }));
	} else {
		isDone();
	}
}

const sameName = name => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** The window with all fonts. */
function openFonts(api, fonts, { saved, picked, history }, onPick) {
	const filter = { text: '', category: '' };
	let sample = SAMPLE;
	let catalogue = [];
	let rest = [];
	let isLoading = true;
	const problem = el('div', {});
	const found = el('p', { class: 'description', role: 'status' });
	const before = el('div', { class: 'aio-fonts-before' });
	const list = el('div', { class: 'aio-apps' });
	const more = el('div', { class: 'aio-font-more' });
	const panel = openPanel({
		title: 'Choose font', wide: true, onClose: () => watcher.disconnect(),
		extra: [button('Import a font', () => importFont(api, fonts.most, all, answer => { Object.assign(fonts, answer); choose(fonts.own.find(({ id }) => id === answer.id)); }))],
		body: el('div', {},
			el('div', { class: 'aio-inline aio-font-filters' },
				textField('Search', '', text => { filter.text = text; draw(); }),
				selectField('Kind', '', [['', 'All'], ...Object.entries(KINDS)], value => { filter.category = value; draw(); }),
				textField('Preview text', '', text => {
					sample = text.trim() || SAMPLE;
					list.parentElement.querySelectorAll('.aio-font-sample[data-url]').forEach(node => { node.textContent = sample; });
				}, { placeholder: SAMPLE })),
			el('p', { class: 'description' }, 'The previews in this window come straight from fontsource.org and its host jsDelivr. Only you load them, never your visitors.'),
			problem, before, found, list, more),
	});
	// Only what can be seen is loaded, and more is added at the end of the list.
	const watcher = new IntersectionObserver(entries => entries.filter(({ isIntersecting }) => isIntersecting).forEach(({ target }) => {
		if (target === more) {
			add();
		} else {
			watcher.unobserve(target);
			dress(target, target.dataset);
		}
	}), { root: list.closest('.aio-dialog-body'), rootMargin: '100px' });
	watcher.observe(more);
	list.closest('dialog').querySelector('input').focus();
	load();

	async function load() {
		problem.replaceChildren();
		isLoading = true;
		draw();
		try {
			const reply = await fetch(CATALOGUE, { credentials: 'omit', referrerPolicy: 'no-referrer' });
			if (!reply.ok) {
				throw new Error(`error ${reply.status}`);
			}
			catalogue = fromCatalogue(await reply.json());
		} catch (error) {
			console.warn(CATALOGUE, error);
			problem.replaceChildren(notice('The catalogue could not be loaded. Your own fonts and DM Sans still work.'), button('Try again', load));
		}
		isLoading = false;
		draw();
	}

	function choose(font) {
		panel.close();
		onPick(font.id === saved && !fonts.lost ? null : font);
	}

	function all() {
		return [SITE, { ...fonts.builtIn, category: 'sans-serif', latin: true }, ...fonts.own.map(font => ({ ...font, category: 'own', latin: true })), ...catalogue];
	}

	function draw() {
		const fits = search(all(), filter.text, filter.category);
		found.textContent = isLoading ? 'Loading...' : fits.length ? `${fits.length.toLocaleString('en')} font${fits.length === 1 ? '' : 's'}` : 'No font fits.';
		// The chosen one and the last ones are at the top, but not in the way of a search.
		const isSearch = filter.text.trim() || filter.category;
		const ids = [...new Set([picked?.id, fonts.lost ? fonts.builtIn.id : saved, ...history].filter(id => id !== undefined))];
		const known = isSearch ? [] : ids.map(id => fits.find(font => font.id === id) ?? (id === fonts.current?.id && { ...fonts.current, latin: true })).filter(Boolean);
		before.replaceChildren(...(known.length ? [el('h3', {}, 'Chosen now and before'), el('div', { class: 'aio-apps' }, known.map(row)), el('h3', {}, 'All fonts')] : []));
		rest = fits.filter(font => !known.some(({ id }) => id === font.id));
		list.replaceChildren();
		add();
	}

	function add() {
		const next = rest.splice(0, STEP);
		list.append(...next.map(row));
		next.length && watcher.unobserve(more);
		rest.length && watcher.observe(more); // Again, so it also tells if the end can still be seen.
	}

	function row(font) {
		const isOwn = font.category === 'own';
		const isChosen = font.id === (picked?.id ?? (fonts.lost ? fonts.builtIn.id : saved));
		const text = el('span', { class: 'aio-font-sample', 'data-url': font.url || null }, font.url ? sample : 'The font of your theme. It cannot be shown here.');
		font.url && watcher.observe(text);
		return el('div', { class: 'aio-font-row' },
			el('button', { type: 'button', class: 'aio-app aio-font', onclick: () => choose(font), 'aria-current': isChosen && 'true' },
				el('span', { class: 'aio-font-name' }, el('strong', {}, font.name), ' ',
					el('span', { class: 'description' }, isOwn ? `${KINDS.own}, ${formatSize(font.size)}` : KINDS[font.category] ?? ''),
					isChosen && el('span', { class: 'aio-mark' }, 'Chosen'), !font.latin && el('span', { class: 'aio-mark' }, 'No Latin letters')),
				text),
			isOwn && removeButton(font));
	}

	function removeButton(font) {
		const node = signButton('✕', `Delete ${font.name}`, event => run(event.target, async () => {
			if (await ask('Delete this font?', `"${font.name}" is deleted from this site.`, 'Delete', { danger: true })) {
				Object.assign(fonts, await api('DELETE', `/admin/fonts/${font.id}`));
				if (picked?.id === font.id) {
					picked = null;
					onPick(null);
				}
				draw();
				toast('Deleted');
			}
		}));
		if (font.id === saved) {
			node.disabled = true;
			node.title = 'Visitors see this font. Choose another one and save first.';
		}
		return node;
	}
}

/** The window for an own font. */
function importFont(api, most, all, onDone) {
	let name = '';
	const files = {};
	const nameField = textField('Name', '', text => { name = text; }, { name: 'name', help: 'Only you see it.' });
	const input = nameField.querySelector('input');
	const file = (part, label, help) => {
		const control = el('input', { type: 'file', accept: '.woff2,.woff,.ttf,.otf' });
		control.addEventListener('change', () => {
			files[part] = control.files[0];
			if (part === 'regular' && !name) {
				input.value = files.regular ? nameOf(files.regular.name) : '';
			}
		});
		return field(label, control, { name: part, help });
	};
	openPanel({
		title: 'Import a font', saveLabel: 'Import',
		body: el('div', {},
			file('regular', 'Normal', `A WOFF2, WOFF, TTF or OTF file with at most ${formatSize(most)}. WOFF2 is the smallest, so the page loads faster.`),
			file('bold', 'Bold', 'Not needed. Without it, browsers make the bold texts themselves, or use the normal file if it has all weights.'),
			nameField,
			el('p', { class: 'description' }, 'Only import fonts whose license allows using them on a website.')),
		onSave: async () => {
			const body = new FormData();
			body.append('name', input.value.trim());
			for (const [part, one] of Object.entries(files)) {
				if (one) {
					await check(one, part);
					body.append(part, one);
				}
			}
			const twin = all().find(font => sameName(font.name) === sameName(input.value));
			if (twin && !await ask('This name is taken', `${twin.category === 'own' ? `You already imported a font with the name "${twin.name}".` : `The font "${twin.name}" is in the list already.`} With this one, there are two with the same name.`, 'Import anyway')) {
				throw Object.assign(new Error('This name is taken.'), { field: 'name' });
			}
			if (!files.bold && await hasEveryWeight(await files.regular?.arrayBuffer() ?? new ArrayBuffer(0)).catch(() => false)) {
				body.append('every_weight', '1');
			}
			onDone(await api('POST', '/admin/fonts', body));
		},
	});

	async function check(one, part) {
		const problem = one.size > most ? `This file is too large. The most is ${formatSize(most)}.`
			: await new FontFace('aio-check', await one.arrayBuffer()).load().then(() => '', () => 'This is not a font that browsers can use. It has to be a WOFF2, WOFF, TTF or OTF file.');
		if (problem) {
			throw Object.assign(new Error(problem), { field: part });
		}
	}
}
