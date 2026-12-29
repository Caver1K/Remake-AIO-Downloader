import test from 'node:test';
import assert from 'node:assert/strict';
import { findExisting, writeFiles } from '#aio/sdcard';

/** A made-up folder of the browser's file access. */
function folder(content = {}) {
	const missing = () => { throw new DOMException('no', 'NotFoundError'); };
	const entries = new Map(Object.entries(content));
	return {
		entries,
		async getDirectoryHandle(name, { create } = {}) {
			if (!entries.has(name)) { if (!create) missing(); entries.set(name, folder()); }
			return entries.get(name);
		},
		async getFileHandle(name, { create } = {}) {
			if (!entries.has(name)) { if (!create) missing(); entries.set(name, null); }
			return { createWritable: async () => {
				let bytes;
				return { write: async data => { if (data.length > 5) throw new DOMException('full', 'QuotaExceededError'); bytes = data; }, close: async () => entries.set(name, bytes.length) };
			} };
		},
	};
}
const file = (to, size) => ({ to, bytes: new Uint8Array(size) });

test('writes into folders, and finds what is there already', async () => {
	const root = folder({ apps: folder({ old: 1 }) });
	const steps = [];
	assert.deepEqual(await findExisting(root, ['apps/old', 'apps/new', 'wad/x']), ['apps/old']);
	assert.equal(root.entries.has('wad'), false, 'looking creates nothing');
	await writeFiles(root, [file('apps/new', 2), file('wad/a/x', 3)], { onProgress: (...step) => steps.push(step) });
	assert.equal(root.entries.get('wad').entries.get('a').entries.get('x'), 3);
	assert.deepEqual(steps, [[2, 5], [5, 5]]);
});

test('says what went wrong, and stops when asked', async () => {
	await assert.rejects(writeFiles(folder(), [file('a/big', 9)]), /The card is full \(a\/big\)/);
	await assert.rejects(writeFiles(folder(), [file('a', 1)], { signal: AbortSignal.abort() }), { name: 'AbortError' });
});
