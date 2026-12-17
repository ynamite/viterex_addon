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

    public static function baseUrl(string $frontendUrl, string $scriptName): string
    {
        if (str_starts_with($frontendUrl, '/') || str_contains($frontendUrl, '://')) {
            return rtrim($frontendUrl, '/') . '/';
        }
        // Not dirname(): on Windows it returns "\\" for "/index.php".
        $parts = explode('/', str_replace('\\', '/', $scriptName));
        array_pop($parts);
        $parts = array_filter($parts, static fn (string $part): bool => $part !== '' && $part !== '.');
        foreach (explode('/', $frontendUrl) as $part) {
            if ($part === '..') {
                array_pop($parts);
            } elseif ($part !== '' && $part !== '.') {
                $parts[] = $part;
            }
        }
        return '/' . ($parts === [] ? '' : implode('/', $parts) . '/');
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
        $files = [];
        foreach (array_keys(self::LINKS) as $file) {
            if (is_file(rex_path::frontend($file))) {
                $files[$file] = filemtime(rex_path::frontend($file));
            }
        }
        return self::buildMetaTags(
            Config::get('favicon_theme_color'),
            self::appTitle(Config::get('favicon_app_title'), Config::get('favicon_short_name'), (string) rex::getServerName()),
            $files,
            // On the command line SCRIPT_NAME is a file system path, not a URL.
            self::baseUrl(rex_url::frontend(), PHP_SAPI === 'cli' ? '/index.php' : (string) ($_SERVER['SCRIPT_NAME'] ?? '/index.php')),
        );
    }

    /**
     * @param array<string,int|string> $files generated file names (from LINKS) mapped to versions
     * @param string $base URL of the webroot, with trailing slash
     */
    public static function buildMetaTags(string $themeColor, string $appTitle, array $files = [], string $base = '/'): string
    {
        $tags = [];
        foreach (self::LINKS as $file => $tag) {
            if (array_key_exists($file, $files)) {
                $tags[] = sprintf($tag, rex_escape($base . $file . '?v=' . $files[$file]));
            }
        }
        if ($themeColor !== '') {
            $tags[] = '<meta name="theme-color" content="' . rex_escape($themeColor) . '" />';
        }
        $tags[] = '<meta name="apple-mobile-web-app-title" content="' . rex_escape($appTitle) . '" />';
        return implode("\n", $tags);
    }
}
