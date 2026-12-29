/** Shows a page step by step: everything is darker, only the part that is explained stays bright. */
import { el } from '#aio/browser';
import { choiceTexts, inLines } from '#aio/help';
import { t } from '#aio/texts';

const GAP = 12;

/**
 * @param {Element} home where the tour is added, so it gets the same styles
 * @param {{title: string, text: string, target?: () => ?Element, link?: {name: string, url: string}, times?: {time: string, name: string, url: ?string}[]}[]} steps
 */
export function startTour(home, steps) {
	const back = document.activeElement;
	const header = headerHeight(home);
	const place0 = scrollY;
	let at = 0;

	const light = el('div', { class: 'aio-tour-light' });
	const count = el('p', { class: 'aio-tour-count' });
	const title = el('h3', { id: 'aio-tour-title', tabindex: '-1' });
	const text = el('p', { id: 'aio-tour-text' });
	const link = el('p', {});
	const times = el('ul', { class: 'aio-tour-times' });
	const previous = el('button', { type: 'button', onclick: () => go(-1) }, t('tourBack'));
	const next = el('button', { type: 'button', class: 'aio-download', onclick: () => (at === steps.length - 1 ? tour.close() : go(1)) });
	const card = el('div', { class: 'aio-tour-card' }, count, title, text, link, times,
		el('div', { class: 'aio-buttons' }, previous, next, el('button', { type: 'button', class: 'aio-tour-close', onclick: () => tour.close() }, t('tourClose'))));
	const tour = el('dialog', { class: 'aio-tour', 'aria-labelledby': title.id, 'aria-describedby': text.id }, light, card);

	const target = () => {
		const node = steps[at].target?.();
		return node?.isConnected && node.getClientRects().length ? node : null;
	};

	function go(by) {
		at += by;
		const { title: name, text: words, link: more, times: list = [] } = steps[at];
		count.textContent = t('tourCount', { step: at + 1, total: steps.length });
		title.textContent = name;
		text.textContent = inLines(words);
		link.replaceChildren(...(more ? [el('a', { href: more.url, target: '_blank', rel: 'noopener' }, more.name)] : []));
		times.replaceChildren(...list.map(({ time, name, url }) => el('li', {}, el('span', {}, time), ' ', url ? el('a', { href: url, target: '_blank', rel: 'noopener' }, name) : name)));
		previous.disabled = at === 0;
		next.textContent = t(at === steps.length - 1 ? 'tourFinish' : 'tourNext');
		show();
		title.focus({ preventScroll: true });
	}

	/** Brings the part into view, with room for the text next to it. */
	function show() {
		const node = target();
		if (node) {
			const room = innerHeight - header - card.offsetHeight - 3 * GAP;
			const space = (room - node.offsetHeight) / 2;
			const { scrollMarginTop } = node.style;
			node.style.scrollMarginTop = `${header + Math.max(GAP, space)}px`;
			node.scrollIntoView({ block: 'start', behavior: 'instant' }); // Also in themes where a part of the page scrolls.
			node.style.scrollMarginTop = scrollMarginTop;
		}
		place();
	}

	function place() {
		const node = target();
		const box = node?.getBoundingClientRect();
		light.classList.toggle('aio-tour-nothing', !box);
		const { offsetWidth: width, offsetHeight: height } = card;
		if (!box) {
			light.removeAttribute('style');
			setCard((innerWidth - width) / 2, (innerHeight - height) / 2);
			return;
		}
		const edge = 6;
		const top = Math.max(0, box.top - edge);
		const left = Math.max(0, box.left - edge);
		const bottom = Math.min(innerHeight, box.bottom + edge);
		const right = Math.min(document.documentElement.clientWidth, box.right + edge);
		Object.assign(light.style, { top: `${top}px`, left: `${left}px`, width: `${right - left}px`, height: `${Math.max(0, bottom - top)}px` });

		const x = Math.min(Math.max(GAP, left), innerWidth - width - GAP);
		if (bottom + GAP + height <= innerHeight - GAP) {
			setCard(x, bottom + GAP);
		} else if (top - GAP - height >= GAP) {
			setCard(x, top - GAP - height);
		} else if (right + GAP + width <= innerWidth - GAP) {
			setCard(right + GAP, innerHeight - height - GAP);
		} else {
			setCard(innerWidth - width - GAP, innerHeight - height - GAP); // Covers a part of something very large.
		}
	}

	function setCard(x, y) {
		Object.assign(card.style, { left: `${Math.max(0, x)}px`, top: `${Math.max(0, y)}px` });
	}

	tour.addEventListener('keydown', event => {
		if (event.target.tagName === 'A') {
			return;
		}
		if (event.key === 'ArrowRight' && at < steps.length - 1) {
			go(1);
		} else if (event.key === 'ArrowLeft' && at > 0) {
			go(-1);
		}
	});
	const again = () => place();
	addEventListener('resize', again);
	addEventListener('scroll', again, true);
	tour.addEventListener('close', () => {
		removeEventListener('resize', again);
		removeEventListener('scroll', again, true);
		tour.remove();
		scrollTo({ top: place0, behavior: 'instant' });
		back?.focus({ preventScroll: true });
	});

	home.append(tour);
	tour.showModal();
	go(0);
}

/** How much of the screen is covered at the top, by a header of the theme or the bar of WordPress. */
function headerHeight(home) {
	let height = 0;
	for (let i = 0; i < 3; i++) {
		let node = document.elementFromPoint(innerWidth / 2, height + 1);
		while (node && !/fixed|sticky/.test(getComputedStyle(node).position)) {
			node = node.parentElement;
		}
		const bottom = node && !node.contains(home) && !home.contains(node) ? node.getBoundingClientRect().bottom : 0;
		if (bottom <= height || bottom > innerHeight / 2) {
			break;
		}
		height = bottom;
	}
	return height;
}

/** The steps for choosing a console. @param {() => Element} target all consoles @param {object} own texts from the settings, see CHOICE in help.js */
export function choiceSteps(target, own) {
	const texts = choiceTexts(own);
	return [
		{ title: texts.title, text: texts.text, target },
		{ title: texts.endTitle, text: texts.endText, target },
	];
}
