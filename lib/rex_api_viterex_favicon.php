<?php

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
                'errors' => [rex_i18n::rawMsg('viterex_no_permission')],
            ]);
        }

        $settings = FaviconValidator::settings(rex_post('settings', 'array', []));
        $values = $settings['values'];
        $errors = [];
        foreach ($settings['errors'] as $key) {
            $errors[] = rex_i18n::rawMsg('viterex_favicon_error_setting', $this->settingLabel($key));
        }
        foreach ($values as $key => $value) {
            if (json_encode($value) === false) {
                $errors[] = rex_i18n::rawMsg('viterex_favicon_error_setting', $this->settingLabel($key));
            }
        }

        $remove = array_filter(rex_post('remove', 'array', []), static fn ($slot): bool =>
            is_string($slot) && $slot !== 'favicon' && in_array($slot, FaviconValidator::SLOTS, true));
        $sources = [];
        $upload = $_FILES['source'] ?? [];
        if (!is_array($upload) || ($upload !== [] && !is_array($upload['name'] ?? null))) {
            $errors[] = rex_i18n::rawMsg('viterex_favicon_error_source_type');
        } else {
            foreach ($upload['name'] ?? [] as $slot => $name) {
                if (!in_array($slot, FaviconValidator::SLOTS, true)) {
                    $errors[] = rex_i18n::rawMsg('viterex_favicon_error_source_type');
                    continue;
                }
                if (($upload['error'][$slot] ?? null) === UPLOAD_ERR_NO_FILE) {
                    continue;
                }
                $bytes = $this->uploadBytes($upload, $slot, FaviconValidator::MAX_SOURCE_BYTES + 1);
                $type = $bytes === null ? null : FaviconValidator::sourceType($bytes);
                if ($type === null) {
                    $errors[] = rex_i18n::rawMsg('viterex_favicon_error_source_type');
                    continue;
                }
                if ($type === 'svg') {
                    try {
                        $bytes = (new PhpOptimizer())->optimize($bytes);
                        if (FaviconValidator::svgError($bytes) !== null) {
                            throw new RuntimeException('Invalid optimized SVG');
                        }
                    } catch (Throwable) {
                        $errors[] = rex_i18n::rawMsg('viterex_favicon_error_source_type');
                        continue;
                    }
                }
                $sources[$slot] = ['type' => $type, 'bytes' => $bytes];
            }
        }

        $generated = [];
        $upload = $_FILES['generated'] ?? [];
        if (!is_array($upload) || !is_array($upload['name'] ?? null)) {
            $errors[] = rex_i18n::rawMsg('viterex_favicon_error_generated');
        } else {
            foreach ($upload['name'] as $index => $name) {
                $bytes = $this->uploadBytes($upload, $index, 5242880 + 1);
                if (!is_string($name) || $bytes === null
                    || strlen($bytes) > 5242880
                    || FaviconValidator::generatedError($name, $bytes) !== null
                    || isset($generated[$name])) {
                    $errors[] = rex_i18n::rawMsg('viterex_favicon_error_generated');
                    continue;
                }
                $generated[$name] = $bytes;
            }
        }
        if (array_diff(FaviconValidator::GENERATED, array_keys($generated)) !== []) {
            $errors[] = rex_i18n::rawMsg('viterex_favicon_error_generated');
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
            $errors[] = rex_i18n::rawMsg('viterex_favicon_error_' . $error);
        }
        if ($errors !== []) {
            $this->fail($errors);
        }

        $frontend = rex_path::frontend();
        if (!is_dir($frontend) || !is_writable($frontend)) {
            $this->fail([rex_i18n::rawMsg('viterex_favicon_error_not_writable', $frontend)]);
        }
        $paths = [];
        foreach (FaviconValidator::GENERATED as $name) {
            $paths[] = $frontend . $name;
        }
        $errors = array_merge($errors, $this->pathErrors($paths));
        $remove = array_diff($remove, array_keys($sources));
        foreach ($remove as $slot) {
            foreach ($dirs as $sourceDir) {
                foreach (['svg', 'png'] as $type) {
                    $path = $sourceDir . $slot . '.' . $type;
                    if ((file_exists($path) || is_link($path)) && (is_dir($path) || !is_writable($sourceDir))) {
                        $errors[] = rex_i18n::rawMsg('viterex_favicon_error_not_writable', $path);
                    }
                }
            }
        }
        if ($errors !== []) {
            $this->fail($errors);
        }

        // Select without creating directories until every path has passed pre-flight.
        $dir = null;
        foreach ($dirs as $candidate) {
            $parent = rtrim($candidate, '/');
            while (!file_exists($parent) && $parent !== dirname($parent)) {
                $parent = dirname($parent);
            }
            if (is_dir($parent) && is_writable($parent)) {
                $dir = $candidate;
                break;
            }
        }
        if ($dir === null) {
            $this->fail([rex_i18n::rawMsg('viterex_favicon_error_not_writable', implode(', ', $dirs))]);
        }
        $paths = [$dir . 'favicon.json'];
        foreach ($sources as $slot => $source) {
            $shadowed = FaviconStore::shadowedBy($dirs, $dir, $slot);
            if ($shadowed !== null) {
                $errors[] = rex_i18n::rawMsg('viterex_favicon_error_not_writable', $shadowed);
            }
            foreach (['svg', 'png'] as $type) {
                $paths[] = $dir . $slot . '.' . $type;
            }
        }
        $errors = array_merge($errors, $this->pathErrors($paths));
        if ($errors !== []) {
            $this->fail($errors);
        }

        $created = !is_dir($dir);
        if (FaviconStore::writableDir([$dir]) === null) {
            $this->fail([rex_i18n::rawMsg('viterex_favicon_error_not_writable', $dir)]);
        }
        if ($created) {
            @chmod($dir, rex::getDirPerm());
        }
        foreach ($sources as $slot => $source) {
            if (!FaviconStore::put($dir, $slot, $source['type'], $source['bytes'])) {
                $this->fail([rex_i18n::rawMsg('viterex_favicon_error_not_writable', $dir)]);
            }
            @chmod($dir . $slot . '.' . $source['type'], rex::getFilePerm());
            FaviconStore::remove(array_values(array_diff($dirs, [$dir])), $slot);
        }
        foreach ($remove as $slot) {
            FaviconStore::remove($dirs, $slot);
        }
        foreach ($generated as $name => $bytes) {
            $path = rex_path::frontend($name);
            if (!FaviconStore::write($path, $bytes)) {
                $this->fail([rex_i18n::rawMsg('viterex_favicon_error_not_writable', $path)]);
            }
            @chmod($path, rex::getFilePerm());
        }
        foreach ($values as $key => $value) {
            rex_config::set('viterex_addon', $key, $value);
        }
        if (!FaviconStore::writeBackup($dir, $values)) {
            rex_logger::factory()->warning('ViteRex: could not write favicon settings backup: ' . $dir . 'favicon.json');
        }
        @chmod($dir . 'favicon.json', rex::getFilePerm());

        clearstatcache(true, rex_path::frontend('favicon.ico'));
        $this->respond(rex_response::HTTP_OK, [
            'ok' => true,
            'generatedAt' => filemtime(rex_path::frontend('favicon.ico')),
            'sourceFolder' => trim(substr($dir, strlen(rex_path::base())), '/'),
        ]);
    }

    private function settingLabel(string $key): string
    {
        if (preg_match('/^favicon_(desktop|dark|touch|manifest)_(type|bg|radius|scale|brightness)$/D', $key, $match)) {
            $section = $match[1] === 'dark' ? 'viterex_favicon_pane_dark' : 'viterex_favicon_section_' . $match[1];
            return rex_i18n::rawMsg($section) . ': ' . rex_i18n::rawMsg('viterex_field_favicon_' . $match[2]);
        }
        $label = 'viterex_field_' . $key;
        return rex_i18n::hasMsg($label) ? rex_i18n::rawMsg($label) : $key;
    }

    private function pathErrors(array $paths): array
    {
        $errors = [];
        foreach ($paths as $path) {
            if (is_link($path) || (file_exists($path) && (!is_file($path) || !is_writable($path)))) {
                $errors[] = rex_i18n::rawMsg('viterex_favicon_error_not_writable', $path);
            }
        }
        return $errors;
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
