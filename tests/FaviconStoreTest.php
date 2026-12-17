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

    public function testPutRejectsUnknownSlotsAndTypesWithoutWriting(): void
    {
        [$a] = $this->dirs();
        $this->assertFalse(FaviconStore::put($a, 'other', 'svg', 'x'));
        $this->assertFalse(FaviconStore::put($a, 'favicon', 'php', 'x'));
        $this->assertSame(['.', '..'], scandir($a));
    }

    public function testRemoveIgnoresUnknownSlotsAndDirectories(): void
    {
        [$a] = $this->dirs();
        file_put_contents($a . 'other.svg', 'keep');
        FaviconStore::remove([$a], 'other');
        $this->assertFileExists($a . 'other.svg');
        $this->assertSame('keep', file_get_contents($a . 'other.svg'));
        mkdir($a . 'favicon.svg');
        FaviconStore::remove([$a], 'favicon');
        $this->assertDirectoryExists($a . 'favicon.svg');
    }

    public function testRemoveIgnoresUnlinkFailure(): void
    {
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('Root can unlink files in read-only directories.');
        }
        [$a] = $this->dirs();
        file_put_contents($a . 'favicon.svg', 'keep');
        chmod($a, 0o555);
        FaviconStore::remove([$a], 'favicon');
        $this->assertFileExists($a . 'favicon.svg');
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
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('Root can write to read-only directories.');
        }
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

    public function testBackupPrefersNewestCopyRegardlessOfDirectoryOrder(): void
    {
        [$a, $b] = $this->dirs();
        FaviconStore::writeBackup($a, ['favicon_name' => 'old']);
        FaviconStore::writeBackup($b, ['favicon_name' => 'new']);
        touch($a . 'favicon.json', 1700000000);
        touch($b . 'favicon.json', 1700000010);

        $this->assertSame(['favicon_name' => 'new'], FaviconStore::readBackup([$a, $b]));
        $this->assertSame(['favicon_name' => 'new'], FaviconStore::readBackup([$b, $a]));
    }

    public function testBackupPrefersEarlierDirectoryWhenModificationTimesTie(): void
    {
        [$a, $b] = $this->dirs();
        FaviconStore::writeBackup($a, ['favicon_name' => 'first']);
        FaviconStore::writeBackup($b, ['favicon_name' => 'second']);
        touch($a . 'favicon.json', 1700000000);
        touch($b . 'favicon.json', 1700000000);

        $this->assertSame(['favicon_name' => 'first'], FaviconStore::readBackup([$a, $b]));
        $this->assertSame(['favicon_name' => 'second'], FaviconStore::readBackup([$b, $a]));
    }

    public function testBackupSkipsInvalidCopiesEvenWhenNewer(): void
    {
        [$a, $b] = $this->dirs();
        FaviconStore::writeBackup($b, ['favicon_name' => 'valid']);
        touch($b . 'favicon.json', 1700000000);

        foreach (['{invalid', 'null', '"text"', '[]', '["a"]'] as $json) {
            file_put_contents($a . 'favicon.json', $json);
            touch($a . 'favicon.json', 1700000010);
            $this->assertSame(['favicon_name' => 'valid'], FaviconStore::readBackup([$a, $b]));
            $this->assertSame(['favicon_name' => 'valid'], FaviconStore::readBackup([$b, $a]));
            $this->assertNull(FaviconStore::readBackup([$a]));
        }
    }

    public function testBackupSkipsUnreadableCopiesEvenWhenNewer(): void
    {
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('Root can read files without read permissions.');
        }
        [$a, $b] = $this->dirs();
        FaviconStore::writeBackup($a, ['favicon_name' => 'unreadable']);
        FaviconStore::writeBackup($b, ['favicon_name' => 'valid']);
        touch($a . 'favicon.json', 1700000010);
        touch($b . 'favicon.json', 1700000000);
        chmod($a . 'favicon.json', 0o000);

        $this->assertSame(['favicon_name' => 'valid'], FaviconStore::readBackup([$a, $b]));
        $this->assertNull(FaviconStore::readBackup([$a]));
    }

    public function testBackupKeepsUnicodeAndSlashesReadable(): void
    {
        [$a] = $this->dirs();
        $this->assertTrue(FaviconStore::writeBackup($a, ['favicon_name' => 'Zürich / App']));
        $this->assertSame("{\n    \"favicon_name\": \"Zürich / App\"\n}", file_get_contents($a . 'favicon.json'));
    }

    public function testShadowedByReportsOnlyEarlierUnremovableCopies(): void
    {
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('Root can write to read-only directories.');
        }
        [$a, $b] = $this->dirs();
        file_put_contents($a . 'favicon.svg', '<svg/>');
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $b, 'favicon'));
        chmod($a, 0o555);
        $this->assertSame($a . 'favicon.svg', FaviconStore::shadowedBy([$a, $b], $b, 'favicon'));
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $b, 'favicon-dark'));
        $this->assertNull(FaviconStore::shadowedBy([$a, $b], $a, 'favicon'));
        $this->assertNull(FaviconStore::shadowedBy([$b, $a], $b, 'favicon'));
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
        if (function_exists('posix_geteuid') && posix_geteuid() === 0) {
            $this->markTestSkipped('Root can write to read-only directories.');
        }
        [$a] = $this->dirs();
        file_put_contents($a . 'favicon.ico', 'old');
        chmod($a, 0o555);
        $this->assertFalse(FaviconStore::write($a . 'favicon.ico', 'new-bytes'));
        chmod($a, 0o755);
        $this->assertSame('old', file_get_contents($a . 'favicon.ico'));
    }

    public function testWriteCleansOnlyOldTemporaryFilesForItsTarget(): void
    {
        [$a] = $this->dirs();
        $a .= 'site[1]/';
        mkdir($a);
        $path = $a . 'favicon.ico';
        file_put_contents($path . '.old.tmp', 'old');
        touch($path . '.old.tmp', time() - 3601);
        file_put_contents($path . '.fresh.tmp', 'fresh');
        file_put_contents($a . 'favicon.svg.old.tmp', 'other');
        touch($a . 'favicon.svg.old.tmp', time() - 7200);
        mkdir($path . '.dir.tmp');
        touch($path . '.dir.tmp', time() - 7200);
        $this->assertTrue(FaviconStore::write($path, 'new'));
        $this->assertFileDoesNotExist($path . '.old.tmp');
        $this->assertFileExists($path . '.fresh.tmp');
        $this->assertFileExists($a . 'favicon.svg.old.tmp');
        $this->assertDirectoryExists($path . '.dir.tmp');
    }
}
