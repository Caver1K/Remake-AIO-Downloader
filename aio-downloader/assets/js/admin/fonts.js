/** The font of the download page: a window with all fonts, a search, and own ones. */
import { el, ownAddress } from '#aio/browser';
import { formatSize } from '#aio/download';
import { ask, button, field, notice, openPanel, run, selectField, signButton, textField, toast } from '#aio-admin/ui';

const CATALOGUE = 'https://api.fontsource.org/v1/fonts';
const FILES = 'https://cdn.jsdelivr.net/fontsource/fonts';
const KINDS = { 'sans-serif': 'Sans serif', serif: 'Serif', display: 'Display', handwriting: 'Handwriting', monospace: 'Monospace', own: 'My own' };
const SAMPLE = 'Homebrew apps and games, 100% ready for your SD card';
const SITE = { id: '', name: 'Same as the website', category: '', latin: true, url: '' };
/** So many are added at once while scrolling. */
const STEP = 60;

/** The fonts of the catalogue that have letters. DM Sans is in the plugin already. */
export function fromCatalogue(fonts) {
	return fonts.filter(font => font.id !== 'dm-sans' && KINDS[font.category] && font.subsets?.length && font.weights?.length && font.styles?.length).map(({ id, family, category, subsets, weights, styles, defSubset }) => {
		const latin = subsets.includes('latin');
		const weight = weights.toSorted((a, b) => Math.abs(a - 400) - Math.abs(b - 400) || b - a)[0];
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
		node.textContent = 'The preview could not be loaded.';
	}
}

/**
 * The part in the settings.
 * @param {object} fonts what the server says about them
 * @param {?object} picked the font that is not saved yet
 */
export function fontView(api, { fonts, font: saved }, picked, onPick) {
	const font = picked ?? fonts.current ?? SITE;
	const sample = el('p', { class: 'aio-font-sample' }, SAMPLE);
	dress(sample, font);
	const change = button('Choose font', () => openFonts(api, fonts, { saved, picked }, onPick));
	change.dataset.field = 'font';
	return el('fieldset', { class: 'aio-font-part' },
		el('legend', {}, 'Font'),
		fonts.lost && !picked && notice('The files of the chosen font are gone, so visitors see DM Sans. Choose the font once more to get it back.'),
		el('p', { class: 'aio-inline' }, el('strong', {}, font.name), picked && el('span', { class: 'aio-mark' }, 'Not saved yet'),
			font.visitors && el('span', { class: 'description' }, `${formatSize(font.visitors)} per visitor, only at the first visit`)),
		font.id === '' ? el('p', { class: 'description' }, 'The page has the font of your theme.') : sample,
		el('div', { class: 'aio-field' }, change,
			el('p', { class: 'description' }, 'For the whole download page. A font from the catalogue is copied to this site when you save, so visitors never load anything from another company.')));
}

/** The window with all fonts. */
function openFonts(api, fonts, { saved, picked }, onPick) {
	const filter = { text: '', category: '' };
	let sample = SAMPLE;
	let catalogue = [];
	let rest = [];
	const problem = el('div', {});
	const found = el('p', { class: 'description', role: 'status' }, 'Loading...');
	const list = el('div', { class: 'aio-apps' });
	const more = el('div', { class: 'aio-font-more' });
	const panel = openPanel({
		title: 'Choose font', wide: true, onClose: () => watcher.disconnect(),
		extra: [button('Import a font', () => importFont(api, fonts.most, answer => { Object.assign(fonts, answer); choose(fonts.own.find(({ id }) => id === answer.id)); }))],
		body: el('div', {},
			el('div', { class: 'aio-inline aio-font-filters' },
				textField('Search', '', text => { filter.text = text; draw(); }),
				selectField('Kind', '', [['', 'All'], ...Object.entries(KINDS)], value => { filter.category = value; draw(); }),
				textField('Preview text', '', text => {
					sample = text.trim() || SAMPLE;
					list.querySelectorAll('.aio-font-sample[data-url]').forEach(node => { node.textContent = sample; });
				}, { placeholder: SAMPLE })),
			el('p', { class: 'description' }, 'The previews in this window come straight from fontsource.org and its host jsDelivr. Only you load them, never your visitors.'),
			problem, found, list, more),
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
	draw();
	load();

	async function load() {
		problem.replaceChildren();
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
		draw();
	}

	function choose(font) {
		panel.close();
		onPick(font.id === saved && !fonts.lost ? null : font);
	}

	function draw() {
		const all = [SITE, { ...fonts.builtIn, category: 'sans-serif', latin: true }, ...fonts.own.map(font => ({ ...font, category: 'own', latin: true })), ...catalogue];
		rest = search(all, filter.text, filter.category);
		found.textContent = rest.length ? `${rest.length.toLocaleString('en')} font${rest.length === 1 ? '' : 's'}` : 'No font fits.';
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
					el('span', { class: 'description' }, isOwn ? `${KINDS.own}, ${formatSize(font.size)}` : KINDS[font.category]),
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
function importFont(api, most, onDone) {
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
