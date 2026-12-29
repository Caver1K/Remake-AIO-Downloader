import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPath, joinPath, pathKey, UnsafePathError } from '#aio/paths';

test('paths are normalised', () => {
	assert.equal(cleanPath('a\\b//c.txt'), 'a/b/c.txt');
	assert.equal(cleanPath('./a/./b'), 'a/b');
	assert.equal(joinPath('', 'wad', 'x.wad'), 'wad/x.wad');
	assert.equal(joinPath('/PC Tools/', 'x.exe'), 'PC Tools/x.exe');
});

test('paths that leave the zip are refused', () => {
	for (const p of ['../x', 'a/../../x', 'a/../b', '/etc/x', '\\x', 'C:/x', 'a\0b', '']) {
		assert.throws(() => cleanPath(p), UnsafePathError, p);
	}
});

test('path keys ignore upper and lower case, like an SD card', () => {
	assert.equal(pathKey('Apps/GX/Boot.dol'), 'apps/gx/boot.dol');
});
