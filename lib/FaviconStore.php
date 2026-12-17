<?php

namespace Ynamite\ViteRex;

final class FaviconStore
{
    public static function find(array $dirs, string $slot): ?string
    {
        foreach ($dirs as $dir) {
            foreach (['svg', 'png'] as $type) {
                $path = $dir . $slot . '.' . $type;
                if (is_file($path)) {
                    return $path;
                }
            }
        }
        return null;
    }

    public static function writableDir(array $dirs): ?string
    {
        clearstatcache();
        foreach ($dirs as $dir) {
            if ((is_dir($dir) || @mkdir($dir, 0o755, true)) && is_writable($dir)) {
                return $dir;
            }
        }
        return null;
    }

    public static function shadowedBy(array $dirs, string $dir, string $slot): ?string
    {
        clearstatcache();
        foreach ($dirs as $other) {
            if ($other === $dir) {
                break;
            }
            if (!is_writable($other)) {
                $path = self::find([$other], $slot);
                if ($path !== null) {
                    return $path;
                }
            }
        }
        return null;
    }

    public static function write(string $path, string $bytes): bool
    {
        $parent = dirname($path);
        foreach (@scandir($parent) ?: [] as $entry) {
            if (!str_starts_with($entry, basename($path) . '.') || !str_ends_with($entry, '.tmp')) {
                continue;
            }
            $leftover = $parent . '/' . $entry;
            $modified = @filemtime($leftover);
            if (is_file($leftover) && $modified !== false && $modified < time() - 3600) {
                @unlink($leftover);
            }
        }
        $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
        if (@file_put_contents($tmp, $bytes) === strlen($bytes) && @rename($tmp, $path)) {
            return true;
        }
        @unlink($tmp);
        return false;
    }

    public static function put(string $dir, string $slot, string $type, string $bytes): bool
    {
        if (!in_array($slot, FaviconValidator::SLOTS, true) || !in_array($type, ['svg', 'png'], true)) {
            return false;
        }
        if (!self::write($dir . $slot . '.' . $type, $bytes)) {
            return false;
        }
        $other = $dir . $slot . '.' . ($type === 'svg' ? 'png' : 'svg');
        return !file_exists($other) || @unlink($other);
    }

    public static function remove(array $dirs, string $slot): void
    {
        if (!in_array($slot, FaviconValidator::SLOTS, true)) {
            return;
        }
        foreach ($dirs as $dir) {
            foreach (['svg', 'png'] as $type) {
                $path = $dir . $slot . '.' . $type;
                if (is_file($path)) {
                    @unlink($path);
                }
            }
        }
    }

    public static function readBackup(array $dirs): ?array
    {
        $backup = null;
        $newest = null;
        foreach ($dirs as $dir) {
            $path = $dir . 'favicon.json';
            if (is_file($path)) {
                $modified = @filemtime($path);
                $json = @file_get_contents($path);
                $values = $json === false ? null : json_decode($json, true);
                if (is_array($values) && $values !== [] && !array_is_list($values) && $modified !== false && ($newest === null || $modified > $newest)) {
                    $backup = $values;
                    $newest = $modified;
                }
            }
        }
        return $backup;
    }

    public static function writeBackup(string $dir, array $values): bool
    {
        ksort($values);
        $json = json_encode($values, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        return $json !== false && self::write($dir . 'favicon.json', $json);
    }

    public static function sourceDirs(): array
    {
        return [
            \rex_path::base(Config::get('assets_source_dir') . '/img/'),
            \rex_path::addonData('viterex_addon', 'favicon/'),
        ];
    }
}
