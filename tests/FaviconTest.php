<?php

namespace {
    // Standalone tests have no REDAXO bootstrap; mirror rex_escape's HTML strategy.
    if (!function_exists('rex_escape')) {
        function rex_escape($value, $strategy = 'html')
        {
            return htmlspecialchars($value, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        }
    }
}

namespace Ynamite\ViteRex\Tests {
    use PHPUnit\Framework\TestCase;
    use Ynamite\ViteRex\Config;
    use Ynamite\ViteRex\Favicon;

    final class FaviconTest extends TestCase
    {
        public function testForegroundColorDefaultsToOriginalColors(): void
        {
            $this->assertContains('favicon_fg_color', Config::keys());
            $this->assertSame('', Config::defaultFor('favicon_fg_color'));
        }

        public function testIconSettingsUseRfgDefaults(): void
        {
            $desktop = ['type' => 'none', 'backgroundColor' => '#ffffff', 'backgroundRadius' => 0.7, 'imageScale' => 0.7, 'brightness' => 1.0];
            $touch = [...$desktop, 'backgroundRadius' => 0.0];
            $this->assertSame([
                'desktop' => ['regularIconTransformation' => $desktop, 'darkIconType' => 'none', 'darkIconTransformation' => $desktop],
                'touch' => ['transformation' => $touch],
                'webAppManifest' => ['transformation' => $touch],
            ], Favicon::iconSettings([]));
            $this->assertSame(Favicon::iconSettings([]), Favicon::iconSettings(array_combine(
                Config::keys(), array_map(Config::defaultFor(...), Config::keys()),
            )));
        }

        public function testIconSettingsConvertPercentagesForEveryPlatform(): void
        {
            $cfg = ['favicon_dark_icon' => 'specific'];
            foreach (['desktop', 'dark', 'touch', 'manifest'] as $group) {
                $cfg += [
                    "favicon_{$group}_type" => 'background', "favicon_{$group}_bg" => '#123abc',
                    "favicon_{$group}_radius" => '25', "favicon_{$group}_scale" => '0',
                    "favicon_{$group}_brightness" => '200',
                ];
            }
            $settings = Favicon::iconSettings($cfg);
            $expected = ['type' => 'background', 'backgroundColor' => '#123abc', 'backgroundRadius' => 0.25, 'imageScale' => 0.0, 'brightness' => 2.0];
            $this->assertSame($expected, $settings['desktop']['regularIconTransformation']);
            $this->assertSame($expected, $settings['desktop']['darkIconTransformation']);
            $this->assertSame('specific', $settings['desktop']['darkIconType']);
            $this->assertSame($expected, $settings['touch']['transformation']);
            $this->assertSame($expected, $settings['webAppManifest']['transformation']);
            $this->assertSame('#ffffff', Favicon::iconSettings(['favicon_touch_bg' => ''])['touch']['transformation']['backgroundColor']);
        }

        public function testBuildMetaTagsIncludesThemeColorAndShortName(): void
        {
            $this->assertSame(
                '<meta name="theme-color" content="#0059a1" />' . "\n"
                . '<meta name="apple-mobile-web-app-title" content="My App" />',
                Favicon::buildMetaTags('#0059a1', 'My App'),
            );
        }

        public function testEmptyThemeColorOmitsItsTag(): void
        {
            $this->assertSame(
                '<meta name="apple-mobile-web-app-title" content="" />',
                Favicon::buildMetaTags('', ''),
            );
        }

        public function testBuildMetaTagsEscapesBothAttributeValues(): void
        {
            $this->assertSame(
                '<meta name="theme-color" content="&quot;&lt;&amp;&gt;" />' . "\n"
                . '<meta name="apple-mobile-web-app-title" content="App &quot;A&quot; &amp; &lt;B&gt; &#039;C&#039;" />',
                Favicon::buildMetaTags('"<&>', 'App "A" & <B> \'C\''),
            );
        }
    }
}
