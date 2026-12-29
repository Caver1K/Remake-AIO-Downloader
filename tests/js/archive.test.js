import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ArchiveError, detectType, openArchive } from '#aio/archive';
import { JSZip, load7z } from './vendor.js';

const never = () => { throw new Error('7-Zip must not be loaded for a zip'); };
const fixture = name => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const text = bytes => new TextDecoder().decode(bytes);
const ascii = s => new TextEncoder().encode(s);

async function contents(name, loader = load7z) {
	const files = await openArchive(fixture(name), { JSZip, load7z: loader });
	const out = {};
	for (const [path, read] of files) out[path.normalize('NFC')] = text(await read());
	return out;
}

const demo = { 'apps/demo/boot.dol': 'boot', 'apps/demo/ü.txt': 'umlaut' };
test('zip', async () => assert.deepEqual(await contents('demo.zip', never), demo));
test('7z', async () => assert.deepEqual(await contents('demo.7z'), demo));
test('tar.gz gives the files inside the tar', async () => assert.deepEqual(await contents('demo.tar.gz'), demo));

for (const name of ['rar3-subdirs.rar', 'rar5-subdirs.rar']) {
	test(name, async () => {
		const files = await contents(name);
		assert.deepEqual(Object.keys(files).sort(), ['sub/dir1/file1.txt', 'sub/dir2/file2.txt', 'sub/with space/long fn.txt', 'sub/üȵĩöḋè/file.txt'].sort());
		assert.equal(files['sub/dir1/file1.txt'].trim(), 'file1');
	});
}
test('solid rar', async () => assert.equal((await contents('rar5-solid.rar'))['stest1.txt'].length, 2048));

test('a cut-off archive is an error', async () => {
	for (const name of ['demo.zip', 'demo.7z', 'rar5-solid.rar', 'demo.tar.gz']) {
		const half = fixture(name).slice(0, fixture(name).length - 60);
		await assert.rejects(openArchive(half, { JSZip, load7z }), ArchiveError, name);
	}
});

test('a password is named as the reason', async () => {
	for (const name of ['rar5-psw.rar', 'rar5-hpsw.rar']) {
		await assert.rejects(openArchive(fixture(name), { JSZip, load7z }), e => e instanceof ArchiveError && /password/.test(e.message), name);
	}
});

test('types are found from the contents', () => {
	assert.equal(detectType(fixture('demo.zip')), 'zip');
	assert.equal(detectType(fixture('demo.7z')), '7z');
	assert.equal(detectType(fixture('rar3-subdirs.rar')), 'rar');
	assert.equal(detectType(fixture('rar5-subdirs.rar')), 'rar');
	assert.equal(detectType(fixture('demo.tar.gz')), 'gzip');
	assert.equal(detectType(ascii('\n<!DOCTYPE html>')), 'html');
	assert.equal(detectType(ascii('<HTML>')), 'html');
	assert.equal(detectType(ascii('MZ program')), 'file');
	assert.equal(detectType(new Uint8Array()), 'file');
});
