<?php

/** @var rex_addon $this */

use Ynamite\ViteRex\Config;
use Ynamite\ViteRex\Csp;
use Ynamite\ViteRex\FaviconStore;
use Ynamite\ViteRex\FaviconValidator;
use Ynamite\ViteRex\Server;

if (!rex::getUser()->isAdmin()) {
    echo rex_view::error(rex_i18n::msg('viterex_no_permission'));
    return;
}

// rex_i18n::msg() already HTML-escapes; rawMsg() is used where the text leaves as JSON or carries markup.
$l = static fn(string $key): string => rex_i18n::msg($key);
$stored = FaviconValidator::settings(Config::all())['values'];
$v = static fn(string $key): string => rex_escape($stored[$key]);
$siteName = (string) rex::getServerName();

// --- State handed to the editor script ---------------------------------------

$dirs = FaviconStore::sourceDirs();
$sources = [];
$sourceWarnings = [];
foreach (FaviconValidator::SLOTS as $slot) {
    $path = FaviconStore::find($dirs, $slot);
    if ($path !== null && filesize($path) > FaviconValidator::MAX_SOURCE_BYTES) {
        $sourceWarnings[] = rex_escape(basename($path)) . ': ' . $l('viterex_favicon_too_large');
        continue;
    }
    $bytes = $path !== null ? rex_file::get($path) : null;
    if ($bytes === null) {
        continue;
    }
    $type = pathinfo($path, PATHINFO_EXTENSION);
    $sources[$slot] = [
        'name' => basename($path),
        'type' => $type,
        'folder' => trim(substr(dirname($path), strlen(rtrim(rex_path::base(), '/'))), '/'),
        'dataUrl' => 'data:' . ($type === 'svg' ? 'image/svg+xml' : 'image/png') . ';base64,' . base64_encode($bytes),
    ];
}

// The backup file is only offered when it holds something the database doesn't.
$backupRaw = FaviconStore::readBackup($dirs) ?? [];
$backupChecked = FaviconValidator::settings($backupRaw);
$backup = array_diff_key(array_intersect_key($backupChecked['values'], $backupRaw), array_flip($backupChecked['errors']));
$backupDiffers = array_diff_assoc($backup, $stored) !== [];

$generated = [];
foreach (FaviconValidator::GENERATED as $name) {
    if (is_file(rex_path::frontend($name))) {
        $generated[] = $name;
    }
}
$icoPath = rex_path::frontend('favicon.ico');

$msgKeys = [
    'choose', 'replace', 'saving', 'saved', 'session_expired', 'too_large', 'not_svg_or_png',
    'png_no_color', 'generated_at', 'generated_on', 'never_generated', 'save_failed', 'preview_failed', 'source_unreadable', 'not_saved_yet', 'invalid_settings',
];
$state = [
    'sources' => (object) $sources,
    'siteName' => $siteName,
    'slots' => FaviconValidator::SLOTS,
    'sourceFolder' => trim(substr(rtrim($dirs[0], '/'), strlen(rtrim(rex_path::base(), '/'))), '/'),
    'backup' => $backupDiffers ? $backup : null,
    'generatedAt' => is_file($icoPath) ? filemtime($icoPath) : null,
    'files' => $generated,
    'maxSourceBytes' => FaviconValidator::MAX_SOURCE_BYTES,
    'saveUrl' => rex_url::backendPage('viterex_addon/favicon', rex_api_viterex_favicon::getUrlParams(), false),
    'msg' => array_combine($msgKeys, array_map(static fn(string $key): string => rex_i18n::rawMsg('viterex_favicon_' . $key), $msgKeys)),
];

// --- Control builders --------------------------------------------------------

$segment = static function (string $name, array $options, string $current, string $label) use ($l): string {
    $html = '<div class="vf-seg" role="radiogroup" aria-label="' . $l($label) . '">';
    foreach ($options as $value => $key) {
        $html .= '<label><input type="radio" name="' . rex_escape($name) . '" value="' . rex_escape($value) . '"'
            . ($current === $value ? ' checked' : '') . '><span>' . $l($key) . '</span></label>';
    }
    return $html . '</div>';
};

$color = static function (string $key, string $label, bool $optional = false) use ($l, $v): string {
    $id = 'vf-' . $key;
    return '<div class="vf-field"><label for="' . $id . '">' . $l($label) . '</label><span class="vf-color">'
        . '<input type="color" data-color-for="' . $key . '" aria-label="' . $l($label) . '" tabindex="-1">'
        . '<input type="text" class="form-control" id="' . $id . '" name="settings[' . $key . ']" value="' . $v($key) . '"'
        . ' pattern="#[0-9a-fA-F]{6}" maxlength="7" spellcheck="false" placeholder="' . ($optional ? '–' : '#rrggbb') . '"'
        . ($optional ? '' : ' required') . '></span></div>';
};

$range = static function (string $key, string $label, int $max) use ($l, $v): string {
    $id = 'vf-' . $key;
    return '<div class="vf-field vf-range"><label for="' . $id . '">' . $l($label) . '</label>'
        . '<input type="range" id="' . $id . '" name="settings[' . $key . ']" min="0" max="' . $max . '" step="1" value="' . $v($key) . '"></div>';
};

$text = static function (string $key, string $label, string $placeholder) use ($l, $v): string {
    $id = 'vf-' . $key;
    return '<div class="vf-field"><label for="' . $id . '">' . $l($label) . '</label>'
        . '<input type="text" class="form-control" id="' . $id . '" name="settings[' . $key . ']" value="' . $v($key) . '"'
        . ' maxlength="100" placeholder="' . rex_escape($placeholder) . '"></div>';
};

$types = [
    'none' => 'viterex_favicon_type_none', 'background' => 'viterex_favicon_type_background',
    'brightness' => 'viterex_favicon_type_brightness', 'invert' => 'viterex_favicon_type_invert',
];
$transform = static function (string $group) use ($segment, $color, $range, $types, $stored): string {
    $prefix = 'favicon_' . $group . '_';
    return '<div class="vf-transform">'
        . $segment('settings[' . $prefix . 'type]', $types, $stored[$prefix . 'type'], 'viterex_field_favicon_type')
        . '<div class="vf-when-background">'
        . $color($prefix . 'bg', 'viterex_field_favicon_bg')
        . $range($prefix . 'radius', 'viterex_field_favicon_radius', 100)
        . $range($prefix . 'scale', 'viterex_field_favicon_scale', 100)
        . '</div><div class="vf-when-brightness">'
        . $range($prefix . 'brightness', 'viterex_field_favicon_brightness', 200)
        . '</div></div>';
};

$file = static function (string $slot, string $label, bool $removable = true) use ($l): string {
    return '<div class="vf-field vf-own" data-own="' . $slot . '"><span class="vf-own-label">' . $l($label) . '</span>'
        . '<span class="vf-own-thumb" data-thumb="' . $slot . '"></span>'
        . '<label class="btn btn-default btn-xs vf-file"><span data-file-label="' . $slot . '">' . $l('viterex_favicon_choose') . '</span>'
        . '<input type="file" data-slot="' . $slot . '" data-label="' . $l($label) . '" accept=".svg,.png,image/svg+xml,image/png" aria-label="' . $l($label) . ': ' . $l('viterex_favicon_choose') . '"></label>'
        . ($removable ? '<button type="button" class="btn btn-default btn-xs" data-remove="' . $slot . '" aria-label="' . $l($label) . ': ' . $l('viterex_favicon_remove') . '">' . $l('viterex_favicon_remove') . '</button>' : '')
        . '</div>';
};

$section = static function (string $title, string $body, string $name): string {
    $fragment = new rex_fragment();
    $fragment->setVar('class', 'edit', false);
    $fragment->setVar('title', rex_i18n::msg($title), false);
    $fragment->setVar('body', '<div class="vf-section" data-section="' . $name . '">' . $body . '</div>', false);
    return $fragment->parse('core/page/section.php');
};
$row = static fn(string $settings, string $preview): string
    => '<div class="vf-row"><div class="vf-settings">' . $settings . '</div><div class="vf-preview">' . $preview . '</div></div>';

// --- Notices -----------------------------------------------------------------

foreach ($sourceWarnings as $warning) {
    echo rex_view::warning($warning);
}
if (Server::isProductionDeployment() || Server::isStagingDeployment()) {
    echo rex_view::warning(rex_i18n::msg('viterex_favicon_stage_warning'));
}
if ($backupDiffers) {
    echo rex_view::info(
        rex_i18n::msg('viterex_favicon_backup_notice')
        . ' <button type="button" class="btn btn-default btn-xs" data-load-backup form="viterex-favicon">'
        . rex_i18n::msg('viterex_favicon_backup_load') . '</button>',
    );
}

// --- Sections ----------------------------------------------------------------

$host = rex_escape((string) (parse_url((string) rex::getServer(), PHP_URL_HOST) ?: $siteName));
$site = '<span data-text="siteName">' . rex_escape($siteName) . '</span>';

$sourceBody = '<div class="vf-source">'
    . '<span class="vf-source-thumb" data-thumb="favicon"></span>'
    . '<div class="vf-source-meta"><strong data-source-name>' . rex_escape($sources['favicon']['name'] ?? '') . '</strong>'
    . '<span class="vf-source-empty">' . $l('viterex_favicon_source_empty') . '</span>'
    . '<small data-source-info></small><small data-generated></small></div>'
    . '<div class="vf-source-color">' . $color('favicon_fg_color', 'viterex_field_favicon_fg_color', true)
    . '<small class="vf-hint" data-png-hint hidden>' . $l('viterex_favicon_png_no_color') . '</small></div>'
    . '<label class="btn btn-primary vf-file"><span data-file-label="favicon">'
    . $l(isset($sources['favicon']) ? 'viterex_favicon_replace' : 'viterex_favicon_choose') . '</span>'
    . '<input type="file" data-slot="favicon" data-label="' . $l('viterex_favicon_section_source') . '" accept=".svg,.png,image/svg+xml,image/png" aria-label="'
    . $l('viterex_favicon_section_source') . ': ' . $l(isset($sources['favicon']) ? 'viterex_favicon_replace' : 'viterex_favicon_choose') . '"></label>'
    . '</div>';

$darkOptions = [
    'none' => 'viterex_favicon_dark_none', 'regular' => 'viterex_favicon_dark_regular', 'specific' => 'viterex_favicon_dark_specific',
];
$desktopBody = $row(
    $segment('vf_desktop_pane', ['regular' => 'viterex_favicon_pane_regular', 'dark' => 'viterex_favicon_pane_dark'], 'regular', 'viterex_favicon_section_desktop')
    . '<div class="vf-pane" data-pane="regular">' . $transform('desktop') . '</div>'
    . '<div class="vf-pane" data-pane="dark">'
    . '<div class="vf-field"><span class="vf-own-label">' . $l('viterex_field_favicon_dark_icon') . '</span>'
    . $segment('settings[favicon_dark_icon]', $darkOptions, $stored['favicon_dark_icon'], 'viterex_field_favicon_dark_icon') . '</div>'
    . '<div class="vf-when-specific">' . $file('favicon-dark', 'viterex_favicon_own_dark') . '</div>'
    . '<div class="vf-when-dark">' . $transform('dark') . '</div>'
    . '</div>',
    '<div class="vf-tabs" aria-hidden="true">'
    . '<div class="vf-tab vf-tab--light"><span class="vf-icon" data-preview="desktop"></span>' . $site . '</div>'
    . '<div class="vf-tab vf-tab--dark"><span class="vf-icon" data-preview="desktopDark"></span>' . $site . '</div>'
    . '</div>'
    . '<div class="vf-google" aria-hidden="true"><span class="vf-icon" data-preview="desktop"></span>'
    . '<span class="vf-google-site">' . $site . '<small>https://' . $host . '</small></span>'
    . '<b>' . $site . '</b><p>' . $l('viterex_favicon_google_snippet') . '</p></div>',
);

$touchBody = $row(
    $transform('touch')
    . $text('favicon_app_title', 'viterex_field_favicon_app_title', $stored['favicon_short_name'] !== '' ? $stored['favicon_short_name'] : $siteName)
    . $file('favicon-touch', 'viterex_favicon_own_touch'),
    '<div class="vf-home vf-home--ios" aria-hidden="true"><span class="vf-icon" data-preview="touch"></span><span data-text="appTitle"></span></div>',
);

$manifestBody = $row(
    $text('favicon_name', 'viterex_field_favicon_name', $siteName)
    . $text('favicon_short_name', 'viterex_field_favicon_short_name', $siteName)
    . $color('favicon_theme_color', 'viterex_field_favicon_theme_color', true)
    . $color('favicon_manifest_bg_color', 'viterex_field_favicon_manifest_bg_color')
    . $transform('manifest')
    . $file('favicon-manifest', 'viterex_favicon_own_manifest'),
    '<div class="vf-home vf-home--android" aria-hidden="true"><span class="vf-icon" data-preview="manifest"></span><span data-text="shortName"></span></div>'
    . '<small class="vf-hint">' . $l('viterex_favicon_maskable_hint') . '</small>',
);

$markupBody = '<p class="vf-hint">' . rex_i18n::rawMsg('viterex_favicon_markup_notice') . '</p>'
    . '<textarea class="form-control vf-markup" readonly rows="1" spellcheck="false" aria-label="' . $l('viterex_favicon_section_markup') . '">'
    . rex_escape('<?= Ynamite\\ViteRex\\Favicon::metaTags() ?>') . '</textarea>';

// Stylesheet first: without it every conditional row would flash before the form is styled.
$version = '?v=' . rawurlencode($this->getVersion());
echo '<link rel="stylesheet" href="' . rex_escape($this->getAssetsUrl('favicon/viterex-favicon.css') . $version) . '"' . Csp::attr() . '>';

echo '<form id="viterex-favicon" class="viterex-favicon" novalidate data-has-source="' . (isset($sources['favicon']) ? '1' : '0') . '">';
echo $section('viterex_favicon_section_source', $sourceBody, 'source');
echo $section('viterex_favicon_section_desktop', $desktopBody, 'desktop');
echo $section('viterex_favicon_section_touch', $touchBody, 'touch');
echo $section('viterex_favicon_section_manifest', $manifestBody, 'manifest');
echo $section('viterex_favicon_section_markup', $markupBody, 'markup');
echo '<div class="vf-footer"><ul class="vf-files" data-files></ul>'
    . '<div class="vf-status" data-status role="status" aria-live="polite"></div>'
    . '<button type="submit" class="btn btn-save" data-save disabled>' . $l('viterex_favicon_save') . '</button></div>';
echo '</form>';

// --- Assets ------------------------------------------------------------------

echo '<script type="application/json" id="viterex-favicon-state"' . Csp::attr() . '>'
    . json_encode($state, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR) . '</script>';
echo '<script defer src="' . rex_escape($this->getAssetsUrl('favicon/viterex-favicon.js') . $version) . '"' . Csp::attr() . '></script>';
