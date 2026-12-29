/**
 * What a visitor chose and got, kept in this browser tab, so reloading the page loses nothing.
 * It never leaves the browser, and is gone when the tab is closed.
 */
export function openSession(name, storage) {
	const key = `aio-session:${name}`;
	try {
		storage ??= sessionStorage;
	} catch {
		storage = null; // Some browsers forbid it. The page works the same without.
	}
	return {
		/** @returns {object|null} */
		read() {
			try {
				const value = JSON.parse(storage.getItem(key));
				return value && typeof value === 'object' ? value : null;
			} catch {
				return null;
			}
		},
		write(value) {
			// The log can be too long to be kept. The ticks matter more.
			for (const attempt of [value, { ...value, lines: [] }]) {
				try {
					storage.setItem(key, JSON.stringify(attempt));
					return;
				} catch (error) {
					console.warn('Not everything could be kept for a reload:', error);
				}
			}
		},
	};
}
