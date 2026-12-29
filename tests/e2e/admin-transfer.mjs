import { test, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium, SITE, fakeShop, logIn, watchErrors } from './lib/helpers.mjs';

const PANEL = `${SITE}/wp-admin/admin.php?page=aio-downloader`;
let browser, context, page, errors;

before(async () => { browser = await chromium.launch(); });
after(() => browser.close());
beforeEach(async () => {
	context = await browser.newContext({ viewport: { width: 1300, height: 1000 }, acceptDownloads: true });
	await fakeShop(context);
	page = await context.newPage();
	page.setDefaultTimeout(8000);
	errors = [];
	watchErrors(page, errors);
});
afterEach(async () => {
	await context.close();
	assert.deepEqual(errors, []);
});

const button = (name, where = page) => where.getByRole('button', { name, exact: true });
const top = () => page.getByRole('dialog').last();
const box = (name, where = top()) => where.getByRole('checkbox', { name, exact: true });
const where = () => top().getByLabel('Where to');
const toast = text => page.locator('.aio-toast', { hasText: text }).waitFor();
const go = async hash => {
	await page.goto(`${PANEL}#${hash}`);
	await page.reload();
	await button('Import').waitFor();
};
/** The draft as it is saved. */
const draft = slug => page.evaluate(async slug => {
	const { rest, nonce } = JSON.parse(document.getElementById('aio-admin').dataset.config);
	return (await (await fetch(`${rest}/admin/console/${slug}`, { headers: { 'X-WP-Nonce': nonce } })).json()).data;
}, slug);
const ids = list => list.map(({ id }) => id);
const without = (data, ...keys) => Object.fromEntries(Object.entries(data).filter(([key]) => !keys.includes(key)));
const exported = async () => {
	const [download] = await Promise.all([page.waitForEvent('download'), button('Export', top()).click()]);
	return { name: download.suggestedFilename(), text: await readFile(await download.path(), 'utf8') };
};
const choose = text => top().getByLabel('File', { exact: true }).setInputFiles({ name: 'aio.json', mimeType: 'application/json', buffer: Buffer.from(text) });
const doImport = async () => {
	await button('Import', top()).click();
	await toast('Imported as draft');
	await page.locator('.aio-panel').waitFor({ state: 'detached' });
};

test('export: every tick on its own', async () => {
	await logIn(page, 'boss');
	await go('console/wii');
	await button('Export').click();
	assert.equal(await box('Everything of Wii').isChecked(), true);
	assert.equal(await top().getByText('Two Models').count(), 0, 'only the open console');
	await box('Everything of Wii').uncheck();
	assert.equal(await top().locator('input:checked').count(), 0);
	await button('Export', top()).click();
	await top().getByText('Tick at least one thing').waitFor();

	await box('System Writer').check();
	await box('Only the loader').check();
	assert.equal(await box('Downloads').evaluate(node => node.indeterminate), true);
	await top().getByText('1 of 4').waitFor();
	await top().getByText('The preset "Only the loader" is exported without: USB Loader (draft)').waitFor();
	await top().getByText('0 of 12').click();
	await box('Name of the zip').check();
	const { name, text } = await exported();
	assert.match(name, /^aio-downloader-wii-\d{4}-\d\d-\d\d\.json$/);
	const { aio, consoles: [entry, ...rest] } = JSON.parse(text);
	assert.deepEqual([aio, rest, Object.keys(entry.data).sort(), ids(entry.data.items), ids(entry.data.presets), entry.data.zipName], [2, [], ['items', 'presets', 'zipName'], ['writer'], ['small'], 'Wii-AIO']);
	assert.deepEqual([ids(entry.needs.sections), entry.needs.models], [['essentials'], []]);
});

test('import: only what is ticked changes', async () => {
	await logIn(page, 'boss');
	await go('console/two');
	const [before, wii] = [await draft('two'), await draft('wii')];
	const text = JSON.stringify({ aio: 1, consoles: [{ slug: 'wii', data: wii }] }); // As the versions before made it.
	await button('Import').click();
	await button('Import', top()).click();
	await top().getByText('Choose a file or one of the premade').waitFor();
	await choose('nonsense');
	await top().getByText('not an export file').waitFor();
	await choose(text);
	assert.equal(await where().inputValue(), 'add:two', 'into the open console');
	assert.deepEqual([await box('Settings').isChecked(), await box('Tutorial').isChecked(), await box('Downloads').isChecked()], [false, false, true]);

	await box('Downloads').uncheck();
	await box('Presets').uncheck();
	await box('Gone Tool').check();
	await box('Only the loader').check();
	await top().getByText('The preset "Only the loader" is imported without: USB Loader (draft)').waitFor();
	await doImport();
	const now = await draft('two');
	assert.deepEqual(without(now, 'items', 'presets'), without(before, 'items', 'presets'));
	assert.deepEqual([...ids(now.items)].sort(), ['both', 'gone', 'only-new']);
	assert.deepEqual(now.items.find(({ id }) => id === 'gone'), wii.items.find(({ id }) => id === 'gone'));
	assert.deepEqual(now.items.filter(({ id }) => id !== 'gone'), before.items);
	assert.deepEqual(now.presets.map(({ id, items }) => [id, items]), [['small', []]]);
	await page.locator('.aio-row', { hasText: 'Gone Tool' }).waitFor(); // The open page shows it too.

	await button('Import').click();
	await choose(text);
	await top().locator('.aio-inside > div', { hasText: 'Gone Tool' }).getByText('same as yours').waitFor();
	await top().locator('.aio-inside > div', { hasText: 'Windows Tool' }).getByText('new').waitFor();
	await box('Everything of Wii').check();
	await box('Everything of Wii').uncheck();
	await top().getByText('0 of 12').click();
	await box('Write straight to the SD card').check();
	await doImport();
	assert.deepEqual(await draft('two'), { ...now, sdCard: false });
});

test('import: replacing says what is lost, and can be stopped', async () => {
	await logIn(page, 'boss');
	await go('console/two');
	const before = await draft('two');
	await button('Import').click();
	await choose(JSON.stringify({ aio: 1, consoles: [{ slug: 'wii', data: await draft('wii') }] }));
	await where().selectOption('Replace Two Models');
	assert.equal(await box('Settings').isChecked(), true);
	await box('Settings').uncheck();
	await box('System Writer').uncheck();
	await button('Import', top()).click();
	await top().getByText('Two Models loses: For both, Only for new').waitFor();
	await button('Keep editing', top()).click();
	await top().getByText('Nothing was imported').waitFor();
	assert.deepEqual(await draft('two'), before);
	await button('Import', top()).click();
	await button('Replace', top()).click();
	await toast('Imported as draft');
	const now = await draft('two');
	assert.deepEqual([now.name, ids(now.items), ids(now.presets)], ['Two Models', ['loader', 'gone', 'tool'], ['standard', 'small']]);
});

test('import: replacing always asks, whatever else goes into the same console', async () => {
	await logIn(page, 'boss');
	await go('console/two');
	const before = await draft('two');
	const [first] = before.items;
	const part = (slug, name, items) => ({ slug, data: { name, items, sections: before.sections } });
	const text = JSON.stringify({ aio: 1, consoles: [
		part('fa', 'File A', [{ ...first, id: 'fa', name: 'From A' }]),
		part('fb', 'File B', [{ ...first, name: 'Changed' }]),
	] });
	await button('Import').click();
	await button('Import', top()).click();
	await top().getByText('Choose a file or one of the premade').waitFor();
	await choose(text);
	await where().nth(1).waitFor();
	assert.equal(await top().getByText('Choose a file or one of the premade').count(), 0, 'the old message is gone');
	await where().nth(1).selectOption('Replace Two Models');
	await box('Settings').nth(1).uncheck(); // Otherwise it gets the name of the file too.
	await button('Import', top()).click();
	const gone = [...before.items.slice(1), ...before.presets].map(({ name }) => name).join(', ');
	await top().getByText(`Two Models loses: ${gone}`).waitFor();
	await top().getByText(`Overwritten in Two Models: ${first.name}`).waitFor();
	assert.equal(await top().getByText('Two Models loses').count(), 1);
	await button('Replace', top()).click();
	await toast('Imported as draft');
	assert.deepEqual((await draft('two')).items.map(({ name }) => name).sort(), ['Changed', 'From A']);
});

test('consoles with the same name can be told apart', async () => {
	await logIn(page, 'boss');
	await go('console/two');
	const two = await draft('two');
	await button('Import').click();
	await choose(JSON.stringify({ aio: 1, consoles: [{ slug: 'twin', data: { ...two, name: 'Wii' } }] }));
	await where().selectOption('A new console');
	await doImport();
	await page.waitForURL(/#console\/twin$/);
	await button('Import').click();
	await button('Wii U', top()).click();
	const options = await where().locator('option').allInnerTexts();
	assert.deepEqual(options.filter(name => name.startsWith('Replace')), ['Replace Wii (wii)', 'Replace Two Models', 'Replace Wii (twin)']);
	await page.evaluate(async () => {
		const { rest, nonce } = JSON.parse(document.getElementById('aio-admin').dataset.config);
		await fetch(`${rest}/admin/console/twin`, { method: 'DELETE', headers: { 'X-WP-Nonce': nonce } });
	});
});

test('premade consoles become new ones', async () => {
	await logIn(page, 'boss');
	await go('consoles');
	await button('Import').click();
	await button('vWii', top()).click();
	assert.equal(await where().inputValue(), '+');
	const address = top().getByLabel('Address name');
	assert.equal(await address.inputValue(), 'vwii');
	await address.fill('wii');
	await button('Import', top()).click();
	await top().getByText('There already is a console with this address name').waitFor();
	await address.fill('vwii');
	await box('Priiloader').uncheck();
	await doImport();
	await page.waitForURL(/#console\/vwii$/);
	await page.locator('h2', { hasText: 'vWii' }).waitFor();
	const now = await draft('vwii');
	assert.deepEqual([now.items.length, ids(now.items).includes('priiloader'), now.presets[0].items.length], [22, false, 11]);
	await page.getByText('Not published yet').waitFor();

	await go('consoles');
	await button('Import').click();
	await button('Wii U', top()).click();
	await doImport();
	await page.waitForURL(/#console\/wii-u$/);
	assert.equal((await draft('wii-u')).items.length, 13);
});

test('files for the vWii are not put into the Wii by accident', async () => {
	await logIn(page, 'boss');
	await go('consoles');
	const isThere = await page.getByRole('link', { name: 'vWii', exact: true }).count() > 0;
	await go('console/wii');
	await button('Import').click();
	await button('vWii', top()).click();
	assert.equal(await where().locator('option:checked').innerText(), isThere ? 'Add to vWii' : 'A new console');
	const warning = top().getByText('WAD files of the Wii can break a vWii');
	assert.equal(await warning.count(), 0);
	await where().selectOption('Add to Wii');
	await warning.waitFor();
});

test('everything out and in again gives the same', async () => {
	await logIn(page, 'boss');
	await go('consoles');
	await button('Export').click();
	const { text } = await exported();
	assert.deepEqual(JSON.parse(text).consoles.map(({ slug }) => slug), ['wii', 'two', 'vwii', 'wii-u']);
	assert.equal(/boss|eddie|ghp_/.test(text), false);
	await page.locator('.aio-panel').waitFor({ state: 'detached' });
	await page.evaluate(async () => {
		const { rest, nonce } = JSON.parse(document.getElementById('aio-admin').dataset.config);
		for (const slug of ['wii', 'two', 'vwii', 'wii-u']) {
			await fetch(`${rest}/admin/console/${slug}`, { method: 'DELETE', headers: { 'X-WP-Nonce': nonce } });
		}
	});
	await go('consoles');
	await page.getByText('There are no consoles yet').waitFor();
	await button('Import').click();
	await choose(text);
	assert.deepEqual(await top().getByLabel('Address name').evaluateAll(list => list.map(({ value }) => value)), ['wii', 'two', 'vwii', 'wii-u']);
	await doImport();
	await page.getByText('Not published yet').nth(3).waitFor(); // The list loads again after the import.
	assert.equal(await page.getByText('Not published yet').count(), 4);
	await button('Export').click();
	assert.equal((await exported()).text, text);
});

test('an editor can use it for the own console only', async () => {
	await logIn(page, 'eddie');
	await go('consoles');
	await button('Import').click();
	await button('Wii U', top()).click();
	assert.deepEqual(await where().locator('option').allInnerTexts(), ['Choose a console', 'Add to Wii', 'Replace Wii']);
	await button('Import', top()).click();
	await top().getByText('Choose where this goes').waitFor();
	await where().selectOption('Add to Wii');
	await box('Everything of Wii U').check();
	await box('Everything of Wii U').uncheck();
	await box('guiformat').check();
	await doImport();
	await page.waitForURL(/#console\/wii$/);
	const now = await draft('wii');
	assert.deepEqual([now.name, ids(now.items).includes('guiformat'), now.items.length, now.models.length], ['Wii', true, 5, 1]);
});
