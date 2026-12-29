/** Loads the plugin's own copies of JSZip and 7-Zip in Node. */
import { readFileSync } from 'node:fs';

const vendor = new URL('../../aio-downloader/assets/vendor/', import.meta.url);

// JSZip is an old-style script, so it is run as one, like in the browser.
const holder = { exports: {} };
new Function('module', 'exports', readFileSync(new URL('jszip.min.js', vendor), 'utf8'))(holder, holder.exports);
export const JSZip = holder.exports;

export const load7z = async options => {
	const instance = await (await import(new URL('7z-wasm/7zz.es6.js', vendor))).default({
		...options, wasmBinary: readFileSync(new URL('7z-wasm/7zz.wasm', vendor)),
	});
	const { callMain } = instance;
	// In Node, 7-Zip also puts its result into the exit code of the whole test run.
	instance.callMain = args => {
		const before = process.exitCode;
		try {
			return callMain(args);
		} finally {
			process.exitCode = before;
		}
	};
	return instance;
};
