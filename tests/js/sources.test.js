import test from 'node:test';
import assert from 'node:assert/strict';
import { isForPc, isUrl, keyFor, optionKey, optionOf } from '#aio/sources';

const item = (...keys) => ({ section: 'games', sources: Object.fromEntries(keys.map(key => [key, { type: 'osc', slug: key }])) });

test('which file fits what a visitor chose', () => {
	const choice = { system: 'linux', options: { games: 'us' } };
	assert.equal(keyFor(item('any'), choice), 'any');
	assert.equal(keyFor(item('windows', 'linux'), choice), 'linux');
	assert.equal(keyFor(item('windows'), choice), null);
	assert.equal(keyFor(item('option-eu', 'option-us'), choice), 'option-us');
	assert.equal(keyFor(item('option-eu'), choice), null);
	assert.equal(keyFor(item('option-eu'), { system: 'linux', options: {} }), null, 'the dropdown is off');
	assert.equal(keyFor({ ...item('option-us'), section: 'other' }, choice), null);
	assert.equal(keyFor(item('option-eu'), 'option-eu'), 'option-eu', 'the panel names the file itself');
	assert.equal(keyFor(item('any'), 'mac'), 'any');
});

test('files per choice are not programs for a PC', () => {
	assert.deepEqual([item('any'), item('mac'), item('option-windows')].map(isForPc), [false, true, false]);
	assert.deepEqual([optionOf(optionKey('eu')), optionOf('windows')], ['eu', null]);
});

test('whether a text is an address: URL.canParse, or another way only where the browser does not have it', t => {
	const check = () => assert.deepEqual(['https://a.example/b', 'mailto:x', 'a.example', '', undefined].map(isUrl), [true, true, false, false, false]);
	const native = t.mock.method(URL, 'canParse');
	check();
	assert.equal(native.mock.callCount(), 5);
	t.mock.restoreAll();
	const { canParse } = URL;
	delete URL.canParse;
	try {
		check();
	} finally {
		URL.canParse = canParse;
	}
});
