<?php

namespace Ynamite\ViteRex;

use rex;
use rex_path;
use rex_url;

final class Favicon
{
    public static function appTitle(string $appTitle, string $shortName, string $serverName): string
    {
        return $appTitle !== '' ? $appTitle : ($shortName !== '' ? $shortName : $serverName);
    }

    /** Tag per generated file, in the order RealFaviconGenerator emits them. */
    private const LINKS = [
        'favicon-96x96.png' => '<link rel="icon" type="image/png" href="%s" sizes="96x96" />',
        'favicon.svg' => '<link rel="icon" type="image/svg+xml" href="%s" />',
        'favicon.ico' => '<link rel="shortcut icon" href="%s" />',
        'apple-touch-icon.png' => '<link rel="apple-touch-icon" sizes="180x180" href="%s" />',
        'site.webmanifest' => '<link rel="manifest" href="%s" />',
    ];

    /**
     * Everything favicon-related for the <head>: icon and manifest links for the generated files that exist
     * in the webroot, theme color (when set) and the app title. One call replaces hand-written tags.
     */
    public static function metaTags(): string
    {
        return self::buildMetaTags(
            Config::get('favicon_theme_color'),
            self::appTitle(Config::get('favicon_app_title'), Config::get('favicon_short_name'), (string) rex::getServerName()),
            array_filter(array_keys(self::LINKS), static fn(string $file): bool => is_file(rex_path::frontend($file))),
            rex_url::frontend(),
        );
    }

    /**
     * @param list<string>|array<int,string> $files generated files to link (names from LINKS)
     * @param string $base URL of the webroot, with trailing slash
     */
    public static function buildMetaTags(string $themeColor, string $appTitle, array $files = [], string $base = '/'): string
    {
        $tags = [];
        foreach (self::LINKS as $file => $tag) {
            if (in_array($file, $files, true)) {
                $tags[] = sprintf($tag, rex_escape($base . $file));
            }
        }
        if ($themeColor !== '') {
            $tags[] = '<meta name="theme-color" content="' . rex_escape($themeColor) . '" />';
        }
        $tags[] = '<meta name="apple-mobile-web-app-title" content="' . rex_escape($appTitle) . '" />';
        return implode("\n", $tags);
    }
}
