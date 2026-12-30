/** Settings, traffic and stored files. */
import { el } from '#aio/browser';
import { formatSize } from '#aio/download';
import { CHOICE, choiceTexts } from '#aio/help';
import { GROUPS, ownTexts, TEXTS } from '#aio/texts';
import { fontView, isFetched, showFont, watchFetch } from '#aio-admin/fonts';
import { ask, button, checkField, clearFields, markField, run, selectField, signButton, textField, toast } from '#aio-admin/ui';

const MONTH = new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const TIME = new Intl.DateTimeFormat('en', { hour: '2-digit', minute: '2-digit', hour12: false });
const large = bytes => (bytes < 1024 ** 3 ? formatSize(bytes) : `${(bytes / 1024 ** 3).toFixed(1)} GB`);

/** The version of the plugin, and the way to the next one. */
function versionView({ version, newest, local, update, look }) {
	const isOld = newest !== '' && newest !== version;
	const link = (text, href, primary) => el('a', { class: `button${primary ? ' button-primary' : ''}`, href }, text);
	const text = local ? 'This is the local site. It uses the files of the repository, so get the newest ones there with "git pull".'
		: isOld ? `Version ${newest} is available.${update ? ' All consoles, users and settings stay.' : ' A WordPress administrator can update it.'}`
			: newest ? 'This is the newest version.' : 'Not known yet if there is a newer one.';
	return [
		el('h2', {}, `Version ${version}`),
		el('p', {}, text),
		!local && update && el('div', { class: 'aio-toolbar' }, isOld && link(`Update to ${newest}`, update, true), link('Look for updates', look)),
	];
}

/** How many lookups GitHub still allows. */
function lookupsText({ limit, remaining, reset, paused }) {
	const at = seconds => TIME.format(new Date(seconds * 1000));
	const count = number => number.toLocaleString('en');
	return paused ? `GitHub's limit is reached. The next lookup is at ${at(paused)}. Until then, visitors get stored files that were checked in the last 8 hours.`
		: limit ? `GitHub allows ${count(remaining)} more lookups until ${at(reset)}, of ${count(limit)} an hour.`
			: 'GitHub was not asked in the last hour.';
}

/** The same for one of the saved tokens. */
function tokenText({ limit, remaining, reset, paused, refused }) {
	const at = seconds => TIME.format(new Date(seconds * 1000));
	return refused ? 'GitHub refuses it. It has probably ended, so make a new one.'
		: paused ? `Used up until ${at(paused)}.`
			: limit ? `${remaining.toLocaleString('en')} of ${limit.toLocaleString('en')} lookups left until ${at(reset)}.`
				: 'Not used in the last hour.';
}

/** What went through this server, in total and per download. */
function trafficView({ months, downloads }) {
	const table = (head, rows) => el('table', { class: 'widefat striped' }, el('thead', {}, el('tr', {}, head.map(text => el('th', {}, text)))), el('tbody', {}, rows.map(row => el('tr', {}, row.map(text => el('td', {}, text))))));
	return [
		el('h2', {}, 'Traffic'),
		el('p', {}, 'Only files that go through this server are counted. Everything that comes directly from its host costs no traffic here. The pages of the website itself are not counted.'),
		...(months.length ? [
			table(['Month', 'Sent to visitors', 'Fetched from hosts', 'Files sent'], months.map(({ month, sent, fetched, files }) => [MONTH.format(new Date(`${month}-01T00:00:00Z`)), large(sent), large(fetched), String(files)])),
			el('h3', {}, 'This month, per download'),
			downloads.length ? table(['Download', 'Sent to visitors', 'Fetched from hosts', 'Files sent'], downloads.map(({ name, sent, fetched, files }) => [name, large(sent), large(fetched), String(files)])) : el('p', {}, 'Nothing yet.'),
		] : [el('p', {}, 'Nothing yet.')]),
	];
}

export async function settingsView(app) {
	const content = el('div', {});
	const [consoles, now] = await Promise.all([app.api('GET', '/admin/consoles'), app.api('GET', '/admin/settings')]);
	let typed = {}; // What is not saved yet. Buttons that do something else leave it alone.
	let typedChoice = {};
	let typedTexts = {};
	let pickedFont = null;
	const open = new Set(); // Groups of texts.
	let newTokens = [''];
	app.unsaved = () => newTokens.some(token => token.trim()) || pickedFont !== null || Object.keys({ ...typed, ...typedChoice, ...typedTexts }).length > 0;
	draw(now);
	return content;

	function draw(settings) {
		app.config.pageUrl = settings.page_url;
		const value = key => typed[key] ?? settings[key];
		const set = key => entered => { typed[key] = entered; };
		const choice = { ...choiceTexts(settings.choice_help), ...typedChoice };
		const choiceField = (key, label, options) => textField(label, choice[key], text => { choice[key] = typedChoice[key] = text; }, { name: `choice_help.${key}`, ...options });
		const texts = { ...TEXTS, ...settings.texts, ...typedTexts };
		const saveAll = event => run(event.target, async () => {
			toast('');
			const stopWatching = watchFetch(app.api, pickedFont);
			const choiceHelp = Object.fromEntries(Object.entries(choice).map(([key, text]) => [key, text.trim() === CHOICE[key] ? '' : text]));
			clearFields(content);
			const saved = await app.api('POST', '/admin/settings', { ...typed, ...(pickedFont && { font: pickedFont.id }), choice_help: choiceHelp, texts: ownTexts(texts), add_tokens: newTokens })
				.catch(error => {
					toast('');
					if (!markField(content, error.field, error.message)) {
						throw error;
					}
				})
				.finally(stopWatching);
			if (!saved) {
				return;
			}
			typed = {};
			typedChoice = {};
			typedTexts = {};
			const wasFetched = isFetched(pickedFont);
			pickedFont = null;
			newTokens = [''];
			draw(saved);
			showFont(saved.fonts);
			toast('Saved', wasFetched ? { progress: 1 } : {});
		});
		const saved = settings.github.filter(({ id }) => id);
		const removeToken = id => event => run(event.target, async () => {
			toast('');
			draw(await app.api('POST', '/admin/settings', { remove_token: id }));
			toast('Token removed');
			content.querySelector('.aio-tokens input').focus();
		});
		content.replaceChildren(
			el('div', { class: 'aio-settings' },
				selectField('Download page', String(value('page_id')), [['0', 'Not chosen yet'], ...settings.pages.map(({ id, title }) => [String(id), title])],
					id => { typed.page_id = Number(id); }, { help: 'The page with the shortcode [aio_downloader]. Used for the test page and for preset links.' }),
				fontView(app.api, settings, pickedFont, font => { pickedFont = font; draw(settings); content.querySelector('[data-field="font"]').focus(); }),
				tokenFields(saved.length > 0),
				...(saved.length ? saved.map(one => el('div', { class: 'aio-row aio-token' },
					el('span', { class: 'aio-row-name' }, `Token …${one.end}`),
					el('span', { class: 'aio-row-source' }, tokenText(one)),
					signButton('✕', `Remove token …${one.end}`, removeToken(one.id)))) : [el('p', { class: 'aio-lookups' }, lookupsText(settings.github[0]))]),
				saved.length > 0 && saved.every(({ paused, refused }) => paused || refused) && el('p', { class: 'aio-lookups' }, 'No token works at the moment. Until then, visitors get stored files that were checked in the last 8 hours.'),
				textField('Largest file in MB', value('max_mb'), set('max_mb'), { type: 'number', help: 'Larger files are not sent through this site.' }),
				textField('Files sent at once', value('proxy_slots'), set('proxy_slots'), { type: 'number', help: 'For all visitors together, at most 50. Each one keeps a PHP process of this server busy, and if none is left, the whole website stops until a download is finished. Use about half of the PHP processes your server allows, or 2 if you do not know that number.' }),
				textField('Seconds between two zips of one visitor', value('zip_wait'), set('zip_wait'), { type: 'number', help: 'Protects the traffic of this server. 0 switches it off. People who share an internet connection count as one visitor.' }),
				textField('Largest total of stored files in MB', value('cache_mb'), set('cache_mb'), { type: 'number', help: 'If there is more, the oldest stored files are deleted.' }),
				checkField('Delete everything when the plugin is deleted', value('delete_data'), set('delete_data'), { help: 'All consoles, their history, the settings and the AIO accounts. Normally they are kept.' }),
				el('h2', {}, 'Tutorial for choosing a console'),
				el('p', {}, 'Visitors see it when they click "I\'m lost" before they chose a console, so only if there are two or more. It has these two steps. Empty a field to get the built-in text back.'),
				choiceField('title', 'Step 1 of 2: title'),
				choiceField('text', 'Step 1 of 2: text', { area: 3 }),
				choiceField('endTitle', 'Step 2 of 2: title'),
				choiceField('endText', 'Step 2 of 2: text', { area: 3 }),
				el('h2', {}, 'Texts on the page'),
				el('p', {}, 'Every text and button of the download page that is the same for all consoles, except the reasons of errors and the log. Empty a field to get the built-in text back. A word in braces, such as {count}, becomes the real value. The texts of one console are on its own page.'),
				Object.entries(GROUPS).map(([group, keys]) => el('details', { class: 'aio-texts', open: open.has(group), ontoggle: event => open[event.target.open ? 'add' : 'delete'](group) },
					el('summary', {}, group),
					Object.entries(keys).map(([key, usual]) => textField(usual, texts[key], text => { typedTexts[key] = texts[key] = text; }, { name: `texts.${key}`, placeholder: usual, area: usual.length > 70 && 2 })))),
				el('p', { class: 'aio-inline' }, button('Save settings', saveAll, { primary: true }), el('span', { class: 'description' }, 'Visitors see this right away.'))),
			el('h2', {}, 'Tutorials of the consoles'),
			el('p', {}, 'Once a console is chosen, "I\'m lost" shows all steps for it. Each console has its own, and you can change every one of them.'),
			el('div', { class: 'aio-toolbar' }, consoles.map(({ slug, name }) => el('a', { class: 'button', href: `#console/${slug}/tutorial` }, `Edit tutorial of ${name}`))),
			...trafficView(settings.traffic),
			el('h2', {}, 'Stored files'),
			el('p', {}, `Files that go through this site are stored on it, so they are fetched only once for all visitors. At the moment: ${formatSize(settings.cache_size)}.`),
			el('div', { class: 'aio-toolbar' }, button('Empty cache', event => run(event.target, async () => {
				if (await ask('Empty the cache?', 'Every file is fetched again when a visitor needs it.', 'Empty cache now')) {
					toast('');
					draw(await app.api('DELETE', '/admin/cache'));
					toast('Emptied');
				}
			}))),
			...versionView(settings.plugin).filter(Boolean));
	}

	/** New tokens. The plus adds one more field, and empty ones are ignored. */
	function tokenFields(hasSaved) {
		const node = el('div', { class: 'aio-tokens' });
		const help = hasSaved ? 'Fill this in to add one more. The next token is used while the one before is used up or has ended.'
			: 'No token is saved. Without one, GitHub allows only 60 lookups an hour for all visitors together. With a token, it allows 5,000.';
		const add = () => {
			newTokens.push('');
			fill();
			[...node.querySelectorAll('input')].at(-1).focus();
		};
		const fill = () => node.replaceChildren(...newTokens.map((token, i) => textField(i ? `GitHub token ${i + 1}` : 'GitHub token', token,
			text => { newTokens[i] = text; }, { type: 'password', name: `add_tokens.${i}`, help: i === 0 && help,
				after: i === newTokens.length - 1 && signButton('+', 'Add another token', add) })));
		fill();
		return node;
	}
}
