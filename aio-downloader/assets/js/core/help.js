/** The built-in texts of the "I'm lost" tutorial. Every console can have its own, see "Edit tutorial" in the panel. */
import { isForPc, isUrl } from '#aio/sources';

/** The usual folder of each console on its SD card. */
export const FOLDERS = { wii: 'apps', 'wii-u': 'wiiu', vwii: 'apps', switch: 'switch' };
const GUIDES = {
	wii: {
		name: 'How to Mod your Wii in 2026! by FunkyScott47', url: 'https://www.youtube.com/watch?v=j-k9hlklspE',
		title: 'Follow Scott\'s guide',
		text: 'In this video, Scott shows every step on the console itself. Click a time to start the video there.',
		chapters: [
			['0:00', 'Overview'],
			['0:52', 'What you need'],
			['2:01', 'Google Doc'],
			['2:29', 'Formatting the SD card or USB drive'],
			['4:47', 'Getting the Homebrew Channel'],
			['5:03', 'With internet (str2hax)'],
			['7:47', 'Without internet (Wilbrand)'],
			['10:26', 'HackMii Installer (Homebrew Channel and BootMii)'],
			['11:15', 'Backing up the NAND with BootMii'],
		].map(([time, name]) => ({ time, name })),
	},
	'wii-u': {
		name: 'Wii U Hacks Guide', url: 'https://wiiu.hacks.guide/',
		text: 'The guide explains every step on the console itself. Do not name the SD card "wiiu", because homebrew can have problems with that.',
	},
	vwii: {
		name: 'Wii Hacks Guide for the vWii', url: 'https://wii.hacks.guide/vwii-homebrew-channel',
		text: 'Your Wii U needs Aroma first. If it does not have it yet, follow the guide on wiiu.hacks.guide before this one. Never install WAD files made for a normal Wii on the vWii, and none for the vWii on a normal Wii. That can break the console.',
	},
	switch: { name: 'Switch Hacks Guide', url: 'https://switch.hacks.guide/' },
};

/** The steps of the tutorial in their order, with their built-in titles. */
export const STEPS = {
	about: 'What is this page?',
	model: 'Your model',
	presets: 'Presets',
	downloads: 'Downloads',
	system: 'Your PC',
	zip: 'Download ZIP',
	card: 'Write to SD card',
	extract: 'Extract the zip',
	end: 'And then?',
};

/** The tutorial where visitors choose their console. Changed in the settings. */
export const CHOICE = {
	title: 'Which console do you have?',
	text: 'First choose your console. Each one has its own downloads.',
	endTitle: 'And then?',
	endText: 'Click your console. You then see everything there is for it, tick what you want, and get it as one zip for your SD card. If you need help there, click "I\'m lost" again.',
};
export const choiceTexts = own => Object.fromEntries(Object.entries(CHOICE).map(([key, text]) => [key, own?.[key] || text]));

/** Every text that can be changed. The panel shows these names. */
export const PARTS = { ...STEPS, backup: 'Before files are written to an SD card that is not empty' };

/**
 * The steps of "What now?", which visitors see when their zip is ready, with their built-in texts.
 * `shown` tells editors when that is. In every text, {zip}, {folder} and {folders} become the real names.
 */
export const NEXT = {
	extract: { title: 'Extract the zip', shown: 'After "Download ZIP", and after "Write to SD card" if some files came as a zip.' },
	extractPc: { title: 'Extract the zip on your PC', text: 'It has only programs for your PC, so it does not belong on the SD card. Start the programs on your PC.', shown: 'After "Download ZIP", if the zip has only programs for the PC.' },
	programs: { title: 'Programs for your PC', text: 'Only for your PC, not for the console: {folders}. Copy this to your PC and start the programs there, never from the SD card.', shown: 'If the zip also has programs for the PC.' },
	eject: { title: 'Eject the SD card', text: 'Eject it on your PC and put it into your console.', shown: 'If something is for the console.' },
	guide: { title: 'Follow the guide', text: '', shown: 'If the tutorial has a link to a guide. The link is always at the end of this step.' },
};
/** In "What now?" this is a step of its own. */
const EJECT = ' Then eject the card and put it into your console.';
export const NEXT_TITLE = 'What now?';

/** Puts real names in place of {zip} and the like. */
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (all, name) => values[name] ?? all);

/** An example of what is right and wrong is easier to compare on lines of its own. */
export const inLines = text => text.replace(/ (?=(?:Right|Wrong): )/g, '\n');

/**
 * "What now?" of one console: its own steps and texts where it has some, otherwise the built-in ones.
 * @param {object} [made] see contentsOf(). Without it, the built-in texts have {zip} and {folder} in them.
 * @returns {{title: string, steps: {kind: string, when: string, show: boolean, title: string, text: string}[]}}
 */
export function nextSteps(slug, data, made = {}) {
	const { title = '', steps = [] } = data.help?.next ?? {};
	const { extract } = helpTexts(slug, data, { folder: '{folder}', zip: '{zip}', ...made });
	const known = steps.filter(({ kind }) => kind === 'own' || NEXT[kind]);
	const all = [...known, ...Object.keys(NEXT).filter(kind => !known.some(step => step.kind === kind)).map(kind => ({ kind }))];
	return {
		title: title || NEXT_TITLE,
		steps: all.map(({ kind, when = '', show = true, title, text }) => ({
			kind, when, show, title: title || NEXT[kind]?.title || '', text: text || (kind === 'extract' ? extract.replace(EJECT, '') : NEXT[kind]?.text) || '',
		})),
	};
}

/** What has to be saved: only what differs from the built-in steps. */
export function ownNext(slug, data, { title, steps }) {
	const usual = nextSteps(slug, { ...data, help: { ...data.help, next: undefined } }).steps;
	const own = steps.map(step => {
		const builtIn = usual.find(({ kind }) => kind === step.kind);
		const text = key => (step[key].trim() === builtIn?.[key] ? '' : step[key].trim());
		return { kind: step.kind, when: step.when, show: step.show, title: text('title'), text: text('text') };
	});
	const isUsual = own.length === usual.length && own.every((step, i) => step.kind === usual[i].kind && step.show && !step.title && !step.text);
	return { title: title.trim() === NEXT_TITLE ? '' : title.trim(), steps: isUsual ? [] : own };
}

/**
 * @param {{folder?: string, zip?: string, system?: string}} made what is really in the zip, once there is one.
 *   folder: its first folder for the console, "" if there is none
 * @param {string} guideUrl if the console has its own guide
 */
export function builtInHelp(slug, { folder = FOLDERS[slug] ?? 'apps', zip = 'name-of-the-zip', system = 'windows' } = {}, guideUrl = '') {
	const usual = GUIDES[slug] ?? { name: '', url: '' };
	// What is said about the usual guide does not fit another one.
	const guide = guideUrl && guideUrl !== usual.url ? { name: guideUrl.replace(/^https:\/\/([^/?#]+).*/i, '$1'), url: guideUrl } : usual;
	const there = folder ? `you have to see the folder "${folder}" right away` : 'you have to see the files right away';
	return {
		about: 'This page puts free apps for your console, called homebrew, into one zip file. You need a PC and an SD card. Choose the apps, download the zip, put its contents on the SD card, and then follow the guide. It works best on a PC, because the files have to go onto the SD card.',
		model: 'There is more than one model of this console. Choose yours first, and you only see what works on it.',
		system: 'Some downloads are programs for your PC. This says which kind of PC you have. It was guessed for you, so change it only if it is wrong.',
		presets: 'Not sure what you need? Close this tutorial afterwards and click a preset here. It ticks everything that belongs together, so one click is enough. You can still change every tick.',
		downloads: 'Everything with a tick goes into your zip. Below each name you can read what it does. "Writes to system memory" means that the app can change the console itself, so read the guide before you use it.',
		zip: 'This button puts everything you ticked into one zip file and saves it on your PC, usually in the folder "Downloads". Once something is ticked, its size is shown here too. Keep this page open until it is finished.',
		backup: 'Make a backup before you go on. Copy everything that is already on your SD card to your PC first. The card has to be formatted as FAT32. Most cards of up to 32 GB already are. Formatting deletes everything on the card. Before you use an app that writes to system memory, also make a backup of the console itself. The guide shows how.',
		card: 'This writes the files straight to your SD card, without a zip. Put the card into your PC first, click here, and choose the card itself, not a folder on it.',
		extract: system === 'windows'
			? `Put the SD card into your PC. Right-click the zip and choose "Extract All". Click "Browse", choose the SD card itself, and click "Extract". Then open the card: ${there}. Right: E:\\${folder}. Wrong: E:\\${zip}${folder && '\\'}${folder}. Your card may have another letter than E.${EJECT}`
			: `Put the SD card into your PC. Open the zip and copy everything in it straight onto the card. Then open the card: ${there}, not inside another folder.${EJECT}`,
		end: guide.text ?? (guide.url ? 'The guide explains every step on the console itself:' : 'Put the SD card into your console. You are done here.'),
		guideName: guide.name,
		guideUrl: guide.url,
		titles: { ...STEPS, end: guide.title ?? STEPS.end },
		hidden: [],
		chapters: guide.chapters ?? [],
	};
}

/**
 * What the finished zip has for the console, and what only for the PC.
 * @param {{to: string, id: string}[]} files
 * @returns {{folder: string, pcFolders: string[], onlyPc: boolean}}
 */
export function contentsOf(files, items, slug) {
	const forPc = new Set(items.filter(isForPc).map(({ id }) => id));
	const folders = new Map(); // name -> is everything in it for the PC?
	for (const { to, id } of files) {
		const name = to.includes('/') ? to.split('/')[0] : '';
		folders.set(name, (folders.get(name) ?? true) && forPc.has(id));
	}
	const names = pc => [...folders].filter(([name, all]) => name && all === pc).map(([name]) => name);
	const usual = names(false).find(name => name.toLowerCase() === FOLDERS[slug]);
	return { folder: usual ?? names(false)[0] ?? '', pcFolders: names(true), onlyPc: [...folders.values()].every(Boolean) };
}

/** The texts of one console: its own where it has some, otherwise the built-in ones. */
export function helpTexts(slug, { help = {} }, made) {
	const texts = builtInHelp(slug, made, help.guideUrl);
	const own = values => Object.fromEntries(Object.entries(values ?? {}).filter(([, value]) => value?.length));
	return { ...texts, ...own(help), titles: { ...texts.titles, ...own(help.titles) } };
}

/** What has to be saved: a text that is the built-in one becomes empty, so it can still get better with an update. */
export function ownHelp(slug, data, values) {
	const now = builtInHelp(slug, {}, values.guideUrl.trim());
	const before = builtInHelp(slug, {}, data.help?.guideUrl);
	const usual = [builtInHelp(slug), before, now];
	// The words about the usual guide stay if only the link changes, because the next guide is often from the same person.
	const fitting = data.help?.guideUrl ? [before, now] : [now];
	const isGone = data.help?.guideUrl && !values.guideUrl.trim() && values.guideName === helpTexts(slug, data).guideName; // The name of a link that was taken out.
	const own = (text, builtIn, from = fitting) => (from.some(texts => builtIn(texts) === text.trim()) ? '' : text.trim());
	return {
		...Object.fromEntries(Object.keys(PARTS).map(key => [key, own(values[key], texts => texts[key])])),
		guideName: isGone ? '' : own(values.guideName, texts => texts.guideName, usual), // This and the timestamps never fit another link.
		guideUrl: values.guideUrl.trim() === usual[0].guideUrl ? '' : values.guideUrl.trim(),
		titles: Object.fromEntries(Object.keys(STEPS).map(key => [key, own(values.titles[key], texts => texts.titles[key])])),
		hidden: values.hidden,
		chapters: usual.some(({ chapters }) => chapterLines(chapters) === chapterLines(values.chapters)) ? [] : values.chapters,
	};
}

// Timestamps of a video --------------------------------------------------------

export const chapterLines = chapters => chapters.map(({ time, name }) => `${time} ${name}`).join('\n');

/** Reads "2:05 What you need", one in each line, as it stands below a video. */
export function readChapters(text) {
	return text.split('\n').map(line => line.trim()).filter(Boolean).map(line => {
		const [, time, name] = line.match(/^(\d{1,2}(?::[0-5]\d){1,2})[\s:|–—-]+(\S.*)$/) ?? [];
		if (!time) {
			throw Object.assign(new Error(`Each line needs a time and a text, for example "2:05 What you need". This one is different: "${line}"`), { field: 'help.chapters' });
		}
		return { time, name };
	});
}

/** The address that starts the video at a time, or null if it is not a video on YouTube. */
export function chapterLink(guideUrl, time) {
	const url = isUrl(guideUrl) ? new URL(guideUrl) : null;
	if (!url || !/^((www|m)\.)?youtube\.com$|^youtu\.be$/.test(url.hostname)) {
		return null;
	}
	url.searchParams.set('t', `${time.split(':').reduce((sum, part) => sum * 60 + Number(part), 0)}s`);
	return url.href;
}
