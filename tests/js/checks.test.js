import test from 'node:test';
import assert from 'node:assert/strict';
import { conflictsBetween } from '#aio-admin/checks';

const entry = (name, system, paths, models = []) => ({ item: { name, models }, system, paths });

test('only downloads that can be ticked together conflict', () => {
	const models = [{ id: 'old' }, { id: 'new' }];
	assert.deepEqual(conflictsBetween([entry('A', 'any', ['x']), entry('B', 'any', ['X'])], []), [{ path: 'X', items: ['A', 'B'] }]);
	assert.deepEqual(conflictsBetween([entry('A', 'windows', ['x']), entry('B', 'linux', ['x'])], []), []);
	assert.deepEqual(conflictsBetween([entry('A', 'any', ['x'], ['old']), entry('B', 'any', ['x'], ['new'])], models), []);
	assert.equal(conflictsBetween([entry('A', 'any', ['x'], ['old']), entry('B', 'any', ['x'])], models).length, 1);
});

test('two downloads on one card always meet', () => {
	const file = (id, card, system = 'any') => ({ item: { id, card, name: id.toUpperCase(), models: [] }, system, paths: ['x'] });
	assert.deepEqual(conflictsBetween([file('a', ''), file('b', 'a')], []), [{ path: 'x', items: ['A', 'B'], oneCard: true }]);
	assert.deepEqual(conflictsBetween([file('a', ''), file('b', 'a'), file('c', '')], []), [{ path: 'x', items: ['A', 'B', 'C'] }]);
});

test('files for different choices of a dropdown never meet, but those of two dropdowns do', () => {
	const file = (name, section, system) => ({ item: { name, section, models: [] }, system, paths: ['x'] });
	assert.deepEqual(conflictsBetween([file('A', 'one', 'option-eu'), file('B', 'one', 'option-us')], []), []);
	assert.deepEqual(conflictsBetween([file('A', 'one', 'option-eu'), file('B', 'one', 'option-eu')], []).map(({ items }) => items), [['A', 'B']]);
	assert.deepEqual(conflictsBetween([file('A', 'one', 'option-eu'), file('B', 'one', 'option-us'), file('C', 'two', 'option-us')], []).map(({ items }) => items), [['A', 'C'], ['B', 'C']]);
	assert.deepEqual(conflictsBetween([file('A', 'one', 'option-eu'), file('B', 'two', 'any')], []).length, 1);
});
