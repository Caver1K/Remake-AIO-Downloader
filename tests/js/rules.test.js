import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRules, covers, outerFolder, suggestPattern } from '#aio/rules';

const rules = (mode, patterns = [], moves = []) => ({ mode, patterns, moves });
const to = result => result.files.map(f => f.to);

test('keep-only leaves out everything else', () => {
	const gcmm = { folder: '', rules: rules('keep-only', ['apps/']) };
	assert.deepEqual(applyRules(['apps/gcmm/boot.dol', 'gcmm_1.5.2/src/a.c'], gcmm).files,
		[{ from: 'apps/gcmm/boot.dol', to: 'apps/gcmm/boot.dol' }]);
});

test('* covers one path part, a trailing / covers everything inside', () => {
	const item = { folder: '', rules: rules('keep-except', ['gcmm_*/', 'LICENSE']) };
	assert.deepEqual(to(applyRules(['gcmm_1.6/src/a.c', 'LICENSE', 'apps/LICENSE'], item)), ['apps/LICENSE']);
	const one = { folder: '', rules: rules('keep-only', ['*.dol']) };
	assert.deepEqual(to(applyRules(['a.dol', 'x/b.dol'], one)), ['a.dol']);
});

test('moves run first, then the folder is put in front', () => {
	const item = { folder: 'PC Tools/X', rules: rules('keep-except', [], [{ from: 'bin/', to: '' }, { from: 'a.txt', to: 'docs/b.txt' }]) };
	assert.deepEqual(to(applyRules(['bin/x.exe', 'a.txt'], item)), ['PC Tools/X/x.exe', 'PC Tools/X/docs/b.txt']);
});

test('moves accept * and put the rest of the path behind the new folder', () => {
	const item = { folder: '', rules: rules('keep-except', [], [{ from: 'tool-*/data/', to: 'apps/tool' }]) };
	assert.deepEqual(to(applyRules(['tool-1.2/data/sub/a.bin'], item)), ['apps/tool/sub/a.bin']);
});

test('brackets and letter case are matched plainly', () => {
	const item = { folder: '', rules: rules('keep-only', ['cios249[56]*.WAD']) };
	assert.deepEqual(to(applyRules(['cIOS249[56]-d2x.wad', 'cIOS2495-d2x.wad'], item)), ['cIOS249[56]-d2x.wad']);
});

test('the outer folder can be skipped, whatever it is called', () => {
	const cios = { skipOuter: true, folder: 'wad', rules: rules('keep-except') };
	const w = 'cIOS249[56]-d2x-v11-beta3.wad';
	assert.deepEqual(applyRules([`Custom IOS Wads Wii/${w}`], cios).files, [{ from: `Custom IOS Wads Wii/${w}`, to: `wad/${w}` }]);
	assert.equal(applyRules([`Renamed/${w}`], cios).files[0].to, `wad/${w}`);
});

test('without a single outer folder nothing is dropped, and it is reported', () => {
	const cios = { skipOuter: true, folder: 'wad', rules: rules('keep-except') };
	const two = applyRules(['a/x.wad', 'b/y.wad'], cios);
	assert.deepEqual(to(two), ['wad/a/x.wad', 'wad/b/y.wad']);
	assert.equal(two.outerMissing, true);
	assert.equal(outerFolder(['a/x', 'a/b/y']), 'a/');
	assert.equal(outerFolder(['y']), null);
});

test('rules that match nothing are reported', () => {
	const gcmm = { folder: '', rules: rules('keep-only', ['apps/']) };
	assert.deepEqual(applyRules(['new/boot.dol'], gcmm).unmatched, ['apps/']);
	const mv = { folder: '', rules: rules('keep-except', [], [{ from: 'gone/', to: 'x' }]) };
	assert.deepEqual(applyRules(['a'], mv).unmatched, ['gone/']);
});

test('version numbers in names become *', () => {
	assert.equal(suggestPattern('gcmm_1.5.2/'), 'gcmm_*/');
	assert.equal(suggestPattern('apps/'), 'apps/');
	assert.equal(suggestPattern('Tool-v2.0/bin/'), 'Tool-v*/bin/');
	assert.equal(suggestPattern('usbloader_gx/'), 'usbloader_gx/');
	for (const [now, next] of [['Tool-2/', 'Tool-3/'], ['Tool_v1_2/', 'Tool_v1_3/'], ['usbloader_beta3/', 'usbloader_beta4/'], ['Tool-1.0-beta2/', 'Tool-1.0/'], ['Tool-1.0-rc1.zip', 'Tool-1.1.zip'],
		['Tool-build123/', 'Tool-build130/'], ['Tool-2026-01-31/', 'Tool-2026-02-28/'], ['Tool-20260131/', 'Tool-20260228/'], ['nightly-3f2a1bc/', 'nightly-99ab01c/'], ['Tool-master/', 'Tool-main/'],
		['d2x-v11-beta3-base37.wad', 'd2x-v12-base37.wad'], ['Manual 2025.pdf', 'Manual 2026.pdf'], ['Tool_1.2_linux2.0/', 'Tool_1.3_linux2.1/']]) {
		assert.ok(covers(suggestPattern(now), next), `${now} becomes ${suggestPattern(now)}, which has to fit ${next}`);
	}
	for (const same of ['x86_64/', 'win-64/', 'linux-32.zip', 'data5/', 'wii64/', 'boot.dol', 'wad2bin.exe', 'mplayer2/', 'deadbeef/', 'main/', 'beta/', 'feedback/']) {
		assert.equal(suggestPattern(same), same);
	}
});

test('a readme next to the outer folder changes nothing', () => {
	const cios = { skipOuter: true, folder: 'wad', rules: rules('keep-except') };
	const answer = applyRules(['v12/x.wad', 'v12/y.wad', 'readme.txt'], cios);
	assert.deepEqual([to(answer), answer.outerMissing], [['wad/x.wad', 'wad/y.wad', 'wad/readme.txt'], false]);
});

test('without an outer folder any more, the folders of the SD card are never taken for one', () => {
	const tool = { skipOuter: true, folder: '', rules: rules('keep-except') };
	for (const paths of [['apps/tool/boot.dol'], ['apps/tool/boot.dol', 'readme.txt']]) {
		const answer = applyRules(paths, tool);
		assert.deepEqual([to(answer), answer.outerMissing], [paths, true]);
	}
	assert.deepEqual(to(applyRules(['apps/tool/boot.dol'], { ...tool, folder: 'apps' })), ['apps/tool/boot.dol'], 'unless that is where it goes anyway');
});

test('what an editor has to look at again', () => {
	const changed = (paths, item) => applyRules(paths, { folder: '', ...item }).changed;
	assert.equal(changed(['a'], { rules: rules('keep-except', ['LICENSE']) }), false, 'a file to leave out that is gone is no problem for visitors');
	assert.equal(changed(['a', 'b/c'], { rules: rules('keep-only', ['a', 'gone']) }), true);
	assert.equal(changed(['a'], { rules: rules('keep-except', [], [{ from: 'b', to: 'x/' }]) }), true);
	assert.equal(changed(['a/x', 'b/y'], { skipOuter: true, rules: rules('keep-except') }), true);
	assert.equal(changed(['a/x'], { skipOuter: true, rules: rules('keep-except') }), false);
});

test('a single file can go into a folder, or get a new name', () => {
	const move = to => applyRules(['x/a.wad'], { folder: '', rules: rules('keep-except', [], [{ from: 'x/*.wad', to }]) }).files[0].to;
	assert.equal(move('wad/'), 'wad/a.wad');
	assert.equal(move('wad/b.wad'), 'wad/b.wad');
	assert.equal(move(''), 'a.wad');
});

test('<version> is only a version number, * is anything', () => {
	assert.deepEqual(['1.2', '2', '1.2b', '1_10', '1.3-beta2', '2026-01-31', '3f2a1bc'].map(version => covers('Tool-<version>/', `Tool-${version}/x`)), Array(7).fill(true));
	assert.deepEqual(['1.2-src', '1.2-x64', 'src', ''].map(version => covers('Tool-<version>/', `Tool-${version}/x`)), Array(4).fill(false));
	assert.equal(covers('Tool-<version>.exe', 'Tool-1.3-x64.exe'), false);
});

test('thousands of rules for single files stay fast, and the first one that fits still counts', () => {
	const paths = Array.from({ length: 4000 }, (_, i) => `codes/${String(i).padStart(5, '0')}.txt`);
	const start = performance.now();
	const { files } = applyRules(paths, { folder: '', rules: rules('keep-except', [], paths.map(from => ({ from, to: 'all/' }))) });
	assert.ok(performance.now() - start < 500, `${performance.now() - start} ms`);
	assert.equal(files.at(-1).to, 'all/03999.txt');
	const first = moves => to(applyRules(['A.txt'], { folder: '', rules: rules('keep-except', [], moves) }))[0];
	assert.equal(first([{ from: '*.txt', to: 'x/' }, { from: 'a.txt', to: 'y/' }]), 'x/A.txt');
	assert.equal(first([{ from: 'a.txt', to: 'y/' }, { from: '*.txt', to: 'x/' }]), 'y/A.txt');
	assert.deepEqual(applyRules(['a.txt'], { folder: '', rules: rules('keep-except', [], [{ from: 'a.txt', to: 'y/' }, { from: '*.txt', to: 'x/' }]) }).unmatched, []);
});
