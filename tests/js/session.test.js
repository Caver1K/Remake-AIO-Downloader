import test from 'node:test';
import assert from 'node:assert/strict';
import { openSession } from '#aio/session';

function fakeStorage(room = Infinity) {
	const all = new Map();
	return {
		getItem: key => all.get(key) ?? null,
		setItem: (key, value) => { if (value.length > room) throw new Error('full'); all.set(key, value); },
	};
}

test('each console has its own', () => {
	const storage = fakeStorage();
	openSession('wii', storage).write({ ticked: ['a'], lines: [1] });
	assert.deepEqual(openSession('wii', storage).read(), { ticked: ['a'], lines: [1] });
	assert.equal(openSession('wii:draft', storage).read(), null);
});

test('if there is no room, only the log is lost', () => {
	const storage = fakeStorage(60);
	const session = openSession('wii', storage);
	session.write({ ticked: ['a'], lines: ['x'.repeat(100)] });
	assert.deepEqual(session.read(), { ticked: ['a'], lines: [] });
});

test('works without storage, and with nonsense in it', () => {
	const session = openSession('wii', { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } });
	session.write({ ticked: [] });
	assert.equal(session.read(), null);
	assert.equal(openSession('wii', { getItem: () => '{broken' }).read(), null);
	assert.equal(openSession('wii', { getItem: () => '5' }).read(), null);
});
