<?php
require_once __DIR__ . '/../php/example.php';

$data = schema_example();
$names = fn(string $slug) => array_column(AIO_Store::live($slug)['items'] ?? [], 'name');
$rename = function (array $data, string $name): array {
	$data['items'][0]['name'] = $name;
	return $data;
};

check('create', AIO_Store::create('test-a', $data, 1) === true);
check('a name can be used once', is_wp_error(AIO_Store::create('test-a', $data, 1)));
check('not live before publishing', AIO_Store::live('test-a') === null);
$draft = AIO_Store::draft('test-a');
check('draft is complete', $draft['data'] === $data, $draft);

$rev = AIO_Store::publish('test-a', $draft['rev'], 1);
check('publish', is_int($rev) && $rev > $draft['rev'], $rev);
check('live is the draft', AIO_Store::live('test-a') === $data);

$old = $rev;
$rev = AIO_Store::save_draft('test-a', $rename($data, 'New'), $old, 1);
check('save gives a new number', is_int($rev) && $rev > $old, $rev);
check('saving does not change live', $names('test-a') === ['USB Loader GX']);

$late = AIO_Store::save_draft('test-a', $rename($data, 'Late'), $old, 1);
check('a second editor is refused', is_wp_error($late) && $late->get_error_code() === 'aio_conflict');
check('the first save is kept', AIO_Store::draft('test-a')['data']['items'][0]['name'] === 'New');
check('publishing an old state is refused', is_wp_error(AIO_Store::publish('test-a', $old, 1)));

$more = $rename($data, 'New');
$extra = fn(string $id) => array_merge($data['items'][0], ['id' => $id, 'name' => strtoupper($id)]);
$more['items'][] = $extra('two');
$rev = AIO_Store::save_draft('test-a', $more, $rev, 1);
$rev = AIO_Store::publish('test-a', $rev, 1);
$next = $more;
$next['items'][0]['folder'] = 'x';
$next['items'][1] = $extra('three');
$rev = AIO_Store::save_draft('test-a', $next, $rev, 1);
$changes = AIO_Store::changes('test-a');
check('changes', array_intersect_key($changes, ['added' => 1, 'changed' => 1, 'removed' => 1]) === ['added' => ['THREE'], 'changed' => ['New'], 'removed' => ['TWO']], $changes);
check('no settings change listed', $changes['settings'] === false);

check('discard with an old number', is_wp_error(AIO_Store::discard('test-a', $rev - 1, 1)) && AIO_Store::draft('test-a')['rev'] === $rev);
$rev = AIO_Store::discard('test-a', $rev, 1);
check('discard', AIO_Store::draft('test-a')['data'] === $more && AIO_Store::draft('test-a')['rev'] === $rev);
$none = AIO_Store::changes('test-a');
check('nothing changed after discard', !$none['added'] && !$none['changed'] && !$none['removed'] && !$none['settings']);
$renamed = $more;
$renamed['zipName'] = 'Other';
$rev = AIO_Store::save_draft('test-a', $renamed, $rev, 1);
check('a changed zip name is noticed', AIO_Store::changes('test-a')['settings'] === true);
$rev = AIO_Store::discard('test-a', AIO_Store::draft('test-a')['rev'], 1);

// Saved by version 0.1.3, which did not know some fields.
$before = $more;
unset($before['description'], $before['shopTitle'], $before['items'][0]['warning'], $before['items'][1]['warning']);
$rev = AIO_Store::save_draft('test-a', $before, $rev, 1);
$rev = AIO_Store::publish('test-a', $rev, 1);
$rev = AIO_Store::save_draft('test-a', $rename($more, 'Edited'), $rev, 1);
$changes = AIO_Store::changes('test-a');
$nothing = ['added' => [], 'on' => [], 'off' => [], 'changed' => [], 'removed' => [], 'settings' => false, 'visible' => null];
check('after an update of the plugin, only what someone changed is listed', $changes === array_replace($nothing, ['changed' => ['Edited']]), $changes);

// Shown and hidden
$rev = AIO_Store::publish('test-a', $rev, 1);
$hidden = AIO_Store::draft('test-a')['data'];
$hidden['visible'] = false;
$hidden['items'][0]['enabled'] = !$hidden['items'][0]['enabled'];
$rev = AIO_Store::save_draft('test-a', $hidden, $rev, 1);
$changes = AIO_Store::changes('test-a');
check('hiding is not just "changed"', $changes['visible'] === false && $changes['settings'] === false && $changes['changed'] === [] && count([...$changes['on'], ...$changes['off']]) === 1, $changes);
$hidden['items'][0]['name'] = 'Renamed too';
$rev = AIO_Store::save_draft('test-a', $hidden, $rev, 1);
$changes = AIO_Store::changes('test-a');
check('a download that was changed as well is in both', $changes['changed'] === ['Renamed too'] && count([...$changes['on'], ...$changes['off']]) === 1, $changes);
$rev = AIO_Store::publish('test-a', $rev, 1);
check('hidden stays hidden: nothing to say', AIO_Store::changes('test-a') === $nothing, AIO_Store::changes('test-a'));
$hidden['visible'] = true;
$rev = AIO_Store::save_draft('test-a', $hidden, $rev, 1);
check('shown again', AIO_Store::changes('test-a')['visible'] === true);
$rev = AIO_Store::publish('test-a', $rev, 1);

for ($i = 1; $i <= 31; $i++) {
	$rev = AIO_Store::save_draft('test-a', $rename($data, "V$i"), $rev, 1);
	$rev = AIO_Store::publish('test-a', $rev, 1);
}
$history = AIO_Store::history('test-a');
check('30 versions are kept', count($history) === 30, count($history));
check('newest first, with user and time', $history[0]['user'] === 'admin' && strtotime($history[0]['time']) > time() - 60, $history[0]);

$v30 = $history[1]['id'];
AIO_Store::restore('test-a', $v30, 1);
check('restore is live at once', $names('test-a') === ['V30']);
check('an unchanged draft follows', AIO_Store::draft('test-a')['data']['items'][0]['name'] === 'V30');
check('restore is in the history', count(AIO_Store::history('test-a')) === 30 && AIO_Store::history('test-a')[0]['id'] > $history[0]['id']);

$rev = AIO_Store::save_draft('test-a', $rename($data, 'Unfinished'), AIO_Store::draft('test-a')['rev'], 1);
AIO_Store::restore('test-a', AIO_Store::history('test-a')[1]['id'], 1);
check('an unfinished draft is kept', AIO_Store::draft('test-a')['data']['items'][0]['name'] === 'Unfinished');
check('unknown version', is_wp_error(AIO_Store::restore('test-a', 999999, 1)));

AIO_Store::create('test-b', $data, 1);
check('a version of another console is refused', is_wp_error(AIO_Store::restore('test-b', AIO_Store::history('test-a')[0]['id'], 1)));
$list = array_column(AIO_Store::list(), null, 'slug');
check('list', $list['test-a']['unpublished'] === true && $list['test-b']['live'] === false && $list['test-b']['items'] === 1, $list);

AIO_Store::delete('test-a');
AIO_Store::delete('test-b');
check('delete', AIO_Store::draft('test-a') === null && AIO_Store::history('test-a') === []);

// The guide of version 0.1, which every site had from the start
$old_guide = ['guideName' => 'Wii Hacks Guide', 'guideUrl' => 'https://wii.hacks.guide/get-started'];
$before = AIO_Store::draft('wii');
$mine = $data;
$mine['help'] = array_replace($data['help'], $old_guide, ['zip' => 'Mine']);
if ($before) {
	AIO_Store::delete('wii');
}
AIO_Store::create('wii', $mine, 1);
AIO_Store::publish('wii', 1, 1);
AIO_Store::forget_old_guide();
$new = AIO_Store::draft('wii');
check('the old guide is gone, own texts stay', $new['data']['help'] === array_replace($data['help'], ['zip' => 'Mine']) && AIO_Store::live('wii') === $new['data'] && $new['rev'] === 2, $new);
check('nothing looks unpublished', array_column(AIO_Store::list(), 'unpublished', 'slug')['wii'] === false);
$mine['help']['guideName'] = 'Own name';
AIO_Store::save_draft('wii', $mine, 2, 1);
AIO_Store::forget_old_guide();
check('an own guide stays', AIO_Store::draft('wii')['data'] === $mine);
AIO_Store::delete('wii');
if ($before) {
	AIO_Store::create('wii', $before['data'], 0);
	AIO_Store::publish('wii', 1, 0);
}
