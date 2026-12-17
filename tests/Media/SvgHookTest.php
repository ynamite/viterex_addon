<?php

namespace Ynamite\ViteRex\Tests\Media;

use PHPUnit\Framework\TestCase;
use Ynamite\ViteRex\Media\SvgHook;
use Ynamite\ViteRex\Svg\PhpOptimizer;

final class SvgHookTest extends TestCase
{
    public function testIllustratorEntitiesAreResolvedBeforeCleaning(): void
    {
        $svg = <<<'SVG'
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
<!ENTITY ns_extend "http://ns.adobe.com/Extensibility/1.0/">
<!ENTITY ns_ai 'http://ns.adobe.com/AdobeIllustrator/10.0/'>
<!ENTITY label "Illustrator">
]><svg xmlns="http://www.w3.org/2000/svg" xmlns:x="&ns_extend;" xmlns:i="&ns_ai;" viewBox="0 0 10 10"><title>&label;</title><path d="M0 0h10v10z"/></svg>
SVG;
        foreach ([$svg, str_replace('<title>', '<style><![CDATA[.a{fill:#f00}]]></style><title>', $svg)] as $export) {
            $resolved = SvgHook::resolveEntities($export);
            $this->assertNotNull($resolved);
            $this->assertStringNotContainsString('<!DOCTYPE', $resolved);
            $this->assertStringNotContainsString('&ns_', $resolved);
            $this->assertStringContainsString('xmlns:x="http://ns.adobe.com/Extensibility/1.0/"', $resolved);
            $this->assertStringContainsString('<title>Illustrator</title>', $resolved);
            $safe = SvgHook::neutralize((new PhpOptimizer())->optimize($resolved));
            $this->assertNotSame('<svg xmlns="http://www.w3.org/2000/svg"/>', $safe);
            $this->assertStringContainsString('<path', $safe);
        }
    }

    public function testUnsafeEntityDeclarationsAreNeverResolved(): void
    {
        foreach ([
            '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]>',
            '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]>',
            '<!DOCTYPE svg [<!ENTITY x PUBLIC "id" "https://example.org/entity">]>',
            '<!DOCTYPE svg [<!ENTITY % x "value">]>',
            '<!DOCTYPE svg [<!ENTITY x "&amp;">]>',
            '<!DOCTYPE svg [<!ENTITY x "%nested;">]>',
            '<!DOCTYPE svg [<!ENTITY x "value"><!ELEMENT svg ANY>]>',
            '<!DOCTYPE svg SYSTEM "https://example.org/svg.dtd">',
        ] as $doctype) {
            $svg = $doctype . '<svg xmlns="http://www.w3.org/2000/svg">&x;</svg>';
            $this->assertNull(SvgHook::resolveEntities($svg), $doctype);
        }
        $svg = '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>';
        $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize((new PhpOptimizer())->optimize($svg)));
    }

    public function testNeutralizesEntityHiddenScript(): void
    {
        $svg = '<!DOCTYPE svg [<!ENTITY x "<script>alert(1)</script>">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>';

        $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize($svg));
    }

    public function testNeutralizesEventHandler(): void
    {
        $svg = '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>';

        $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize($svg));
    }

    public function testLeavesCleanSvgUnchanged(): void
    {
        $svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 3"><path d="M0 0"/></svg>';

        $this->assertSame($svg, SvgHook::neutralize($svg));
    }

    public function testNeutralizesMalformedSvg(): void
    {
        foreach (['<svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg><junk'] as $svg) {
            $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize($svg));
        }
    }

    public function testNeutralizesMalformedResolvedEntityWithScript(): void
    {
        $svg = '<!DOCTYPE svg [<!ENTITY x "--">]><svg xmlns="http://www.w3.org/2000/svg"><!-- &x; --><script>alert(1)</script></svg>';
        $resolved = SvgHook::resolveEntities($svg);
        $this->assertNotNull($resolved);
        $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize((new PhpOptimizer())->optimize($resolved)));
    }

    public function testEncodingsThatBrowsersReadDifferentlyAreBlanked(): void
    {
        // libxml decodes the UTF-7 run to "<!--" … "-->" and sees a comment; a browser reads UTF-8 and runs the script.
        $utf7 = '<?xml version="1.0" encoding="UTF-7"?><svg xmlns="http://www.w3.org/2000/svg">+ADwAIQAtAC0-<script>alert(1)</script>+AC0ALQA+-</svg>';
        $this->assertSame('<svg xmlns="http://www.w3.org/2000/svg"/>', SvgHook::neutralize($utf7));
        $latin1 = '<?xml version="1.0" encoding="ISO-8859-1"?><svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>';
        $this->assertSame($latin1, SvgHook::neutralize($latin1));
        foreach (['UTF-16LE' => "\xFF\xFE", 'UTF-16BE' => "\xFE\xFF"] as $encoding => $bom) {
            $utf16 = $bom . mb_convert_encoding('<?xml version="1.0" encoding="' . $encoding . '"?><svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>', $encoding, 'UTF-8');
            $this->assertSame($utf16, SvgHook::neutralize($utf16), $encoding);
        }
    }
}
