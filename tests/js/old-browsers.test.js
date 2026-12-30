import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

/** Functions that browsers only have since 2023 or later. One of them can stop the whole page for a visitor with an older browser. */
const NEW = /\b(?:URL\.(?:canParse|parse)|(?:Map|Object)\.groupBy|Promise\.(?:withResolvers|try)|Array\.fromAsync|AbortSignal\.any|RegExp\.escape|Iterator\.from)\b|\.(?:toSorted|toReversed|toSpliced|isWellFormed|toWellFormed|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom|toHex|toBase64|setHTMLUnsafe|showPopover|startViewTransition)\(|\.(?:keys|values|entries)\(\)\.(?:map|filter|find|some|every|reduce|toArray|forEach|take|drop|flatMap)\(/;

test('no function that only new browsers have', () => {
	const folder = new URL('../../aio-downloader/assets/js/', import.meta.url);
	const found = readdirSync(folder, { recursive: true }).filter(name => name.endsWith('.js')).flatMap(name =>
		readFileSync(new URL(name.replaceAll('\\', '/'), folder), 'utf8').split('\n').flatMap((line, i) => (NEW.test(line) && !(name.endsWith('sources.js') && line.includes('URL.canParse')) ? [`${name}:${i + 1} ${line.trim()}`] : [])));
	assert.deepEqual(found, []);
});

test('no rule inside another one in the style sheets', () => {
	for (const name of ['admin', 'public']) {
		const css = readFileSync(new URL(`../../aio-downloader/assets/css/${name}.css`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
		const open = [];
		for (const [, before, sign] of css.matchAll(/([^{};]*)([{};])/g)) {
			if (sign === '{') {
				assert.ok(open.every(outer => outer.startsWith('@')), `${name}.css: "${before.trim()}" is inside "${open.at(-1)}"`);
				open.push(before.trim());
			} else if (sign === '}') {
				open.pop();
			}
		}
	}
});

test('masks also have the name that Chrome before 120 knows', () => {
	const css = readFileSync(new URL('../../aio-downloader/assets/css/admin.css', import.meta.url), 'utf8');
	for (const [rule] of css.matchAll(/\{[^{}]*[ ;]mask[^{}]*\}/g)) {
		for (const [, name] of rule.matchAll(/[ ;](mask[\w-]*):/g)) {
			assert.ok(rule.includes(`-webkit-${name}:`), rule.slice(0, 80));
		}
	}
});
