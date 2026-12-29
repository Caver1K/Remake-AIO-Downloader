import test from 'node:test';
import assert from 'node:assert/strict';
import { guessSystem, patiently } from '#aio/browser';
import { loadShop, shopSlug } from '#aio/shop';

test('guesses the computer', () => {
	assert.equal(guessSystem({ userAgentData: { platform: 'Windows' } }), 'windows');
	assert.equal(guessSystem({ userAgentData: { platform: 'Linux' } }), 'linux');
	assert.equal(guessSystem({ platform: 'Linux x86_64' }), 'linux');
	assert.equal(guessSystem({ platform: 'MacIntel' }), 'mac');
	assert.equal(guessSystem({ platform: 'MacIntel', maxTouchPoints: 5 }), 'windows', 'iPad');
	assert.equal(guessSystem({ platform: 'iPhone', maxTouchPoints: 5 }), 'windows');
	assert.equal(guessSystem({ platform: 'Linux armv81' }), 'windows', 'Android');
	assert.equal(guessSystem({}), 'windows');
});

test('loads the shop without a cache', async () => {
	const seen = [];
	const list = await loadShop('', async (url, options) => { seen.push(url, options.cache); return Response.json([{ slug: 'a' }]); });
	assert.deepEqual(list, [{ slug: 'a' }]);
	assert.deepEqual(seen, ['https://hbb1.oscwii.org/api/v4/contents', 'no-store']);
	await assert.rejects(loadShop('', async () => new Response('', { status: 500 })), /error 500/);
	assert.equal(shopSlug({ sources: { any: { type: 'osc', slug: 'x' } } }), 'x');
	assert.equal(shopSlug({ sources: { any: { type: 'url' } } }), undefined);
});

test('addresses of this site use http or https like the page itself', async () => {
	const { ownAddress } = await import('#aio/browser');
	assert.equal(ownAddress('https://site.example/wp-json/x?a=1', 'http://site.example/page/'), 'http://site.example/wp-json/x?a=1');
	assert.equal(ownAddress('http://site.example/x', 'https://site.example/'), 'https://site.example/x');
	assert.equal(ownAddress('https://other.example/x', 'http://site.example/'), 'https://other.example/x');
});

test('asks again while the site is busy, but not for other problems', async () => {
	const waited = [];
	const wait = async seconds => { waited.push(seconds); };
	const fail = status => Object.assign(new Error(String(status)), { status });
	const answers = [fail(503), fail(503), 'list'];
	const ask = async () => { const answer = answers.shift(); if (answer instanceof Error) throw answer; return answer; };
	assert.equal(await patiently(ask, wait), 'list');
	assert.deepEqual(waited, [3, 3]);
	answers.push(fail(404));
	await assert.rejects(patiently(ask, wait), /404/);
	answers.push(...Array(9).fill(fail(503)));
	await assert.rejects(patiently(ask, wait), /503/);
	assert.equal(answers.length, 3, 'it gives up after 6 times');
});
