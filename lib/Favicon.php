<?php

namespace Ynamite\ViteRex;

use rex;

final class Favicon
{
    public static function iconSettings(array $cfg): array
    {
        $transformations = [];
        foreach (['desktop', 'dark', 'touch', 'manifest'] as $group) {
            $prefix = 'favicon_' . $group . '_';
            $value = static fn(string $key): string => (string) ($cfg[$prefix . $key] ?? Config::defaultFor($prefix . $key));
            $transformations[$group] = [
                'type' => $value('type'),
                'backgroundColor' => $value('bg') !== '' ? $value('bg') : '#ffffff',
                'backgroundRadius' => (float) $value('radius') / 100,
                'imageScale' => (float) $value('scale') / 100,
                'brightness' => (float) $value('brightness') / 100,
            ];
        }
        return [
            'desktop' => [
                'regularIconTransformation' => $transformations['desktop'],
                'darkIconType' => $cfg['favicon_dark_icon'] ?? Config::defaultFor('favicon_dark_icon'),
                'darkIconTransformation' => $transformations['dark'],
            ],
            'touch' => ['transformation' => $transformations['touch']],
            'webAppManifest' => ['transformation' => $transformations['manifest']],
        ];
    }

    public static function metaTags(): string
    {
        $shortName = Config::get('favicon_short_name');
        return self::buildMetaTags(
            Config::get('favicon_theme_color'),
            $shortName !== '' ? $shortName : (string) rex::getServerName(),
        );
    }

    public static function buildMetaTags(string $themeColor, string $shortName): string
    {
        $tags = [];
        if ($themeColor !== '') {
            $tags[] = '<meta name="theme-color" content="' . rex_escape($themeColor) . '" />';
        }
        $tags[] = '<meta name="apple-mobile-web-app-title" content="' . rex_escape($shortName) . '" />';
        return implode("\n", $tags);
    }
}
