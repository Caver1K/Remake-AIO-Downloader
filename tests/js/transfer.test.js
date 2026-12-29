import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile as readText } from 'node:fs/promises';
import { helpTexts } from '#aio/help';
import { losses, merge, missingIn, partsOf, pick, readFile, SETTINGS, stateOf } from '#aio-admin/transfer';

const item = (id, more = {}) => ({ id, name: id.toUpperCase(), section: 'main', models: [], ...more });
const preset = (id, items) => ({ id, name: id.toUpperCase(), items });
const wii = () => ({
	name: 'Wii', description: 'Not for a Wii U', icon: 'https://x/i.png', visible: true, zipName: 'Wii-AIO', sdCard: true, shopBrowser: true, shopTitle: 'More', shopUrl: 'https://x/api', shopProxy: true,
	help: { about: 'Mine' }, models: [{ id: 'old', name: 'Old' }, { id: 'new', name: 'New' }],
	sections: [{ id: 'main', name: 'Main' }, { id: 'pc', name: 'PC tools' }, { id: 'empty', name: 'Empty' }],
	presets: [preset('std', ['a', 'b']), preset('small', ['a'])],
	items: [item('a'), item('b', { models: ['new'] }), item('c', { section: 'pc' })],
});
const entry = (data = wii(), slug = 'wii') => ({ slug, name: data.name, data, needs: {} });
const all = data => new Set(partsOf(entry(data)).flatMap(group => group.parts.map(({ key }) => key)));
const target = () => ({
	name: 'Mine', description: '', icon: '', visible: false, zipName: 'Mine', sdCard: false, shopBrowser: false, shopTitle: '', shopUrl: '', shopProxy: false, help: { about: '' }, models: [],
	sections: [{ id: 'first', name: 'First' }, { id: 'tools', name: 'pc TOOLS' }], presets: [preset('std', ['x'])],
	items: [item('x', { section: 'first' }), item('a', { section: 'first', name: 'My A' })],
});
const ids = list => list.map(({ id }) => id);

test('everything that can be ticked', () => {
	assert.deepEqual(partsOf(entry()).map(({ label, parts }) => [label, parts.length]), [['Settings', 12], ['Tutorial', 1], ['Presets', 2], ['Downloads', 3]]);
	assert.deepEqual([...all()].filter(key => key.startsWith('settings.')), Object.keys(SETTINGS).map(key => `settings.${key}`));
	assert.deepEqual(partsOf(entry()).at(-1).parts.map(({ label, detail }) => [label, detail]), [['A', 'Main'], ['B', 'Main'], ['C', 'PC tools']]);
});

test('an export holds what is ticked, and what those downloads need', () => {
	const one = pick(entry(), new Set(['items.b', 'items.c', 'presets.small', 'settings.sdCard']));
	assert.deepEqual(Object.keys(one.data).sort(), ['items', 'presets', 'sdCard']);
	assert.deepEqual([one.slug, one.name, ids(one.data.items), ids(one.data.presets)], ['wii', 'Wii', ['b', 'c'], ['small']]);
	assert.deepEqual(one.needs, { sections: [{ id: 'main', name: 'Main' }, { id: 'pc', name: 'PC tools' }], models: [{ id: 'new', name: 'New' }] });
	assert.deepEqual(pick(entry(), all()).data, wii(), 'with every tick it is the whole console');
	assert.equal(pick(entry(), new Set()), null, 'without a tick it is not in the file');
});

test('files: new ones, those of older versions, and others', () => {
	const file = data => JSON.stringify(data);
	const old = readFile(file({ aio: 1, consoles: [{ slug: 'wii', data: wii() }] }));
	assert.deepEqual([old[0].slug, old[0].name, old[0].data], ['wii', 'Wii', wii()]);
	const part = pick(entry(), new Set(['items.a']));
	assert.deepEqual(readFile(file({ aio: 2, consoles: [part] })), [part]);
	for (const bad of ['nonsense', '[]', 'null', '{}', file({ consoles: [] }), file({ consoles: [null] }), file({ consoles: [{ slug: 'wii' }] }), file({ consoles: [{ slug: 'W i', data: {} }] })]) {
		assert.throws(() => readFile(bad), /not an export file/, bad);
	}
	const odd = readFile(file({ consoles: [{ slug: 'wii', data: { name: 5, items: [null, 3, { id: 7 }, { id: 'ok' }], presets: 'x', sections: [{}], help: [] } }] }))[0];
	assert.deepEqual([odd.name, ids(odd.data.items), odd.data.items[0].name, odd.data.presets, odd.data.sections, 'help' in odd.data, 'name' in odd.data], ['wii', ['ok'], 'ok', [], [], false, false]);
	assert.throws(() => readFile(file({ aio: 3, consoles: [{ slug: 'wii', data: wii() }] })), /newer version/);
});

test('adding to a console changes only what is ticked', () => {
	const before = target();
	const to = merge('mine', before, entry(), new Set(['items.a', 'items.c', 'presets.std']));
	assert.deepEqual(before, target(), 'the given one stays as it is');
	assert.deepEqual([to.name, to.zipName, to.sdCard, to.help], ['Mine', 'Mine', false, { about: '' }]);
	assert.deepEqual(to.items.map(({ id, name, section }) => [id, name, section]), [['x', 'X', 'first'], ['a', 'A', 'main'], ['c', 'C', 'tools']]);
	assert.deepEqual(to.sections, [{ id: 'first', name: 'First' }, { id: 'tools', name: 'pc TOOLS' }, { id: 'main', name: 'Main' }], 'a section with the same name is used');
	assert.deepEqual([to.models, to.presets], [[], [preset('std', ['a', 'b'])]]);
	assert.deepEqual(merge('mine', target(), entry(), new Set(['items.b'])).models, [{ id: 'new', name: 'New' }]);
	assert.deepEqual(merge('mine', target(), entry(), new Set()), target());
});

test('every setting on its own', () => {
	for (const key of ['name', 'icon', 'visible', 'zipName', 'sdCard', 'shopBrowser', 'shopTitle', 'shopUrl', 'shopProxy']) {
		assert.deepEqual(merge('mine', target(), entry(), new Set([`settings.${key}`])), { ...target(), [key]: wii()[key] }, key);
	}
	const sections = merge('mine', target(), entry(), new Set(['settings.sections'])).sections;
	assert.deepEqual(sections.map(({ id, name }) => `${id}:${name}`), ['main:Main', 'tools:PC tools', 'empty:Empty', 'first:First']);
	assert.deepEqual(merge('mine', target(), entry(), new Set(['settings.models'])).models, wii().models);
});

test('replacing: only what is ticked is in it afterwards', () => {
	const whole = merge('mine', target(), entry(), all(), true);
	assert.deepEqual({ ...whole, help: 0 }, { ...wii(), help: 0 });
	const part = merge('mine', target(), entry(), new Set(['items.c']), true);
	assert.deepEqual([part.name, ids(part.items), part.presets, ids(part.sections)], ['Mine', ['c'], [], ['first', 'tools']]);
});

test('a new console', () => {
	assert.deepEqual({ ...merge('wii', null, entry(), all()), help: 0 }, { ...wii(), help: 0 });
	const part = merge('copy', null, entry(), new Set(['items.a']));
	assert.deepEqual([part.name, part.zipName, ids(part.items), ids(part.sections), part.presets], ['Wii', 'Wii-AIO', ['a'], ['main'], []]);
	assert.equal(merge('copy', null, entry(), new Set(['settings.icon'])).sections.length, 1, 'there is always a section for downloads');
});

test('what replacing costs', () => {
	const now = { ...target(), presets: [], items: [item('x', { section: 'first', name: 'Another X' }), item('new')] };
	assert.deepEqual(losses(target(), now), { gone: ['My A', 'STD'], changed: ['X'] });
	assert.deepEqual(losses(target(), target()), { gone: [], changed: [] });
});

test('a tutorial never names the console it came from', () => {
	const from = { ...wii(), name: 'Game Boy', help: { about: 'Mine' } };
	const to = merge('mine', target(), entry(from, 'zz'), new Set(['help']));
	assert.equal(to.help.about, 'Mine');
	assert.doesNotMatch(JSON.stringify(to.help), /Game Boy/);
});

test('hand-edited files give no script errors', () => {
	const read = (slug, data) => readFile(JSON.stringify({ aio: 1, consoles: [{ slug, data }] }))[0];
	for (const slug of [5, ['wii']]) {
		assert.throws(() => read(slug, wii()), /not an export file/);
	}
	for (const help of [{ guideUrl: 5 }, { guideUrl: ['x'] }, { chapters: 'x' }, { chapters: [null, { time: 1 }] }, { titles: 'x', hidden: 'x', about: {} }]) {
		const odd = read('wii', { ...wii(), help, items: [item('a', { models: 5 }), item('b', { models: 'old' }), item('c', { models: [null, 'old'] })], presets: [preset('p', 5)] });
		const to = merge('other', null, odd, new Set(partsOf(odd).flatMap(({ parts }) => parts.map(({ key }) => key))));
		assert.deepEqual(to.items.map(({ models }) => models), [[], [], ['old']]);
		assert.deepEqual(missingIn(odd, new Set(['presets.p'])), []);
	}
	assert.deepEqual(read('wii', { ...wii(), help: { about: 'Mine', chapters: [{ time: '1:00', name: 'x' }], hidden: ['card'], titles: { zip: 'Get' } } }).data.help, { about: 'Mine', chapters: [{ time: '1:00', name: 'x' }], hidden: ['card'], titles: { zip: 'Get' } });
});

test('the built-in tutorial comes along to another address', () => {
	const from = { ...wii(), help: { about: 'Mine', extract: '' } };
	const to = merge('my-wii', null, entry(from), new Set(['help']));
	const texts = helpTexts('my-wii', to);
	const usual = helpTexts('wii', from);
	for (const key of ['about', 'end', 'guideUrl', 'guideName', 'chapters', 'titles']) {
		assert.deepEqual(texts[key], usual[key], key);
	}
	assert.equal(to.help.extract, '', 'this one is made for each zip');
	assert.deepEqual(merge('wii', target(), entry(from), new Set(['help'])).help, from.help);
});

test('the example in the guide for import files makes consoles', async () => {
	const guide = await readText(new URL('../../docs/making-import-files.md', import.meta.url), 'utf8');
	const entries = readFile(guide.match(/```json\n(.*?)\n```/s)[1]);
	for (const entry of entries) {
		const keys = new Set(partsOf(entry).flatMap(({ parts }) => parts.map(({ key }) => key)));
		assert.deepEqual(missingIn(entry, keys), []);
		const made = merge(entry.slug, null, entry, keys);
		assert.deepEqual([made.name, made.items.length, made.sections], [entry.data.name, 2, entry.data.sections]);
	}
	assert.equal(entries.length, 2);
});

test('files of older versions still have a text about the console, which is gone', () => {
	const old = readFile(JSON.stringify({ aio: 2, consoles: [{ slug: 'wii', data: { ...wii(), help: { about: 'Mine', recognise: 'A slim box' } } }] }))[0];
	assert.deepEqual(old.data.help, { about: 'Mine' });
});

test('what a preset would miss, and what is there already', () => {
	assert.deepEqual(missingIn(entry(), new Set(['presets.std', 'presets.small', 'items.b'])), [{ preset: 'STD', names: ['A'], own: [] }, { preset: 'SMALL', names: ['A'], own: [] }]);
	assert.deepEqual(missingIn(entry(), new Set(['presets.std', 'items.b']), target()), [{ preset: 'STD', names: [], own: ['My A'] }], 'a different download with the same id');
	assert.deepEqual(missingIn(entry(), new Set(['presets.std']), wii()), [], 'the same downloads are there already');
	assert.deepEqual(missingIn(entry(), new Set(['presets.std', 'items.a', 'items.b']), target()), []);
	assert.deepEqual(missingIn(entry(), new Set(['items.b']), target()), []);
	assert.equal(stateOf('items.c', entry(), target()), 'new');
	assert.equal(stateOf('items.a', entry(), target()), 'replaces your "My A"');
	assert.equal(stateOf('presets.std', entry(), target()), 'replaces yours');
	assert.equal(stateOf('items.a', entry(), wii()), 'same as yours');
	assert.equal(stateOf('help', entry({ ...wii(), help: { about: 'A', titles: { end: 'E', about: 'B' } } }), { ...wii(), help: { titles: { about: 'B', end: 'E' }, about: 'A' } }), 'same as yours', 'also in another order');
	assert.equal(stateOf('settings.name', entry(), target()), 'replaces yours');
	assert.equal(stateOf('items.a', entry(), null), '');
	const now = { ...wii(), items: wii().items.map(one => ({ ...one, card: '' })) };
	assert.equal(stateOf('items.a', entry(), now), 'same as yours', 'files from before version 0.1.6 have no "card"');
	assert.deepEqual(losses(now, wii()), { gone: [], changed: [] });
	now.items[1].card = 'a';
	assert.equal(stateOf('items.b', entry(), now), 'replaces yours');
	assert.deepEqual(losses(now, wii()).changed, ['B']);
});

test('dropdowns come along, and their choices are matched by name', () => {
	const option = (id, name) => ({ id, name });
	const region = (enabled, ...options) => ({ enabled, name: 'Region', options });
	const file = { type: 'osc', slug: 'x' };
	const from = { name: 'From', sections: [{ id: 'main', name: 'Main', dropdown: region(true, option('eu', 'Europe'), option('us', 'USA')) }], models: [], presets: [], items: [item('r', { sources: { 'option-eu': file, 'option-us': file } }), item('plain', { sources: { any: file } })] };
	const into = sections => ({ ...target(), sections, items: [], presets: [] });
	const add = (to, ...keys) => merge('mine', to, entry(from), new Set(keys));

	const fresh = add(into([]), 'items.r');
	assert.deepEqual([fresh.sections, Object.keys(fresh.items[0].sources)], [from.sections, ['option-eu', 'option-us']]);

	const own = () => into([{ id: 'mine', name: 'MAIN', dropdown: { enabled: false, name: 'Land', options: [option('europe', 'europe'), option('jp', 'Japan')] } }]);
	const mixed = add(own(), 'items.r');
	assert.deepEqual(mixed.sections, [{ id: 'mine', name: 'MAIN', dropdown: { enabled: true, name: 'Land', options: [option('europe', 'europe'), option('jp', 'Japan'), option('us', 'USA')] } }]);
	assert.deepEqual([mixed.items[0].section, Object.keys(mixed.items[0].sources)], ['mine', ['option-europe', 'option-us']]);

	assert.deepEqual(add(own(), 'items.plain').sections, own().sections, 'nothing needs the other dropdown');
	assert.deepEqual(add(own(), 'settings.sections').sections[0].dropdown.options.length, 3, 'choices of your own stay, because your downloads can use them');
	assert.deepEqual(add(into([{ id: 'main', name: 'Main' }]), 'items.r').sections, from.sections);

	// The same id, but it means something else here.
	const swapped = { ...from, sections: [{ id: 'main', name: 'Main', dropdown: region(true, option('eu', 'USA'), option('x', 'Europe')) }], items: [item('r', { sources: { 'option-eu': { ...file, slug: 'usa' }, 'option-x': { ...file, slug: 'europe' } } })] };
	for (const all of [[], ['settings.sections']]) {
		const both = merge('mine', into([{ id: 'main', name: 'Main', dropdown: region(true, option('eu', 'Europe')) }]), entry(swapped), new Set(['items.r', ...all]));
		assert.deepEqual(both.sections[0].dropdown.options, [option('eu', 'Europe'), option('usa', 'USA')]);
		assert.deepEqual(Object.fromEntries(Object.entries(both.items[0].sources).map(([key, { slug }]) => [key, slug])), { 'option-usa': 'usa', 'option-eu': 'europe' });
	}
	const renamed = merge('mine', into([{ id: 'main', name: 'Main', dropdown: region(true, option('eu', 'EU'), option('us', 'USA')) }]), entry(from), new Set(['settings.sections']));
	assert.deepEqual(renamed.sections[0].dropdown.options, [option('eu', 'Europe'), option('us', 'USA')], 'only another name');

	const odd = readFile(JSON.stringify({ aio: 2, consoles: [{ slug: 'x', data: { sections: [{ id: 'a', dropdown: 5 }, { id: 'b', dropdown: { options: [3, { id: 'eu' }] } }] } }] }))[0].data.sections;
	assert.deepEqual(odd, [{ id: 'a', name: 'a' }, { id: 'b', name: 'b', dropdown: { enabled: false, name: '', options: [option('eu', 'eu')] } }]);
});

test('"What now?" goes along, whatever is in the file', () => {
	const read = (slug, data) => readFile(JSON.stringify({ aio: 1, consoles: [{ slug, data }] }))[0];
	const next = { title: 'Done', steps: [{ kind: 'own', when: 'zip', show: true, title: 'A', text: 'B' }, { kind: 'guide', when: '', show: false, title: '', text: '' }] };
	const from = { ...wii(), help: { about: 'Mine', next } };
	assert.deepEqual(read('wii', from).data.help.next, next);
	assert.deepEqual(merge('wii', target(), entry(from), new Set(['help'])).help.next, next);
	assert.deepEqual(merge('mine', target(), entry(from, 'zz'), new Set(['help'])).help.next, next, 'also for another address');
	const own = { ...target(), help: { about: 'Old', next } };
	assert.deepEqual(merge('wii', own, entry({ ...wii(), help: { about: 'New' } }), new Set(['help'])).help, { about: 'New', next }, 'a file from before 0.1.4 has no "What now?", so yours stays');
	assert.deepEqual(read('wii', { ...wii(), help: { next: { title: 5, steps: [null, 'x', { kind: 'toString' }, { kind: 'own', title: 7 }] } } }).data.help.next, { title: '', steps: [{ kind: 'own', when: '', show: true, title: '', text: '' }] });
	assert.equal('next' in read('wii', { ...wii(), help: { next: 'x' } }).data.help, false);
});
