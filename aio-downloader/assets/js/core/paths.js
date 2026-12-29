/** Paths inside the zip. Always relative, always with "/". */

export class UnsafePathError extends Error {
	constructor(path) {
		super(`This path is not allowed in the zip: "${path}"`);
		this.name = 'UnsafePathError';
	}
}

/** Tidies a path, and refuses one that could end up outside the SD card's root. */
export function cleanPath(path) {
	const slashed = String(path).replaceAll('\\', '/');
	const parts = slashed.split('/').filter(part => part !== '' && part !== '.');
	if (!parts.length || slashed.startsWith('/') || slashed.includes('\0') || parts.includes('..') || /^[a-z]:/i.test(slashed)) {
		throw new UnsafePathError(path);
	}
	return parts.join('/');
}

/** Joins folders and names. Slashes at the ends do not matter. */
export function joinPath(...parts) {
	return cleanPath(parts.map(part => String(part).replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/'));
}

/** For comparing: an SD card treats "Apps" and "apps" as the same folder. */
export function pathKey(path) {
	return path.normalize('NFC').toLowerCase();
}
