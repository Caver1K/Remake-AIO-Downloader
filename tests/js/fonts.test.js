import test from 'node:test';
import assert from 'node:assert/strict';
import { fromCatalogue, hasBold, nameOf, search } from '#aio-admin/fonts';

const font = (id, family, more = {}) => ({ id, family, category: 'sans-serif', subsets: ['latin'], weights: [400, 700], styles: ['italic', 'normal'], defSubset: 'latin', ...more });
const list = fromCatalogue([
	font('roboto', 'Roboto'), font('dm-sans', 'DM Sans'), font('dm-mono', 'DM Mono', { category: 'monospace', weights: [300, 500], styles: ['normal'] }), font('icons', 'Icons', { category: 'icons' }),
	font('signs', 'Signs', { subsets: ['symbols'], defSubset: 'symbols', category: 'other' }), font('ivrit', 'Ivrit', { subsets: ['hebrew', 'extra'], defSubset: 'hebrew', styles: ['italic'] }), font('new-roboto', 'A Roboto'), { id: 'broken' },
	font('adobe-blank', 'Adobe Blank'), font('libre-barcode-39', 'Libre Barcode 39'), font('noto-color-emoji', 'Noto Color Emoji'), font('chiron-hei-hk', 'Chiron Hei HK'),
]);

test('the catalogue: only fonts whose letters can be read, by name, with the address of a preview', () => {
	assert.deepEqual(list.map(({ name }) => name), ['A Roboto', 'DM Mono', 'Ivrit', 'Roboto'], 'DM Sans is in the plugin');
	const byId = Object.fromEntries(list.map(one => [one.id, one]));
	assert.equal(byId.roboto.url, 'https://cdn.jsdelivr.net/fontsource/fonts/roboto@latest/latin-400-normal.woff2');
	assert.match(byId['dm-mono'].url, /latin-500-normal/);
	assert.match(byId.ivrit.url, /hebrew-400-italic/);
	assert.deepEqual([byId.roboto.latin, byId.ivrit.latin], [true, false]);
});

test('searching: every word counts, and names that start with it come first', () => {
	const names = (text, category = '') => search(list, text, category).map(({ name }) => name);
	assert.deepEqual(names('ROBO'), ['Roboto', 'A Roboto']);
	assert.deepEqual(names('mono dm'), ['DM Mono']);
	assert.deepEqual(names('dmmono'), ['DM Mono'], 'without the space');
	assert.deepEqual(names('', 'monospace'), ['DM Mono']);
	assert.deepEqual(names('nothing'), []);
	assert.equal(names('  ').length, 4);
});

test('an own font with every weight', async () => {
	assert.equal(hasBold(1000, 1000), false);
	assert.equal(hasBold(1000, 1020), false, 'only noise');
	assert.equal(hasBold(1000, 1300), true);
	assert.equal(hasBold(0, 0), false, 'without these letters');
});

test('the name of an own font, from its file', () => {
	assert.equal(nameOf('My_Cool-Font-Regular.woff2'), 'My Cool Font');
	assert.equal(nameOf('OpenSans[wdth,wght].ttf'), 'OpenSans');
	assert.equal(nameOf('Bold.otf'), 'Bold');
});
