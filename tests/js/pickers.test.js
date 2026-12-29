import test from 'node:test';
import assert from 'node:assert/strict';
import { appsFor, extraItem, isMadeFor, itemFromShop } from '#aio/shop';
import { assetPattern, driveId } from '#aio-admin/pickers';

const wii = { name: 'Wii', models: [{ id: 'wii', name: 'Wii' }, { id: 'wii-mini', name: 'Wii mini' }], sections: [{ id: 'essentials', name: 'Essentials' }] };
const app = {
	slug: 'priiloader', name: 'Priiloader', version: '0.10', author: 'DacoTaco', category: 'utilities', flags: ['WRITES_TO_NAND'],
	description: { short: 'Boot loader', long: 'x' }, supported_platforms: ['wii', 'vwii'], assets: { icon: { url: 'https://hbb1.oscwii.org/i.png' } },
};

test('a shop app fills in the form', () => {
	const item = itemFromShop(app, wii);
	assert.equal(item.name, 'Priiloader');
	assert.equal(item.description, 'Boot loader');
	assert.equal(item.icon, 'https://hbb1.oscwii.org/i.png');
	assert.equal(item.writesNand, true);
	assert.equal(item.section, 'essentials');
	assert.deepEqual(item.models, ['wii']);
	assert.deepEqual(item.sources, { any: { type: 'osc', slug: 'priiloader', unpack: true } });
	assert.equal(itemFromShop({ ...app, flags: [] }, wii).writesNand, false);
	assert.deepEqual(itemFromShop({ ...app, supported_platforms: ['wii', 'wii_mini'] }, wii).models, [], 'all models');
	assert.equal(itemFromShop({ ...app, assets: {} }, wii).icon, '');
	assert.equal(isMadeFor(app, 'wii', wii), true);
	assert.equal(isMadeFor(app, '3ds', { models: [] }), false);
	assert.equal(isMadeFor({ ...app, supported_platforms: ['wii_mini'] }, 'wii', { models: [] }), false);
});

test('the version in a file name becomes a star', () => {
	assert.equal(assetPattern('TinyWiiBackupManager-v6.3.0-windows-x64.exe', 'v6.3.0'), 'TinyWiiBackupManager-v*-windows-x64.exe');
	assert.equal(assetPattern('tool-1.2.7z', '1.2'), 'tool-*.7z');
	assert.equal(assetPattern('tool-1.2.0.7z', 'latest'), 'tool-*.7z');
	assert.equal(assetPattern('tool-r497.zip', 'r497'), 'tool-*.zip');
	assert.equal(assetPattern('WiiGSC.zip', '1.1'), 'WiiGSC.zip');
	for (const [name, tag, pattern] of [['Tool_v3.zip', 'v3', 'Tool_v*.zip'], ['Tool-10.zip', '10', 'Tool-*.zip'], ['Tool12.zip', 'v12', 'Tool*.zip'], ['Tool-2026-01-31.7z', 'nightly', 'Tool-*.7z'],
		['Tool_1_2.zip', 'v1.2', 'Tool_*.zip'], ['Tool-3f2a1bc.zip', 'latest', 'Tool-*.zip'], ['Tool-1.2.tar.gz', '1.2', 'Tool-*.tar.gz'], ['Tool.7z', '7', 'Tool.7z'], ['x64.exe', '64', 'x64.exe']]) {
		assert.equal(assetPattern(name, tag), pattern, name);
	}
	const release = ['tool-x64-v2.zip', 'tool-x64-v3.zip', 'tool-x64-v3.zip.sha256'];
	assert.equal(assetPattern(release[1], 'nightly', release), 'tool-x64-v3.zip', 'a star would also fit the file for other processors');
	assert.equal(assetPattern('tool-1.2-v3.zip', '1.2', ['tool-1.2-v2.zip', 'tool-1.2-v3.zip']), 'tool-*-v3.zip');
});

test('Google Drive links', () => {
	const id = '1EuubAkKN-IahgspEdtNFTPlZbx2644AT';
	for (const link of [`https://drive.google.com/file/d/${id}/view`, `https://drive.google.com/file/d/${id}/view?usp=sharing`, `https://drive.google.com/file/u/0/d/${id}/edit`,
		`https://drive.google.com/open?id=${id}`, `https://drive.google.com/uc?id=${id}&export=download`, `https://drive.usercontent.google.com/download?id=${id}`]) {
		assert.equal(driveId(link), id, link);
	}
	for (const link of [`https://drive.google.com/drive/folders/${id}`, `https://example.com/file/d/${id}/view`, 'nonsense', '', 'https://drive.google.com/file/d/short/view']) {
		assert.equal(driveId(link), null, link);
	}
});

test('what visitors can add from the shop', () => {
	const mini = { ...app, slug: 'mini', supported_platforms: ['wii_mini'] };
	assert.deepEqual(appsFor([app, mini], 'wii', { models: [] }), [app]);
	assert.deepEqual(appsFor([app, mini], 'wii-u', { models: [] }), [app, mini], 'a console the shop does not know');
	assert.deepEqual(appsFor([app, mini], 'my-vwii', { name: 'vWii', models: [] }), [app], 'known by its name');
	const item = extraItem(app, wii);
	assert.equal(item.id, `osc:${app.slug}`);
	assert.deepEqual(item.sources.any, { type: 'osc', slug: app.slug, unpack: true });
});
