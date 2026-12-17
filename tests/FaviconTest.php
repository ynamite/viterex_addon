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

        public function testNewKeysHaveDefaults(): void
        {
            $this->assertSame('', Config::defaultFor('favicon_name'));
            $this->assertSame('', Config::defaultFor('favicon_app_title'));
            $this->assertSame('#ffffff', Config::defaultFor('favicon_manifest_bg_color'));
        }

        public function testAppTitleFallsBackToShortNameThenServerName(): void
        {
            $this->assertSame('App', Favicon::appTitle('App', 'Short', 'Server'));
            $this->assertSame('Short', Favicon::appTitle('', 'Short', 'Server'));
            $this->assertSame('Server', Favicon::appTitle('', '', 'Server'));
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

        public function testBuildMetaTagsLinksOnlyTheGeneratedFilesThatExist(): void
        {
            $this->assertSame(
                '<link rel="icon" type="image/svg+xml" href="/sub/favicon.svg" />' . "\n"
                . '<link rel="shortcut icon" href="/sub/favicon.ico" />' . "\n"
                . '<link rel="manifest" href="/sub/site.webmanifest" />' . "\n"
                . '<meta name="theme-color" content="#0059a1" />' . "\n"
                . '<meta name="apple-mobile-web-app-title" content="My App" />',
                Favicon::buildMetaTags('#0059a1', 'My App', ['site.webmanifest', 'favicon.ico', 'favicon.svg', 'index.php'], '/sub/'),
            );
            $this->assertStringNotContainsString('<link', Favicon::buildMetaTags('', 'x'));
        }
    }
}
