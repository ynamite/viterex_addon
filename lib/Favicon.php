<?php

namespace Ynamite\ViteRex;

use rex;

final class Favicon
{
    public static function appTitle(string $appTitle, string $shortName, string $serverName): string
    {
        return $appTitle !== '' ? $appTitle : ($shortName !== '' ? $shortName : $serverName);
    }

    public static function metaTags(): string
    {
        return self::buildMetaTags(
            Config::get('favicon_theme_color'),
            self::appTitle(Config::get('favicon_app_title'), Config::get('favicon_short_name'), (string) rex::getServerName()),
        );
    }

    public static function buildMetaTags(string $themeColor, string $appTitle): string
    {
        $tags = [];
        if ($themeColor !== '') {
            $tags[] = '<meta name="theme-color" content="' . rex_escape($themeColor) . '" />';
        }
        $tags[] = '<meta name="apple-mobile-web-app-title" content="' . rex_escape($appTitle) . '" />';
        return implode("\n", $tags);
    }
}
