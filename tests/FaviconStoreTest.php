<?php

namespace Ynamite\ViteRex\Tests;

use PHPUnit\Framework\TestCase;
use Ynamite\ViteRex\FaviconStore;

final class FaviconStoreTest extends TestCase
{
    private array $directories = [];

    private function dirs(): array
    {
        $dirs = [];
        for ($i = 0; $i < 2; ++$i) {
            $dir = sys_get_temp_dir() . '/viterex-favicon-' . bin2hex(random_bytes(8)) . '/';
            mkdir($dir);
            $this->directories[] = $dir;
            $dirs[] = $dir;
        }
        return $dirs;
    }

    protected function tearDown(): void
    {
        foreach ($this->directories as $dir) {
            chmod($dir, 0o755);
            $entries = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
                \RecursiveIteratorIterator::CHILD_FIRST,
            );
            foreach ($entries as $entry) {
                if ($entry->isDir()) {
                    chmod($entry->getPathname(), 0o755);
                    rmdir($entry->getPathname());
                } else {
                    unlink($entry->getPathname());
                }
            }
            rmdir($dir);
        }
    }

    public function testFindPrefersFirstDirThenSvg(): void
    {
        [$a, $b] = $this->dirs();
        file_put_contents($b . 'favicon.svg', '<svg/>');
        $this->assertSame($b . 'favicon.svg', FaviconStore::find([$a, $b], 'favicon'));
        file_put_contents($a . 'favicon.png', 'x');
        $this->assertSame($a . 'favicon.png', FaviconStore::find([$a, $b], 'favicon'));
        file_put_contents($a . 'favicon.svg', '<svg/>');
        $this->assertSame($a . 'favicon.svg', FaviconStore::find([$a, $b], 'favicon'));
        $this->assertNull(FaviconStore::find([$a, $b], 'favicon-dark'));
    }

    public function testPutReplacesTheOtherExtension(): void
    {
        [$a] = $this->dirs();
        file_put_contents($a . 'favicon-touch.png', 'x');
        $this->assertTrue(FaviconStore::put($a, 'favicon-touch', 'svg', '<svg/>'));
        $this->assertFileExists($a . 'favicon-touch.svg');
        $this->assertFileDoesNotExist($a . 'favicon-touch.png');
    }

    public function testRemoveDeletesInEveryDir(): void
    {
        [$a, $b] = $this->dirs();
        file_put_contents($a . 'favicon-dark.svg', '<svg/>');
        file_put_contents($b . 'favicon-dark.png', 'x');
        FaviconStore::remove([$a, $b], 'favicon-dark');
        $this->assertNull(FaviconStore::find([$a, $b], 'favicon-dark'));
    }

    public function testWritableDirSkipsUnwritable(): void
    {
        [$a, $b] = $this->dirs();
        chmod($a, 0o555);
        $this->assertSame($b, FaviconStore::writableDir([$a, $b]));
        chmod($b, 0o555);
        $this->assertNull(FaviconStore::writableDir([$a, $b]));
        chmod($a, 0o755); chmod($b, 0o755);
    }

    public function testWritableDirCreatesMissingDir(): void
    {
        [$a] = $this->dirs();
        $this->assertSame($a . 'img/', FaviconStore::writableDir([$a . 'img/']));
        $this->assertDirectoryExists($a . 'img/');
    }

    public function testBackupRoundTrip(): void
    {
        [$a, $b] = $this->dirs();
        $this->assertNull(FaviconStore::readBackup([$a, $b]));
        $this->assertTrue(FaviconStore::writeBackup($b, ['favicon_name' => 'VT', 'favicon_desktop_type' => 'none']));
        $this->assertSame(['favicon_desktop_type' => 'none', 'favicon_name' => 'VT'], FaviconStore::readBackup([$a, $b]));
    }

    public function testShadowedByReportsUnremovableCopyInAnotherDir(): void
    {
        [$a, $b] = $this->dirs();
        file_put_contents($a . 'favicon.svg', '<svg/>');
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $b, 'favicon'));
        chmod($a, 0o555);
        $this->assertSame($a . 'favicon.svg', FaviconStore::shadowedBy([$a, $b], $b, 'favicon'));
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $b, 'favicon-dark'));
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $a, 'favicon'));
        chmod($a, 0o755);
    }

    public function testWriteReplacesAtomicallyAndLeavesNoTempFile(): void
    {
        [$a] = $this->dirs();
        file_put_contents($a . 'favicon.ico', 'old');
        $this->assertTrue(FaviconStore::write($a . 'favicon.ico', 'new-bytes'));
        $this->assertSame('new-bytes', file_get_contents($a . 'favicon.ico'));
        $this->assertSame(['favicon.ico'], array_values(array_diff(scandir($a), ['.', '..'])));
    }

    public function testWriteFailsWithoutTouchingTheExistingFile(): void
    {
        [$a] = $this->dirs();
        file_put_contents($a . 'favicon.ico', 'old');
        chmod($a, 0o555);
        $this->assertFalse(FaviconStore::write($a . 'favicon.ico', 'new-bytes'));
        chmod($a, 0o755);
        $this->assertSame('old', file_get_contents($a . 'favicon.ico'));
    }
}
