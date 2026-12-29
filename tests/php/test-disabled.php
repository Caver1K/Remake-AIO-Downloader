<?php
// Some hosting panels switch these PHP functions off. Calling them would then stop the page.
$code = 'define("ABSPATH", "/"); require $argv[1] . "includes/class-aio-proxy.php"; AIO_Proxy::long_task(true); AIO_Proxy::long_task(false); echo "fine";';
$run = [PHP_BINARY, '-d', 'disable_functions=set_time_limit,ignore_user_abort,ini_set', '-r', $code, '--', AIO_DIR];
$answer = (string) shell_exec(implode(' ', array_map('escapeshellarg', $run)) . ' 2>&1');
check('works without set_time_limit', $answer === 'fine', $answer);
foreach (glob(AIO_DIR . 'includes/*.php') as $file) {
	$calls = preg_match_all('/(?<!function_exists\(\')\b(set_time_limit|ignore_user_abort|disk_free_space)\(/', file_get_contents($file));
	check(basename($file) . ' calls them in one place only', $calls <= (['class-aio-proxy.php' => 2, 'class-aio-cache.php' => 1][basename($file)] ?? 0), $calls);
}
