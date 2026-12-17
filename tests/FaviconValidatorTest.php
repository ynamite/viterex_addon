<?php

namespace Ynamite\ViteRex\Tests;

use PHPUnit\Framework\TestCase;
use Ynamite\ViteRex\FaviconValidator;

final class FaviconValidatorTest extends TestCase
{
    public function testDefaultsAreValid(): void
    {
        $r = FaviconValidator::settings([]);
        $this->assertSame([], $r['errors']);
        $this->assertSame('70', $r['values']['favicon_desktop_radius']);
        $this->assertSame('#ffffff', $r['values']['favicon_manifest_bg_color']);
    }

    public function testRejectsBadValuesByKey(): void
    {
        $r = FaviconValidator::settings([
            'favicon_theme_color' => 'red', 'favicon_touch_type' => 'blur',
            'favicon_dark_icon' => 'auto', 'favicon_desktop_radius' => '101',
            'favicon_manifest_brightness' => '-1', 'favicon_manifest_bg_color' => '#fff',
        ]);
        $this->assertEqualsCanonicalizing([
            'favicon_theme_color', 'favicon_touch_type', 'favicon_dark_icon',
            'favicon_desktop_radius', 'favicon_manifest_brightness', 'favicon_manifest_bg_color',
        ], $r['errors']);
    }

    public function testDropsUnknownKeysAndTrimsNames(): void
    {
        $r = FaviconValidator::settings(['public_dir' => 'x', 'favicon_name' => '  VT  ']);
        $this->assertArrayNotHasKey('public_dir', $r['values']);
        $this->assertSame('VT', $r['values']['favicon_name']);
    }

    public function testSourceTypeIsDecidedByContent(): void
    {
        $this->assertSame('svg', FaviconValidator::sourceType('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"/>'));
        $this->assertSame('png', FaviconValidator::sourceType("\x89PNG\r\n\x1a\n" . str_repeat("\0", 32)));
        $this->assertNull(FaviconValidator::sourceType('<?php echo 1;'));
        $this->assertNull(FaviconValidator::sourceType('GIF89a'));
        $this->assertNull(FaviconValidator::sourceType(str_repeat('a', FaviconValidator::MAX_SOURCE_BYTES + 1)));
    }

    public function testGeneratedFilesMustMatchNameAndType(): void
    {
        $png = "\x89PNG\r\n\x1a\n" . str_repeat("\0", 32);
        $this->assertNull(FaviconValidator::generatedError('apple-touch-icon.png', $png));
        $this->assertNull(FaviconValidator::generatedError('favicon.ico', "\0\0\1\0" . str_repeat("\0", 32)));
        $this->assertNull(FaviconValidator::generatedError('site.webmanifest', '{"name":"x","icons":[]}'));
        $this->assertNull(FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><style>@media (prefers-color-scheme: dark){path{fill:#fff}}</style><path d="M0 0"/></svg>'));
        $this->assertSame('name', FaviconValidator::generatedError('index.php', $png));
        $this->assertSame('name', FaviconValidator::generatedError('../favicon.ico', "\0\0\1\0"));
        $this->assertSame('empty', FaviconValidator::generatedError('favicon.ico', ''));
        $this->assertSame('type', FaviconValidator::generatedError('favicon.ico', $png));
        $this->assertSame('type', FaviconValidator::generatedError('site.webmanifest', '<html>'));
        $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
        $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"/>'));
    }

    public function testSpecificDarkIconNeedsDarkSource(): void
    {
        $values = FaviconValidator::settings(['favicon_dark_icon' => 'specific'])['values'];
        $this->assertSame(['dark_source'], FaviconValidator::crossErrors($values, ['favicon']));
        $this->assertSame([], FaviconValidator::crossErrors($values, ['favicon', 'favicon-dark']));
        $this->assertSame(['no_source'], FaviconValidator::crossErrors(FaviconValidator::settings([])['values'], []));
    }
}
