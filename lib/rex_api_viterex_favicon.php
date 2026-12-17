<?php

use MathiasReker\PhpSvgOptimizer\Service\Facade\SvgOptimizerFacade;
use Ynamite\ViteRex\FaviconStore;
use Ynamite\ViteRex\FaviconValidator;
use Ynamite\ViteRex\Svg\PhpOptimizer;

class rex_api_viterex_favicon extends rex_api_function
{
    public function requiresCsrfProtection(): bool
    {
        return true;
    }

    public function execute(): never
    {
        if (!rex::getUser()?->isAdmin()) {
            $this->respond(rex_response::HTTP_FORBIDDEN, [
                'ok' => false,
                'errors' => [rex_i18n::msg('viterex_no_permission')],
            ]);
        }

        $settings = FaviconValidator::settings(rex_post('settings', 'array', []));
        $values = $settings['values'];
        $errors = [];
        foreach ($settings['errors'] as $key) {
            $errors[] = rex_i18n::msg('viterex_favicon_error_setting', $key);
        }
        foreach ($values as $key => $value) {
            if (json_encode($value) === false) {
                $errors[] = rex_i18n::msg('viterex_favicon_error_setting', $key);
            }
        }

        $remove = array_filter(rex_post('remove', 'array', []), static fn ($slot): bool =>
            is_string($slot) && $slot !== 'favicon' && in_array($slot, FaviconValidator::SLOTS, true));
        $sources = [];
        $upload = $_FILES['source'] ?? [];
        if (!is_array($upload) || ($upload !== [] && !is_array($upload['name'] ?? null))) {
            $errors[] = rex_i18n::msg('viterex_favicon_error_source_type');
        } else {
            foreach ($upload['name'] ?? [] as $slot => $name) {
                if (!in_array($slot, FaviconValidator::SLOTS, true)) {
                    $errors[] = rex_i18n::msg('viterex_favicon_error_source_type');
                    continue;
                }
                if (($upload['error'][$slot] ?? null) === UPLOAD_ERR_NO_FILE) {
                    continue;
                }
                $bytes = $this->uploadBytes($upload, $slot, FaviconValidator::MAX_SOURCE_BYTES + 1);
                $type = $bytes === null ? null : FaviconValidator::sourceType($bytes);
                if ($type === null) {
                    $errors[] = rex_i18n::msg('viterex_favicon_error_source_type');
                    continue;
                }
                if ($type === 'svg') {
                    try {
                        $optimized = (new PhpOptimizer())->optimize($bytes);
                        // PhpOptimizer hides failures by returning the input; verify unchanged results directly.
                        if ($optimized === $bytes
                            && SvgOptimizerFacade::fromString($bytes)->withAllRules()->optimize()->getContent() !== $bytes) {
                            throw new RuntimeException('SVG optimization failed');
                        }
                        $bytes = $optimized;
                        if (FaviconValidator::sourceType($bytes) !== 'svg') {
                            throw new RuntimeException('Invalid optimized SVG');
                        }
                    } catch (Throwable) {
                        $errors[] = rex_i18n::msg('viterex_favicon_error_source_type');
                        continue;
                    }
                }
                $sources[$slot] = ['type' => $type, 'bytes' => $bytes];
            }
        }

        $generated = [];
        $upload = $_FILES['generated'] ?? [];
        if (!is_array($upload) || !is_array($upload['name'] ?? null)) {
            $errors[] = rex_i18n::msg('viterex_favicon_error_generated');
        } else {
            foreach ($upload['name'] as $index => $name) {
                $bytes = $this->uploadBytes($upload, $index);
                if (!is_string($name) || $bytes === null
                    || FaviconValidator::generatedError($name, $bytes) !== null
                    || isset($generated[$name])) {
                    $errors[] = rex_i18n::msg('viterex_favicon_error_generated');
                    continue;
                }
                $generated[$name] = $bytes;
            }
        }
        if (array_diff(FaviconValidator::GENERATED, array_keys($generated)) !== []) {
            $errors[] = rex_i18n::msg('viterex_favicon_error_generated');
        }

        $dirs = FaviconStore::sourceDirs();
        $slotsPresent = [];
        foreach (FaviconValidator::SLOTS as $slot) {
            if (isset($sources[$slot])
                || (!in_array($slot, $remove, true) && FaviconStore::find($dirs, $slot) !== null)) {
                $slotsPresent[] = $slot;
            }
        }
        foreach (FaviconValidator::crossErrors($values, $slotsPresent) as $error) {
            $errors[] = rex_i18n::msg('viterex_favicon_error_' . $error);
        }
        if ($errors !== []) {
            $this->fail($errors);
        }

        $frontend = rex_path::frontend();
        if (!is_dir($frontend) || !is_writable($frontend)) {
            $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', $frontend)]);
        }
        $paths = [];
        foreach (FaviconValidator::GENERATED as $name) {
            $paths[] = $frontend . $name;
        }
        foreach ($paths as $path) {
            if (is_link($path) || (file_exists($path) && (!is_file($path) || !is_writable($path)))) {
                $errors[] = rex_i18n::msg('viterex_favicon_error_not_writable', $path);
            }
        }
        $remove = array_diff($remove, array_keys($sources));
        foreach ($remove as $slot) {
            foreach ($dirs as $sourceDir) {
                foreach (['svg', 'png'] as $type) {
                    $path = $sourceDir . $slot . '.' . $type;
                    if ((file_exists($path) || is_link($path)) && (is_dir($path) || !is_writable($sourceDir))) {
                        $errors[] = rex_i18n::msg('viterex_favicon_error_not_writable', $path);
                    }
                }
            }
        }
        if ($errors !== []) {
            $this->fail($errors);
        }

        $dir = FaviconStore::writableDir($dirs);
        if ($dir === null) {
            $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', implode(', ', $dirs))]);
        }
        $paths = [$dir . 'favicon.json'];
        foreach ($sources as $slot => $source) {
            foreach (['svg', 'png'] as $type) {
                $paths[] = $dir . $slot . '.' . $type;
            }
        }
        foreach ($paths as $path) {
            if (is_link($path) || (file_exists($path) && (!is_file($path) || !is_writable($path)))) {
                $errors[] = rex_i18n::msg('viterex_favicon_error_not_writable', $path);
            }
        }
        if ($errors !== []) {
            $this->fail($errors);
        }

        foreach ($sources as $slot => $source) {
            if (!FaviconStore::put($dir, $slot, $source['type'], $source['bytes'])) {
                $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', $dir)]);
            }
        }
        try {
            foreach ($remove as $slot) {
                FaviconStore::remove($dirs, $slot);
            }
        } catch (RuntimeException $exception) {
            $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', $exception->getMessage())]);
        }
        foreach ($generated as $name => $bytes) {
            if (!rex_file::put($frontend . $name, $bytes)) {
                $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', $frontend . $name)]);
            }
        }
        foreach ($values as $key => $value) {
            rex_config::set('viterex_addon', $key, $value);
        }
        if (!FaviconStore::writeBackup($dir, $values)) {
            $this->fail([rex_i18n::msg('viterex_favicon_error_not_writable', $dir . 'favicon.json')]);
        }

        clearstatcache(true, rex_path::frontend('favicon.ico'));
        $this->respond(rex_response::HTTP_OK, [
            'ok' => true,
            'generatedAt' => filemtime(rex_path::frontend('favicon.ico')),
        ]);
    }

    private function uploadBytes(array $upload, int|string $key, ?int $limit = null): ?string
    {
        $tmp = $upload['tmp_name'][$key] ?? null;
        if (($upload['error'][$key] ?? null) !== UPLOAD_ERR_OK || !is_string($tmp) || !is_uploaded_file($tmp)) {
            return null;
        }
        $bytes = @file_get_contents($tmp, false, null, 0, $limit);
        return $bytes === false ? null : $bytes;
    }

    private function fail(array $errors): never
    {
        $this->respond('422 Unprocessable Entity', ['ok' => false, 'errors' => array_values(array_unique($errors))]);
    }

    private function respond(string $status, array $body): never
    {
        rex_response::cleanOutputBuffers();
        rex_response::setStatus($status);
        rex_response::sendJson($body);
        exit;
    }
}
