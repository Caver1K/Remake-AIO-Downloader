/** Building blocks of the panel: fields, side panel, questions, lists that can be put in order. */
import { el, onClickBeside } from '#aio/browser';

let lastId = 0;

/** A label with its control below it. `name` is what the server calls this field in an error. */
export function field(label, control, { help, name, after } = {}) {
	const id = `aio-field-${++lastId}`;
	control.id = id;
	if (name) {
		control.dataset.field = name;
	}
	if (help) {
		control.setAttribute('aria-describedby', `${id}-help`);
	}
	return el('div', { class: 'aio-field' },
		el('label', { for: id }, label),
		after ? el('div', { class: 'aio-inline' }, control, after) : control,
		help && el('p', { class: 'description', id: `${id}-help` }, help));
}

export function textField(label, value, onInput, { type = 'text', area = false, placeholder, readOnly = false, ...rest } = {}) {
	const control = area
		? el('textarea', { rows: String(area === true ? 3 : area), placeholder })
		: el('input', { type, placeholder, class: 'regular-text', autocomplete: type === 'password' ? 'new-password' : 'off' });
	control.value = value ?? '';
	control.readOnly = readOnly;
	control.addEventListener('input', () => onInput(control.value));
	return field(label, control, rest);
}

export function selectField(label, value, options, onChange, rest) {
	const control = el('select', { onchange: () => onChange(control.value) }, options.map(([key, text]) => el('option', { value: key }, text)));
	control.value = value;
	return field(label, control, rest);
}

export function checkField(label, checked, onChange, { help, name } = {}) {
	const control = el('input', { type: 'checkbox', checked: Boolean(checked), onchange: () => onChange(control.checked) });
	if (name) {
		control.dataset.field = name;
	}
	return el('div', { class: 'aio-field' },
		el('label', { class: 'aio-check' }, control, ' ', label),
		help && el('p', { class: 'description' }, help));
}

/** Settings that belong together, with a box at the top that switches them on or off. Off hides the others, but they are kept. */
export function switchable(title, on, onChange, { help, name }, ...fields) {
	const more = el('div', { hidden: !on }, fields);
	return el('fieldset', { class: 'aio-switchable' }, el('legend', {}, title),
		checkField('Enabled', on, now => { more.hidden = !now; onChange(now); }, { help, name }),
		more);
}

export const button = (text, onclick, { primary = false, danger = false, ...attributes } = {}) => el('button', {
	type: 'button', class: `button${primary ? ' button-primary' : ''}${danger ? ' aio-danger' : ''}`, onclick, ...attributes,
}, text);

/** A small button with a sign on it. The label says what it does, also for screen readers. */
export const signButton = (sign, label, onclick, disabled = false) =>
	el('button', { type: 'button', class: 'button aio-sign', title: label, 'aria-label': label, onclick, disabled }, sign);

/** Tells an open side panel that something changed without typing. */
export function touched(node) {
	node.dispatchEvent(new Event('change', { bubbles: true }));
}

/** A short message in the corner. A longer one stays longer. */
/**
 * A short message in the corner.
 * @param {?number} progress adds a bar, from 0 to 1. NaN moves it without saying how far
 * @param {boolean} stay until the next message. Otherwise it is gone after 4 seconds, or later if it is long
 * @returns {(progress: number) => void} changes the bar
 */
export function toast(text, { progress = null, stay = false } = {}) {
	document.querySelector('.aio-toast')?.remove();
	const bar = progress !== null && el('progress', { 'aria-label': text });
	const move = value => { bar.value = value; };
	if (text) {
		const node = el('div', { class: 'aio-toast', role: 'status' }, text, bar);
		progress > 0 && move(progress);
		document.body.append(node);
		stay || setTimeout(() => node.remove(), Math.max(4000, text.length * 90));
	}
	return move;
}

export function notice(text, kind = 'error') {
	return el('div', { class: `notice notice-${kind} inline`, role: kind === 'error' ? 'alert' : 'status' }, el('p', {}, text));
}

/** Runs something a button started. A problem is shown, and the button waits meanwhile. */
export async function run(node, task) {
	node.disabled = true;
	try {
		return await task();
	} catch (error) {
		console.error(error);
		await tell('This did not work', error.message);
	} finally {
		node.disabled = false;
	}
}

function dialog(className, title, ...content) {
	const heading = el('h2', { id: `aio-title-${++lastId}` }, title);
	const node = el('dialog', { class: className, 'aria-labelledby': heading.id }, heading, ...content);
	document.body.append(node);
	node.showModal();
	return node;
}

/** Asks a question. @returns {Promise<boolean>} */
export const ask = async (title, body, yes, { no = 'Cancel', danger = false } = {}) =>
	await choose(title, body, [[yes, 'yes', { primary: !danger, danger }], ...(no ? [[no, '']] : [])]) === 'yes';

/** A question with several answers. @param {[string, string, object?][]} answers text, value and look @returns {Promise<string>} "" after Escape */
export function choose(title, body, answers) {
	return new Promise(done => {
		const node = dialog('aio-dialog aio-question', title,
			el('div', { class: 'aio-dialog-body' }, typeof body === 'string' ? el('p', {}, body) : body),
			el('div', { class: 'aio-dialog-buttons' }, answers.map(([text, value, look]) => button(text, () => node.close(value), look))));
		const [[, first, look]] = answers;
		if (look?.danger) { // The Enter key must not destroy anything.
			node.querySelector('.aio-dialog-buttons').lastElementChild.focus();
		}
		node.addEventListener('keydown', event => {
			if (event.key === 'Enter' && event.target.matches('input[type=text]') && !look?.danger) {
				event.preventDefault();
				node.close(first);
			}
		});
		node.addEventListener('close', () => { node.remove(); done(node.returnValue); });
	});
}

export const tell = (title, body) => ask(title, body, 'Close', { no: '' });

/**
 * Asks for one line of text.
 * @param {{check?: (text: string) => string, help?: string}} options check gives the reason why a text cannot be used, or ""
 * @returns {Promise<?string>} null if it was cancelled
 */
export function askText(title, label, value, yes, { check = () => '', help = '' } = {}) {
	return new Promise(done => {
		let text = value;
		const problem = el('p', { class: 'aio-problem', role: 'alert' });
		const input = textField(label, value, now => { text = now; }, { help });
		const save = () => {
			problem.textContent = check(text.trim());
			if (!problem.textContent) {
				node.close('yes');
			}
		};
		const node = dialog('aio-dialog aio-question', title, el('div', { class: 'aio-dialog-body' }, input, problem),
			el('div', { class: 'aio-dialog-buttons' }, button(yes, save, { primary: true }), button('Cancel', () => node.close(''))));
		node.addEventListener('keydown', event => {
			if (event.key === 'Enter' && event.target.tagName === 'INPUT') {
				event.preventDefault();
				save();
			}
		});
		node.addEventListener('close', () => { node.remove(); done(node.returnValue === 'yes' ? text.trim() : null); });
		input.querySelector('input').select();
	});
}

/** Shows a problem at its field. @returns {boolean} false if there is no such field */
export function markField(node, name, message) {
	const control = name && node.querySelector(`[data-field="${CSS.escape(name)}"]`);
	if (!control) {
		return false;
	}
	control.closest('[hidden]')?.removeAttribute('hidden');
	control.closest('details')?.setAttribute('open', '');
	control.setAttribute('aria-invalid', 'true');
	control.closest('.aio-field').append(el('p', { class: 'aio-problem', role: 'alert' }, message));
	control.focus();
	return true;
}
export function clearFields(node) {
	node.querySelectorAll('.aio-problem').forEach(old => old.remove());
	node.querySelectorAll('[aria-invalid]').forEach(old => old.removeAttribute('aria-invalid'));
}

/**
 * The panel that slides in from the right. A click next to it is the same as "Cancel".
 * @param {{title: string, body: Node, onSave?: () => Promise<void>, publish?: () => Promise<void>, onClose?: () => void, saveLabel?: string, extra?: Node[], wide?: boolean|'full', enter?: boolean}} options
 *   publish: for panels that change a console. Then there are two buttons, "Save as draft" and "Publish", which saves first
 *   enter: the Enter key saves, for panels with only a name
 *   onSave may throw; the panel then stays open and shows the reason at the right field.
 * @returns {{close: () => void}}
 */
export function openPanel({ title, body, onSave, publish, onClose = () => {}, saveLabel = publish ? 'Save as draft' : 'Save', extra = [], wide = false, enter = false }) {
	let changed = false;
	const problem = el('div', {});
	const saveThen = next => async () => {
		const buttons = [save, live].filter(Boolean);
		buttons.forEach(one => { one.disabled = true; });
		clearProblems();
		try {
			await onSave();
			node.close();
			if (next) {
				run(el('i'), next); // Problems are shown in a window of their own, because this panel is gone.
			}
		} catch (error) {
			console.error(error);
			showProblem(error);
		} finally {
			buttons.forEach(one => { one.disabled = false; });
		}
	};
	const save = onSave && button(saveLabel, saveThen(), { primary: !publish });
	const live = publish && button('Publish', saveThen(publish), { primary: true });
	const node = dialog(`aio-dialog aio-panel${wide ? ' aio-panel-wide' : ''}${wide === 'full' ? ' aio-panel-full' : ''}`, title,
		el('div', { class: 'aio-dialog-body' }, problem, body),
		el('div', { class: 'aio-dialog-buttons' }, save, live, button(onSave ? 'Cancel' : 'Close', tryClose), el('span', { class: 'aio-space' }), ...extra));

	const warn = event => event.preventDefault();
	const change = () => {
		if (!changed && onSave) {
			changed = true;
			addEventListener('beforeunload', warn);
		}
	};
	node.addEventListener('input', change);
	node.addEventListener('change', change);
	node.addEventListener('cancel', event => {
		if (event.target === node) { // Not the file dialog of a field, which says the same when it is closed.
			event.preventDefault();
			tryClose();
		}
	});
	onClickBeside(node, tryClose);
	node.addEventListener('keydown', event => {
		if (enter && event.key === 'Enter' && event.target.tagName === 'INPUT') {
			event.preventDefault();
			save.click();
		}
		if (event.key === 'Escape') {
			event.preventDefault();
			tryClose();
		}
	});
	node.addEventListener('close', () => { removeEventListener('beforeunload', warn); node.remove(); onClose(); });

	async function tryClose() {
		const answer = changed ? await choose('Close without saving?', 'Your changes in this panel are not saved yet.', [
			['Close without saving', 'close', { danger: true }], [saveLabel.startsWith('Save') ? 'Close and save' : `${saveLabel} and close`, 'save', { primary: true }], ['Keep editing', ''],
		]) : 'close';
		if (answer === 'close') {
			node.close();
		} else if (answer === 'save' && node.open) { // Not when it was saved in the meantime.
			save.click();
		}
	}

	function clearProblems() {
		problem.replaceChildren();
		clearFields(node);
	}

	function showProblem(error) {
		const name = (error.field ?? '').replace(/^(items|presets)\.\d+\./, '');
		if (!markField(node, name, error.message)) {
			problem.replaceChildren(notice(error.message));
			problem.scrollIntoView();
		}
	}

	return { close: () => node.close(), clear: clearProblems };
}

/** An id for a new entry: "Wii U" becomes "wii-u", or "wii-u-2" if that is taken. */
export function newId(name, taken) {
	const base = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).replace(/-$/, '') || 'item';
	let id = base;
	for (let number = 2; taken.includes(id); number++) {
		id = `${base}-${number}`;
	}
	return id;
}

export function swap(list, a, b) {
	[list[a], list[b]] = [list[b], list[a]];
}

/**
 * Edits a list of {id, name}, such as sections. Changes `list` itself.
 * @param {{one: string, name: string, mayRemove?: (entry: object) => string}} options
 *   mayRemove gives the reason why an entry cannot be removed, or ""
 */
export function namesEditor(list, { one, name, mayRemove = () => '' }) {
	const node = el('div', { class: 'aio-names' });
	const problem = el('div', {});
	const title = one[0].toUpperCase() + one.slice(1);

	const change = (task, focus) => {
		task();
		problem.replaceChildren();
		draw();
		touched(node);
		node.querySelectorAll('input')[focus]?.focus();
	};
	function draw() {
		const rows = list.map((entry, i) => {
			const text = entry.name || `${title} ${i + 1}`;
			const input = el('input', { type: 'text', 'aria-label': `${title} ${i + 1}`, 'data-field': `${name}.${i}.name` });
			input.value = entry.name;
			input.addEventListener('input', () => { entry.name = input.value; });
			return el('div', { class: 'aio-field aio-inline' }, input,
				signButton('↑', `Move ${text} up`, () => change(() => swap(list, i, i - 1), i - 1), i === 0),
				signButton('↓', `Move ${text} down`, () => change(() => swap(list, i, i + 1), i + 1), i === list.length - 1),
				signButton('✕', `Remove ${text}`, () => {
					const reason = mayRemove(entry);
					if (reason) {
						problem.replaceChildren(notice(reason, 'warning'));
					} else {
						change(() => list.splice(i, 1), Math.max(0, i - 1));
					}
				}));
		});
		node.replaceChildren(...rows, problem, button(`Add ${one}`, () => change(() => list.push({ id: '', name: '' }), list.length)));
	}
	draw();
	return node;
}

/** Gives new entries an id. */
export function fillIds(list) {
	for (const entry of list) {
		entry.id ||= newId(entry.name, list.map(({ id }) => id));
	}
}
