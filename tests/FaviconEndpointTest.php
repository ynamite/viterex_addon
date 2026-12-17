<?php

namespace Ynamite\ViteRex\Tests;

use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\TestCase;

#[RunTestsInSeparateProcesses]
final class FaviconEndpointTest extends TestCase
{
    protected function setUp(): void
    {
        require_once __DIR__ . '/fixtures/favicon-endpoint.php';
        require_once __DIR__ . '/../lib/rex_api_viterex_favicon.php';
    }

    public function testSettingErrorsUseTranslatedLabels(): void
    {
        $method = new \ReflectionMethod(\rex_api_viterex_favicon::class, 'settingLabel');
        $endpoint = new \rex_api_viterex_favicon();
        foreach (['en_gb', 'de_de'] as $locale) {
            \rex_i18n::$messages = [];
            foreach (file(__DIR__ . '/../lang/' . $locale . '.lang', FILE_IGNORE_NEW_LINES) as $line) {
                if (str_contains($line, ' = ')) {
                    [$key, $value] = explode(' = ', $line, 2);
                    \rex_i18n::$messages[$key] = $value;
                }
            }
            $expected = $locale === 'en_gb'
                ? ['Desktop browsers & Google: Corner radius', 'Dark mode: Brightness', 'iOS home screen: Image size', 'Android & web app manifest: Background', 'App name']
                : ['Desktop-Browser & Google: Eckenradius', 'Dark Mode: Helligkeit', 'iOS-Homescreen: Bildgrösse', 'Android & Web-App-Manifest: Hintergrund', 'App-Name'];
            foreach (['favicon_desktop_radius', 'favicon_dark_brightness', 'favicon_touch_scale', 'favicon_manifest_bg', 'favicon_name'] as $index => $key) {
                $this->assertSame($expected[$index], $method->invoke($endpoint, $key));
            }
            $this->assertSame('favicon_unknown', $method->invoke($endpoint, 'favicon_unknown'));
        }
    }

    public function testPathChecksRejectSymlinksAndDirectoriesButAllowMissingFiles(): void
    {
        $dir = sys_get_temp_dir() . '/viterex-endpoint-' . bin2hex(random_bytes(8));
        mkdir($dir);
        try {
            file_put_contents($dir . '/regular', 'x');
            symlink($dir . '/regular', $dir . '/link');
            $method = new \ReflectionMethod(\rex_api_viterex_favicon::class, 'pathErrors');
            $this->assertSame(['not writable: ' . $dir . '/link', 'not writable: ' . $dir], $method->invoke(
                new \rex_api_viterex_favicon(),
                [$dir . '/missing', $dir . '/regular', $dir . '/link', $dir],
            ));
        } finally {
            unlink($dir . '/link');
            unlink($dir . '/regular');
            rmdir($dir);
        }
    }
}
