<?php

namespace Ynamite\ViteRex\Tests\Media;

use PHPUnit\Framework\TestCase;
use Ynamite\ViteRex\Media\SvgHook;

final class SvgHookTest extends TestCase
{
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

    public function testLeavesMalformedSvgUnchanged(): void
    {
        $this->assertSame('<svg', SvgHook::neutralize('<svg'));
    }
}
