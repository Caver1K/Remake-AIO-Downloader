import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { md5 } from '#aio/md5';

test('the same as everywhere else, for every length around the edges of a block', () => {
	assert.equal(md5(new Uint8Array()), 'd41d8cd98f00b204e9800998ecf8427e');
	for (const length of [...Array(200).keys(), 4096, 1_000_003]) {
		const bytes = new Uint8Array(randomBytes(length));
		assert.equal(md5(bytes), createHash('md5').update(bytes).digest('hex'), String(length));
	}
	const part = new Uint8Array(randomBytes(300)).subarray(3, 250);
	assert.equal(md5(part), createHash('md5').update(part).digest('hex'), 'a part of a larger piece');
});
