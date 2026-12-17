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

    public function testBackgroundColorsAreRequiredButThemeAndIconColorsAreOptional(): void
    {
        $required = ['favicon_desktop_bg', 'favicon_dark_bg', 'favicon_touch_bg', 'favicon_manifest_bg', 'favicon_manifest_bg_color'];
        $input = array_fill_keys([...$required, 'favicon_theme_color', 'favicon_fg_color'], '');
        $this->assertEqualsCanonicalizing($required, FaviconValidator::settings($input)['errors']);
        foreach (['#aBc123', '#000000'] as $color) {
            $this->assertSame([], FaviconValidator::settings(array_fill_keys($required, $color))['errors']);
        }
    }

    public function testDropsUnknownKeysAndTrimsNames(): void
    {
        $r = FaviconValidator::settings(['public_dir' => 'x', 'favicon_name' => '  VT  ']);
        $this->assertArrayNotHasKey('public_dir', $r['values']);
        $this->assertSame('VT', $r['values']['favicon_name']);
    }

    public function testRejectsUnknownFaviconKeys(): void
    {
        $r = FaviconValidator::settings(['favicon_unknown' => '50']);
        $this->assertSame(['favicon_unknown'], $r['errors']);
        $this->assertArrayNotHasKey('favicon_unknown', $r['values']);
    }

    public function testNonScalarSettingsUseDefaultsAndReportTheirKeys(): void
    {
        $r = FaviconValidator::settings(['favicon_desktop_radius' => [], 'favicon_touch_scale' => false]);
        $this->assertSame(['favicon_desktop_radius', 'favicon_touch_scale'], $r['errors']);
        $this->assertSame('70', $r['values']['favicon_desktop_radius']);
        $this->assertSame('70', $r['values']['favicon_touch_scale']);
    }

    public function testHrefAnimationIsUnsafeButOpacityAnimationIsSafe(): void
    {
        foreach (['set', 'SeT', 'animate', 'ANIMATEMOTION', 'animateTransform'] as $element) {
            foreach (['href', 'xlink:href', 'HREF'] as $attribute) {
                $svg = '<svg xmlns="http://www.w3.org/2000/svg"><' . $element
                    . ' attributeName="' . $attribute . '" to="javascript:alert(1)"/></svg>';
                $this->assertSame('unsafe', FaviconValidator::svgError($svg), $svg);
            }
        }
        $this->assertNull(FaviconValidator::svgError('<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="opacity" to="0"/></svg>'));
    }

    public function testSourceTypeIsDecidedByContent(): void
    {
        $this->assertSame('svg', FaviconValidator::sourceType('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"/>'));
        $this->assertSame('png', FaviconValidator::sourceType(self::png(4, 3)));
        $this->assertNull(FaviconValidator::sourceType('<?php echo 1;'));
        $this->assertNull(FaviconValidator::sourceType('GIF89a'));
        $this->assertNull(FaviconValidator::sourceType(str_repeat('a', FaviconValidator::MAX_SOURCE_BYTES + 1)));
    }

    public function testGeneratedFilesMustMatchNameAndType(): void
    {
        $png = self::png(180, 180);
        $this->assertNull(FaviconValidator::generatedError('apple-touch-icon.png', $png));
        $this->assertNull(FaviconValidator::generatedError('favicon.ico', self::ico()));
        $this->assertNull(FaviconValidator::generatedError('site.webmanifest', '{"name":"x","icons":[{"src":"icon.png"}]}'));
        $this->assertNull(FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><style>@media (prefers-color-scheme: dark){path{fill:#fff}}</style><path d="M0 0"/></svg>'));
        $this->assertSame('name', FaviconValidator::generatedError('index.php', $png));
        $this->assertSame('name', FaviconValidator::generatedError('../favicon.ico', "\0\0\1\0"));
        $this->assertSame('empty', FaviconValidator::generatedError('favicon.ico', ''));
        $this->assertSame('type', FaviconValidator::generatedError('favicon.ico', $png));
        $this->assertSame('type', FaviconValidator::generatedError('site.webmanifest', '<html>'));
        $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
        $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"/>'));
    }

    public function testSourcePngNeedsReadableImageData(): void
    {
        foreach ([
            "\x89PNG\r\n\x1a\n",
            substr(self::png(4, 3), 0, 16),
            base64_decode('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
        ] as $bytes) {
            $this->assertNull(FaviconValidator::sourceType($bytes));
        }
    }

    public function testGeneratedPngsRequireTheirExactDimensions(): void
    {
        foreach ([
            'favicon-96x96.png' => 96,
            'apple-touch-icon.png' => 180,
            'web-app-manifest-192x192.png' => 192,
            'web-app-manifest-512x512.png' => 512,
        ] as $name => $size) {
            $png = self::png($size, $size);
            $this->assertNull(FaviconValidator::generatedError($name, $png), $name);
            $this->assertSame('type', FaviconValidator::generatedError($name, self::png($size - 1, $size)), $name);
            $this->assertSame('type', FaviconValidator::generatedError($name, self::png($size, $size - 1)), $name);
            $this->assertSame('type', FaviconValidator::generatedError($name, substr($png, 0, 16)), $name);
            $this->assertSame('type', FaviconValidator::generatedError($name, self::ico()), $name);
        }
    }

    public function testIcoRequiresACompleteDirectoryAndInBoundsImages(): void
    {
        $ico = self::ico();
        $png = self::png(16, 16);
        $entry = pack('CCCCvvVV', 16, 16, 0, 0, 1, 32, strlen($png), 38);
        $twoImages = pack('vvv', 0, 1, 2) . $entry . $entry . $png;
        $this->assertNull(FaviconValidator::generatedError('favicon.ico', $twoImages));
        foreach ([
            "\0\0\1\0",
            pack('vvv', 0, 2, 1) . substr($ico, 6),
            pack('vvv', 0, 1, 0),
            substr($ico, 0, 21),
            substr_replace($ico, pack('v', 2), 4, 2),
            substr_replace($ico, pack('V', strlen($ico)), 18, 4),
            substr_replace($ico, pack('V', strlen($ico)), 14, 4),
            substr($ico, 0, -1),
            substr_replace($twoImages, pack('V', strlen($twoImages)), 34, 4),
        ] as $bytes) {
            $this->assertSame('type', FaviconValidator::generatedError('favicon.ico', $bytes));
        }
    }

    public function testManifestRequiresANonEmptyListOfIconsWithStringSources(): void
    {
        foreach ([
            'null', '[]', '{}', '{"icons":null}', '{"icons":[]}',
            '{"icons":{"icon":{"src":"icon.png"}}}',
            '{"icons":[null]}', '{"icons":["icon.png"]}', '{"icons":[{}]}',
            '{"icons":[{"src":null}]}', '{"icons":[{"src":1}]}',
            '{"icons":[{"src":"icon.png"},{"src":false}]}',
        ] as $bytes) {
            $this->assertSame('type', FaviconValidator::generatedError('site.webmanifest', $bytes), $bytes);
        }
        $this->assertNull(FaviconValidator::generatedError('site.webmanifest', '{"icons":[{"src":"a.png"},{"src":"b.png"}]}'));
    }

    public function testSvgWithDoctypeOrEntitiesIsUnsafeAsGeneratedFile(): void
    {
        $entity = '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>';
        $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', $entity));
        $this->assertSame('unsafe', FaviconValidator::svgError($entity));
        $this->assertSame('unsafe', FaviconValidator::svgError('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>'));
        $this->assertNull(FaviconValidator::svgError('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><path d="M0 0"/></svg>'));
    }

    public function testSourceTypeAcceptsSvgThatStillNeedsCleaning(): void
    {
        $this->assertSame('svg', FaviconValidator::sourceType('<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>alert(1)</script></svg>'));
        $this->assertSame('svg', FaviconValidator::sourceType('<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg xmlns="http://www.w3.org/2000/svg"/>'));
    }

    public function testActiveContentBeyondScriptsIsUnsafe(): void
    {
        $svg = static fn(string $inner): string => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">' . $inner . '</svg>';
        $unsafe = [
            $svg('<foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;"/></foreignObject>'),
            $svg('<FOREIGNOBJECT/>'),
            $svg('<img xmlns="http://www.w3.org/1999/xhtml" src="x"/>'),
            $svg('<a href="javascript:alert(1)"><rect width="1" height="1"/></a>'),
            $svg('<a xlink:href=" JaVa&#9;Script:alert(1)"><rect width="1" height="1"/></a>'),
            '<?xml-stylesheet href="x.css" type="text/css"?>' . $svg('<path d="M0 0"/>'),
        ];
        foreach ($unsafe as $bytes) {
            $this->assertSame('unsafe', FaviconValidator::svgError($bytes), $bytes);
            $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', $bytes), $bytes);
        }
    }

    public function testOrdinarySvgFeaturesStaySafe(): void
    {
        $ok = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 4 4">'
            . '<defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient><path id="p" d="M0 0h4v4z"/></defs>'
            . '<style>@media (prefers-color-scheme: dark){path{fill:#fff}}</style>'
            . '<use href="#p" fill="url(#g)"/><use xlink:href="#p"/><a href="https://example.org/"><image href="data:image/png;base64,AAAA" width="1" height="1"/></a></svg>';
        $this->assertNull(FaviconValidator::svgError($ok));
        $this->assertNull(FaviconValidator::generatedError('favicon.svg', $ok));
    }

    public function testEngineMetadataInAnotherNamespaceIsAccepted(): void
    {
        // What RealFaviconGenerator writes into every favicon.svg.
        $generated = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000"><metadata>'
            . '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:dc="http://purl.org/dc/elements/1.1/">'
            . '<rdf:Description><dc:creator>RealFaviconGenerator</dc:creator></rdf:Description></rdf:RDF></metadata>'
            . '<g id="light-icon"><path d="M0 0"/></g></svg>';
        $this->assertNull(FaviconValidator::generatedError('favicon.svg', $generated));
        $this->assertSame('unsafe', FaviconValidator::svgError('<svg xmlns="http://www.w3.org/2000/svg"><metadata><h:script xmlns:h="http://www.w3.org/1999/xhtml">x()</h:script></metadata></svg>'));
        $this->assertSame('unsafe', FaviconValidator::svgError('<svg xmlns="http://www.w3.org/2000/svg"><h:iframe xmlns:h="http://www.w3.org/1999/xhtml" src="x"/></svg>'));
    }

    public function testSvgSafetyChecksRootNamespacesAndNestedProcessingInstructions(): void
    {
        foreach ([
            '<svg/>',
            '<svg xmlns="urn:other"/>',
            '<svg xmlns="http://www.w3.org/2000/svg" href=" JaVa&#10;&#13;&#127;Script:alert(1)"/>',
            '<svg xmlns="http://www.w3.org/2000/svg"><g><?XML-STYLESHEET href="x.css"?></g></svg>',
            '<svg xmlns="http://www.w3.org/2000/svg"/><?xml-stylesheet href="x.css"?>',
        ] as $bytes) {
            $this->assertSame('svg', FaviconValidator::sourceType($bytes), $bytes);
            $this->assertSame('unsafe', FaviconValidator::svgError($bytes), $bytes);
            $this->assertSame('unsafe', FaviconValidator::generatedError('favicon.svg', $bytes), $bytes);
        }
    }

    public function testNamespaceInvalidXmlIsNotSvg(): void
    {
        $bad = '<svg xmlns="http://www.w3.org/2000/svg"><x:g/></svg>';
        $this->assertNull(FaviconValidator::sourceType($bad));
        $this->assertSame('type', FaviconValidator::svgError($bad));
        $this->assertSame('type', FaviconValidator::generatedError('favicon.svg', $bad));
    }

    public function testDuplicateExpandedAttributeNamesAreNotSvg(): void
    {
        $bad = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:a="urn:x" xmlns:b="urn:x" a:id="1" b:id="2"/>';
        $this->assertNull(FaviconValidator::sourceType($bad));
        $this->assertSame('type', FaviconValidator::svgError($bad));
        $this->assertSame('type', FaviconValidator::generatedError('favicon.svg', $bad));
    }

    public function testSvgErrorChecksTypeBeforeSafety(): void
    {
        foreach (['', '<svg>', '<html/>', '<!DOCTYPE html><html><script/></html>', '<svg xmlns:x="urn:x" x:g="1" x:g="2"><script/></svg>'] as $bad) {
            $this->assertSame('type', FaviconValidator::svgError($bad));
        }
        $this->assertSame('empty', FaviconValidator::generatedError('favicon.svg', ''));
        $this->assertSame('name', FaviconValidator::generatedError('unknown.svg', ''));
        $this->assertSame('unsafe', FaviconValidator::svgError('<svg><SCRIPT/></svg>'));
        $this->assertSame('unsafe', FaviconValidator::svgError('<svg OnLoad="x()"/>'));
    }

    public function testSvgParsingRestoresLibxmlErrorModeAndClearsErrors(): void
    {
        $previous = libxml_use_internal_errors();
        try {
            foreach ([false, true] as $internal) {
                libxml_use_internal_errors($internal);
                $this->assertSame('type', FaviconValidator::svgError('<svg><x:g/></svg>'));
                $this->assertSame($internal, libxml_use_internal_errors());
                $this->assertSame([], libxml_get_errors());
                $this->assertNull(FaviconValidator::svgError('<svg xmlns="http://www.w3.org/2000/svg"/>'));
                $this->assertSame($internal, libxml_use_internal_errors());
            }
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }

    public function testSpecificDarkIconNeedsDarkSource(): void
    {
        $values = FaviconValidator::settings(['favicon_dark_icon' => 'specific'])['values'];
        $this->assertSame(['dark_source'], FaviconValidator::crossErrors($values, ['favicon']));
        $this->assertSame([], FaviconValidator::crossErrors($values, ['favicon', 'favicon-dark']));
        $this->assertSame(['no_source'], FaviconValidator::crossErrors(FaviconValidator::settings([])['values'], []));
    }

    private static function png(int $width, int $height): string
    {
        $chunk = static fn (string $type, string $data): string =>
            pack('N', strlen($data)) . $type . $data . pack('N', crc32($type . $data));
        return "\x89PNG\r\n\x1a\n"
            . $chunk('IHDR', pack('NNCCCCC', $width, $height, 8, 6, 0, 0, 0))
            . $chunk('IDAT', gzcompress(str_repeat(str_repeat("\0", 1 + $width * 4), $height)))
            . $chunk('IEND', '');
    }

    private static function ico(): string
    {
        $png = self::png(16, 16);
        return pack('vvv', 0, 1, 1)
            . pack('CCCCvvVV', 16, 16, 0, 0, 1, 32, strlen($png), 22)
            . $png;
    }
}
