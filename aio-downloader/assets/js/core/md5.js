/** MD5, only to compare a file with the checksum in an app list. Browsers have no MD5 of their own, because it is not safe for passwords. */
const SHIFTS = Uint8Array.of(7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21);
const ADD = Int32Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32));

/** @param {Uint8Array} bytes @returns {string} 32 small letters and digits */
export function md5(bytes) {
	const whole = bytes.length - (bytes.length % 64);
	// The rest, a 1 bit, zeros, and the length in bits.
	const end = new Uint8Array(bytes.length % 64 < 56 ? 64 : 128);
	end.set(bytes.subarray(whole));
	end[bytes.length % 64] = 0x80;
	const endView = new DataView(end.buffer);
	endView.setUint32(end.length - 8, bytes.length * 8, true);
	endView.setUint32(end.length - 4, Math.floor(bytes.length / 2 ** 29), true);

	const state = Int32Array.of(0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476);
	const words = new Int32Array(16);
	const add = (view, length) => {
		for (let at = 0; at < length; at += 64) {
			for (let i = 0; i < 16; i++) {
				words[i] = view.getInt32(at + i * 4, true);
			}
			mix(state, words);
		}
	};
	add(new DataView(bytes.buffer, bytes.byteOffset, bytes.length), whole);
	add(endView, end.length);
	return [...new Uint8Array(state.buffer)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Written out like this because a large app has half a million blocks. */
function mix(state, words) {
	let a = state[0], b = state[1], c = state[2], d = state[3];
	for (let i = 0; i < 64; i++) {
		let f, word;
		if (i < 16) {
			f = (b & c) | (~b & d);
			word = i;
		} else if (i < 32) {
			f = (d & b) | (~d & c);
			word = (5 * i + 1) & 15;
		} else if (i < 48) {
			f = b ^ c ^ d;
			word = (3 * i + 5) & 15;
		} else {
			f = c ^ (b | ~d);
			word = (7 * i) & 15;
		}
		const sum = (a + f + ADD[i] + words[word]) | 0;
		const shift = SHIFTS[(i >> 4) * 4 + (i & 3)];
		a = d;
		d = c;
		c = b;
		b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
	}
	state[0] += a;
	state[1] += b;
	state[2] += c;
	state[3] += d;
}
