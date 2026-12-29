import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GROUPS, ownTexts, t, TEXTS, useTexts } from '#aio/texts';

const code = ['public.js', 'core/shop-browser.js', 'core/tour.js'].map(name => readFileSync(new URL(`../../aio-downloader/assets/js/${name}`, import.meta.url), 'utf8')).join('\n');
const page = readFileSync(new URL('../../aio-downloader/includes/class-aio-public.php', import.meta.url), 'utf8');

test('own texts, and the built-in ones where there is none', () => {
	assert.equal(t('selected', { count: 3 }), '3 selected');
	useTexts({ selected: '{count} x {count} {other}', zip: '' });
	assert.equal(t('selected', { count: '$&' }), '$& x $& {other}');
	assert.equal(t('zip'), 'Download ZIP');
	useTexts(undefined);
	assert.equal(t('selected', { count: 3 }), '3 selected');
});

test('only what differs is saved', () => {
	assert.deepEqual(ownTexts({ ...TEXTS, zip: ' Get it ', card: '  ', other: 'x' }), { zip: 'Get it' });
});

test('every text has one place, is used, and has a key that the server accepts', () => {
	const keys = Object.values(GROUPS).flatMap(Object.keys);
	assert.equal(new Set(keys).size, keys.length);
	for (const key of keys) {
		assert.match(key, /^[a-zA-Z]{1,40}$/);
		assert.ok(code.includes(`'${key}'`) || page.includes(`'${key}' => '${TEXTS[key]}'`), `${key} is used`);
	}
	const asked = [...code.matchAll(/\bt\('(\w+)'/g)].map(([, key]) => key);
	assert.deepEqual(asked.filter(key => !(key in TEXTS)), []);
});
