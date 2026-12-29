import test from 'node:test';
import assert from 'node:assert/strict';
import { builtInHelp, chapterLink, chapterLines, contentsOf, fill, helpTexts, inLines, nextSteps, ownHelp, ownNext, PARTS, readChapters, STEPS } from '#aio/help';

const app = { id: 'app', sources: { any: {} } };
const tool = { id: 'tool', sources: { windows: {}, mac: {} } };
const file = (to, id = 'app') => ({ to, id });

test('every text of the tutorial has a built-in one', () => {
	for (const slug of ['wii', 'wii-u', 'vwii', 'switch', 'ds']) {
		assert.deepEqual(Object.keys(PARTS).filter(key => !builtInHelp(slug)[key]), []);
	}
});

test('what is in the zip decides about the instructions', () => {
	const of = (...files) => contentsOf(files, [app, tool], 'wii');
	assert.deepEqual(of(file('wad/x'), file('apps/x'), file('PC Tools/x', 'tool')), { folder: 'apps', pcFolders: ['PC Tools'], onlyPc: false });
	assert.deepEqual(of(file('Kit/apps/x')), { folder: 'Kit', pcFolders: [], onlyPc: false });
	assert.deepEqual(of(file('PC Tools/x', 'tool')), { folder: '', pcFolders: ['PC Tools'], onlyPc: true });
	assert.deepEqual(of(file('boot.elf'), file('mixed/a'), file('mixed/b', 'tool')), { folder: 'mixed', pcFolders: [], onlyPc: false });
	const text = made => builtInHelp('wii', made).extract;
	assert.match(text({ folder: 'Kit', zip: 'Mine-1' }), /Right: E:\\Kit\. Wrong: E:\\Mine-1\\Kit\./);
	assert.match(text({ folder: '', zip: 'Mine-1' }), /see the files right away\. Right: E:\\\. Wrong: E:\\Mine-1\./);
	assert.doesNotMatch(text({ system: 'mac' }), /E:|Extract All/);
	assert.equal(helpTexts('wii', { name: 'Wii', help: { extract: 'Mine', backup: '' } }).extract, 'Mine');
});

test('the last step for the Wii is the video of Scott, with timestamps', () => {
	const texts = helpTexts('wii', { name: 'Wii', help: {} });
	assert.match(texts.guideUrl, /^https:\/\/www\.youtube\.com\/watch\?v=j-k9hlklspE$/);
	assert.ok(texts.chapters.length > 5);
	assert.equal(chapterLink(texts.guideUrl, '2:01'), 'https://www.youtube.com/watch?v=j-k9hlklspE&t=121s');
	assert.equal(chapterLink('https://youtu.be/abc?si=x', '1:02:03'), 'https://youtu.be/abc?si=x&t=3723s');
	assert.equal(chapterLink('https://wii.hacks.guide/', '2:01'), null, 'only videos can start at a time');
	assert.equal(helpTexts('ds', { name: 'DS', help: {} }).chapters.length, 0);
});

test('the timestamps of a video never appear with another guide', () => {
	const texts = helpTexts('wii', { name: 'Wii', help: { guideUrl: 'https://wii.hacks.guide/', guideName: '', titles: {} } });
	assert.deepEqual([texts.guideName, texts.chapters, texts.titles.end], ['wii.hacks.guide', [], 'And then?']);
	assert.doesNotMatch(texts.end, /Scott/);
});

test('timestamps as lines, as they are below a video', () => {
	const text = '0:00 Overview\n\n  0:52 - What you need \n1:02:03 End';
	const chapters = [{ time: '0:00', name: 'Overview' }, { time: '0:52', name: 'What you need' }, { time: '1:02:03', name: 'End' }];
	assert.deepEqual(readChapters(text), chapters);
	assert.deepEqual(readChapters(chapterLines(chapters)), chapters);
	assert.deepEqual(readChapters(' \n'), []);
	assert.throws(() => readChapters('0:00 Overview\nTimestamps'), error => error.field === 'help.chapters' && /"Timestamps"/.test(error.message));
});

test('only what differs from the built-in tutorial is saved', () => {
	const data = { name: 'Wii', help: {} };
	const same = helpTexts('wii', data);
	const nothing = ownHelp('wii', data, same);
	assert.deepEqual(Object.values({ ...nothing, titles: 0, hidden: 0, chapters: 0 }).filter(Boolean), []);
	assert.deepEqual([Object.values(nothing.titles).filter(Boolean), nothing.hidden, nothing.chapters], [[], [], []]);

	const other = ownHelp('wii', data, { ...same, guideUrl: 'https://youtu.be/new', titles: { ...same.titles, zip: 'Get it' }, hidden: ['card'] });
	assert.deepEqual([other.guideUrl, other.guideName, other.titles.zip, other.hidden, other.chapters], ['https://youtu.be/new', '', 'Get it', ['card'], []]);
	const again = helpTexts('wii', { name: 'Wii', help: other });
	assert.deepEqual([again.titles.zip, again.titles.about, again.hidden, again.guideName], ['Get it', STEPS.about, ['card'], 'youtu.be']);
});

test('a newer video of Scott keeps the title and text, but not the timestamps of the old one', () => {
	const data = { name: 'Wii', help: {} };
	const same = helpTexts('wii', data);
	const next = ownHelp('wii', data, { ...same, guideUrl: 'https://youtu.be/next' });
	const shown = helpTexts('wii', { name: 'Wii', help: next });
	assert.deepEqual([shown.titles.end, shown.end, shown.chapters], [same.titles.end, same.end, []]);
	const back = ownHelp('wii', { name: 'Wii', help: next }, { ...shown, guideUrl: '' });
	assert.deepEqual([back.titles.end, back.end, back.guideUrl, back.guideName], ['', '', '', '']);
});

test('from an own guide back to the usual one, its text comes back too', () => {
	const data = { name: 'Wii', help: { guideUrl: 'https://wii.hacks.guide/' } };
	const back = ownHelp('wii', data, { ...helpTexts('wii', data), guideUrl: '' });
	assert.equal(helpTexts('wii', { name: 'Wii', help: back }).titles.end, 'Follow Scott\'s guide');
	const named = { name: 'Wii', help: { guideUrl: 'https://x.example/', guideName: 'My guide' } };
	assert.equal(ownHelp('wii', named, { ...helpTexts('wii', named), guideUrl: '' }).guideName, '', 'the name belongs to the link');
});

test('"What now?": the built-in steps, own texts and own steps', () => {
	const data = { name: 'Wii', help: {} };
	const usual = nextSteps('wii', data);
	assert.equal(usual.title, 'What now?');
	assert.deepEqual(usual.steps.map(({ kind }) => kind), ['extract', 'extractPc', 'programs', 'eject', 'guide'], 'the PC needs the card for the programs');
	assert.doesNotMatch(usual.steps[0].text, /eject/i, 'that is the next step');
	assert.doesNotMatch(JSON.stringify(usual), /backup/i);
	assert.deepEqual(ownNext('wii', data, usual), { title: '', steps: [] }, 'nothing of its own');

	const [extract, ...rest] = usual.steps;
	const own = { kind: 'own', when: 'zip', show: true, title: 'Plug it in', text: 'Into {folder}' };
	const next = ownNext('wii', data, { title: 'Done!', steps: [own, { ...rest[3], show: false }, extract, ...rest.slice(0, 3)] });
	assert.deepEqual(next.steps.map(({ title, text }) => title + text), ['Plug it inInto {folder}', '', '', '', '', '']);
	const again = nextSteps('wii', { ...data, help: { next } }, { folder: 'apps', zip: 'My-1' });
	assert.deepEqual([again.title, again.steps.map(({ kind, show }) => [kind, show])], ['Done!', [['own', true], ['guide', false], ['extract', true], ['extractPc', true], ['programs', true], ['eject', true]]]);
	assert.match(inLines(again.steps[2].text), /right away\.\nRight: .*\nWrong: /);
	assert.match(again.steps[2].text, /Right: E:\\apps\. Wrong: E:\\My-1\\apps\./);

	const older = nextSteps('wii', { ...data, help: { next: { title: '', steps: [{ kind: 'guide', show: true, title: 'Mine', text: '' }, { kind: 'gone' }] } } });
	assert.deepEqual(older.steps.map(({ kind, title }) => (kind === 'guide' ? title : kind)), ['Mine', 'extract', 'extractPc', 'programs', 'eject']);
});

test('"What now?" says what fits the zip, and keeps the own text of the tutorial', () => {
	const extract = (help, made) => nextSteps('wii', { name: 'Wii', help }, made).steps.find(({ kind }) => kind === 'extract').text;
	assert.match(extract({}, { folder: '', zip: 'Mine-1' }), /see the files right away/);
	assert.match(extract({}), /\{folder\}/);
	assert.equal(extract({ extract: 'Open {zip}' }, { folder: 'apps', zip: 'A' }), 'Open {zip}');
	assert.equal(fill('Open {zip}, {other}', { zip: 'A $& B' }), 'Open A $& B, {other}');
});
