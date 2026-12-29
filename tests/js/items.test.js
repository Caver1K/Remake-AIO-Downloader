import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixedPart, frozenRelease, isRefused, usedFolders } from '#aio-admin/items';

test('a link to one version on GitHub becomes the newest release', () => {
	assert.deepEqual(frozenRelease('https://github.com/mq1/Tool/releases/download/v1.5.3/Tool-v1.5.3-x64.exe'), { version: 'v1.5.3', repo: 'mq1/Tool', asset: 'Tool-v*-x64.exe' });
	assert.equal(frozenRelease('https://github.com/mq1/Tool/releases/download/v1/My%20Tool.zip').asset, 'My Tool.zip');
	for (const fine of ['', 'https://github.com/mq1/Tool/releases/latest/download/Tool.exe', 'https://x.example/releases/download/v1/Tool.exe', 'https://github.com/mq1/Tool', 'https://github.com/ioncodes/wii-exploits/releases/download/latest/contentbomb.zip']) {
		assert.equal(frozenRelease(fine), null, fine);
	}
});

test('addresses that belong to one version', () => {
	for (const [url, part] of [
		['https://www.github.com/a/Tool/releases/download/v1.5/Tool.zip', 'v1.5'], ['https://github.com/a/Tool/releases/download/v1.5/Tool.zip?raw=1', 'v1.5'], ['https://github.com/a/Tool/releases/latest/download/Tool-1.2.zip', 'Tool-1.2.zip'],
		['https://github.com/a/Tool/archive/refs/tags/v2.zip', 'v2.zip'], ['https://codeload.github.com/a/Tool/zip/refs/tags/1.0', '1.0'], [`https://raw.githubusercontent.com/a/Tool/${'3f2a1bc0'.repeat(5)}/x.wad`, '3f2a1bc0'.repeat(5)],
		['https://cdn.jsdelivr.net/gh/a/Tool@1.2.3/x.zip', 'Tool@1.2.3'], ['https://sourceforge.net/projects/x/files/Tool-1.2.exe/download', 'Tool-1.2.exe'], ['https://x.example/Tool%20v3.exe', 'Tool v3.exe'], ['https://x.example/build-2026-01-31.zip', 'build-2026-01-31.zip'],
	]) {
		assert.equal(fixedPart(url), part, url);
	}
	const premade = ['wii', 'wii-u', 'vwii'].flatMap(name => JSON.parse(readFileSync(new URL(`../../aio-downloader/data/${name}.json`, import.meta.url))).items.flatMap(({ sources }) => Object.values(sources))).filter(({ type }) => type === 'url').map(({ url }) => url);
	assert.ok(premade.length > 5);
	for (const url of [...premade, '', 'https://', 'https://x.example/api/v4/tool.zip', 'https://x.example/api/1.1/tool.zip', 'https://github.com/a/Tool/releases/latest/download/Tool.zip', 'https://github.com/a/Tool/releases/download/nightly-wii64/Tool.zip',
		'https://github.com/a/Tool/archive/refs/heads/main.zip', 'https://x.example/wii64.zip', 'https://x.example/IOS58.wad', 'https://1.2.3.4/tool.zip', 'https://x.example/x86_64/tool.exe']) {
		assert.equal(fixedPart(url), '', url);
	}
});

test('folders other downloads use, but not only this one', () => {
	const item = (id, folder, moves = []) => ({ id, folder, rules: { moves } });
	const draft = { slug: 'x', data: { items: [item('a', 'wad'), item('b', 'mine/deep'), item('c', '', [{ from: 'x', to: 'more/' }])] } };
	assert.deepEqual(usedFolders(draft), ['mine', 'more', 'wad']);
	assert.deepEqual(usedFolders(draft, 'b'), ['more', 'wad']);
});

test('a host that refuses other websites is a problem, unless the file goes through this site', () => {
	const link = proxy => ({ type: 'url', url: 'https://x/a', proxy });
	assert.deepEqual([isRefused(link(false), { ok: true, cors: false }), isRefused(link(true), { ok: true, cors: false }), isRefused(link(false), { ok: true, cors: true }), isRefused({ type: 'github' }, { ok: true, cors: false }), isRefused(link(false), { ok: false })],
		[true, false, false, false, false]);
});
