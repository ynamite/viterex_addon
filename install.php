<?php

use Ynamite\ViteRex\Config;
use Ynamite\ViteRex\Csp;
use Ynamite\ViteRex\Favicon;
use Ynamite\ViteRex\StubsInstaller;

// During an update, the OLD boot.php has already registered the badge
// OUTPUT_FILTER closure. It lazy-loads Badge at the end of the request —
// by then the NEW lib/Badge.php is on disk and references Csp, which the
// stale rex_autoload classmap can't resolve mid-request → fatal. Eagerly
// load classes introduced in this version that late-firing EPs may need.
if (!class_exists(Csp::class)) {
    require_once __DIR__ . '/lib/Csp.php';
}
if (!class_exists(Favicon::class)) {
    require_once __DIR__ . '/lib/Favicon.php';
}

// Seed rex_config with defaults for any unset/empty keys, then write structure.json.
// On first install everything is unset → all defaults written. On re-install,
// only previously-cleared (or never-set) keys are repopulated; user-customized
// values stay intact. Idempotent.
Config::seedDefaults();

// Push viterex_addon's own npm deps into the user's project package.json.
// Additive + version-compare merge — won't downgrade or duplicate. Lets the
// Vite plugin resolve SVGO and the favicon engine after `npm install`.
// Existing-install upgrade path; fresh installs get these via stubs/package.json.
StubsInstaller::syncPackageDeps([
    'devDependencies' => [
        '@realfavicongenerator/generate-favicon' => '^0.9.0',
        '@realfavicongenerator/image-adapter-node' => '^0.9.0',
        'svgo' => '^4.0.0',
    ],
]);
