/** Everything that needs a real browser: requests to this site, loading 7-Zip, building pages. */
import { createHosts } from '#aio/sizes';
import { keyFor } from '#aio/sources';

export class ApiError extends Error {
	constructor(message, code, data, status = 0) {
		super(message);
		this.name = 'ApiError';
		this.code = code;
		this.field = data?.field ?? '';
		this.status = status;
		this.seconds = data?.seconds ?? 0;
	}
}

/** WordPress may give https addresses to a page that was opened with http. The browser would refuse those. */
export function ownAddress(address, page = location.href) {
	const url = new URL(address, page);
	const here = new URL(page);
	if (url.host === here.host) {
		url.protocol = here.protocol;
	}
	return url.href;
}

/**
 * Requests to this plugin.
 * @param {{rest: string, nonce?: string, newNonce?: string}} newNonce: where to get another one after logging in again config
 * @returns {(method: string, path: string, body?: object, query?: object) => Promise<any>}
 */
export function createApi({ rest, nonce, newNonce }) {
	return async function api(method, path, body, query = {}, { cache = 'no-store', again = false } = {}) {
		const url = new URL(ownAddress(rest + path));
		for (const [key, value] of Object.entries(query)) {
			url.searchParams.set(key, value);
		}
		const isFiles = body instanceof FormData;
		const headers = { ...(nonce && { 'X-WP-Nonce': nonce }), ...(body && !isFiles && { 'Content-Type': 'application/json' }) };
		let response;
		try {
			response = await fetch(url, { method, headers, body: isFiles ? body : body && JSON.stringify(body), cache, credentials: 'same-origin' });
		} catch (error) {
			console.error(method, url.href, error);
			throw new ApiError('This site could not be reached. Please check your connection.', 'aio_offline');
		}
		const answer = await response.json().catch(() => null);
		if (response.ok && answer !== null) {
			return answer;
		}
		if (answer?.code === 'rest_cookie_invalid_nonce' && newNonce && !again) {
			const reply = await fetch(ownAddress(newNonce), { cache: 'no-store', credentials: 'same-origin' }).catch(() => null);
			if (reply?.ok) {
				nonce = await reply.text();
				return api(method, path, body, query, { cache, again: true });
			}
		}
		console.error(method, url.href, response.status, answer);
		if (answer?.code === 'rest_cookie_invalid_nonce') {
			throw new ApiError('You were logged out. Open this page in a second tab, log in there, and try again here.', answer.code);
		}
		throw new ApiError(answer?.message || `This site answered with error ${response.status}.`, answer?.code ?? '', answer?.data, response.status);
	};
}

/** Asks again while this site is busy, for example because it gets the same file for someone else. */
export async function patiently(ask, wait = seconds => new Promise(done => setTimeout(done, seconds * 1000)), times = 6) {
	for (let i = 1; ; i++) {
		try {
			return await ask();
		} catch (error) {
			if (error.status !== 503 || i === times) {
				throw error;
			}
			await wait(3);
		}
	}
}

/**
 * What buildBundle() and collectFiles() need. `stored` is only for keeping files in this browser.
 * `pass` is that of a zip which was interrupted, so it can go on. `onPass` gets the one that is used.
 */
export function createDeps({ api, vendor, version, draft, hosts = createHosts({ fetch: (...args) => fetch(...args) }), stored, pass = '', onPass = () => {} }) {
	return {
		start: async slug => {
			if (!pass) {
				({ pass } = await api('POST', '/zip', { console: slug, draft }));
			}
			onPass(pass);
		},
		resolve: request => patiently(() => api('POST', '/resolve', { ...request, draft, pass })),
		// Tells the editors that the places of these files do not fit any more. Nothing depends on it.
		...(!draft && { repacked: (slug, item, system) => { api('POST', '/repacked', { console: slug, item: item.id, system: keyFor(item, system), pass }).catch(() => {}); } }),
		current: hosts.current,
		markOf: hosts.markOf,
		...(stored && { stored }),
		...browserDeps({ vendor, version }),
	};
}

export function browserDeps({ vendor, version }) {
	return {
		fetch: (url, options) => fetch(ownAddress(url), options),
		wait: seconds => new Promise(done => setTimeout(done, seconds * 1000)),
		now: () => new Date(),
		JSZip: globalThis.JSZip,
		load7z: async options => {
			const { default: start } = await import(ownAddress(`${vendor}/7z-wasm/7zz.es6.js?ver=${version}`));
			return start({ ...options, locateFile: name => ownAddress(`${vendor}/7z-wasm/${name}?ver=${version}`) });
		},
	};
}

/** Creates an element. Texts are always added as text, never as HTML. */
export function el(tag, attributes = {}, ...children) {
	const node = document.createElement(tag);
	for (const [name, value] of Object.entries(attributes)) {
		if (value === undefined || value === null) {
			continue;
		}
		if (name.startsWith('on')) {
			node.addEventListener(name.slice(2), value);
		} else if (name in node && typeof value !== 'string') {
			node[name] = value;
		} else if (value !== false) {
			node.setAttribute(name, value === true ? '' : value);
		}
	}
	node.append(...children.flat().filter(child => child !== null && child !== undefined && child !== false));
	return node;
}

/** Text in which addresses can be clicked. @returns {(string|Element)[]} */
export const withLinks = text => text.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((part, i) => (i % 2 ? el('a', { href: part, target: '_blank', rel: 'noopener' }, part) : part));

/** A picture that quietly disappears if it cannot be loaded. */
export function picture(url, className) {
	return url && el('img', { src: url, alt: '', class: className, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: event => event.target.remove() });
}

/** A click next to a dialog. Selecting text and letting go of the mouse out there does not count. */
export function onClickBeside(dialog, action) {
	const beside = ({ target, clientX: x, clientY: y }) => {
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		return target === dialog && (x < left || x > right || y < top || y > bottom);
	};
	let started = false;
	dialog.addEventListener('pointerdown', event => { started = beside(event); });
	dialog.addEventListener('click', event => started && beside(event) && action());
}

export function save(blob, name) {
	const url = URL.createObjectURL(blob);
	const link = el('a', { href: url, download: name });
	document.body.append(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The visitor's computer. On a phone it is most likely Windows at home. */
export function guessSystem({ userAgentData, platform = '', maxTouchPoints = 0 }) {
	const name = (userAgentData?.platform || platform).toLowerCase();
	if (name.startsWith('mac') && maxTouchPoints < 2) {
		return 'mac';
	}
	return /linux|chrome ?os/.test(name) && !/arm|aarch|android/.test(name) ? 'linux' : 'windows';
}
