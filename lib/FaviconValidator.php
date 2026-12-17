<?php

namespace Ynamite\ViteRex;

use DOMDocument;

final class FaviconValidator
{
    public const SLOTS = ['favicon', 'favicon-dark', 'favicon-touch', 'favicon-manifest'];

    public const GENERATED = [
        'favicon.ico',
        'favicon.svg',
        'favicon-96x96.png',
        'apple-touch-icon.png',
        'web-app-manifest-192x192.png',
        'web-app-manifest-512x512.png',
        'site.webmanifest',
    ];

    public const MAX_SOURCE_BYTES = 1048576;

    /** @return array{values: array<string,string>, errors: list<string>} */
    public static function settings(array $input): array
    {
        $values = [];
        $errors = [];
        foreach (Config::keys() as $key) {
            if (!str_starts_with($key, 'favicon_')) {
                continue;
            }

            $value = array_key_exists($key, $input) ? $input[$key] : Config::defaultFor($key);
            if (!is_string($value) && !is_int($value) && !is_float($value)) {
                $values[$key] = Config::defaultFor($key);
                $errors[] = $key;
                continue;
            }

            $value = (string) $value;
            $isName = in_array($key, ['favicon_name', 'favicon_short_name', 'favicon_app_title'], true);
            if ($isName) {
                $value = trim($value);
            }
            $valid = match (true) {
                $isName => mb_strlen($value, 'UTF-8') <= 100,
                in_array($key, ['favicon_theme_color', 'favicon_fg_color'], true) =>
                    preg_match('/^(?:#[0-9a-fA-F]{6})?$/D', $value) === 1,
                str_ends_with($key, '_bg'), $key === 'favicon_manifest_bg_color' =>
                    preg_match('/^#[0-9a-fA-F]{6}$/D', $value) === 1,
                str_ends_with($key, '_type') => in_array($value, ['none', 'background', 'brightness', 'invert'], true),
                $key === 'favicon_dark_icon' => in_array($value, ['none', 'regular', 'specific'], true),
                str_ends_with($key, '_radius'), str_ends_with($key, '_scale'), str_ends_with($key, '_brightness') =>
                    preg_match('/^\d+(?:\.\d+)?$/D', $value) === 1
                    && (float) $value <= (str_ends_with($key, '_brightness') ? 200 : 100),
                default => false,
            };
            $values[$key] = $value;
            if (!$valid) {
                $errors[] = $key;
            }
        }
        foreach (array_diff_key($input, $values) as $key => $value) {
            if (is_string($key) && str_starts_with($key, 'favicon_')) {
                $errors[] = $key;
            }
        }
        return ['values' => $values, 'errors' => $errors];
    }

    public static function sourceType(string $bytes): ?string
    {
        if (strlen($bytes) > self::MAX_SOURCE_BYTES) {
            return null;
        }
        $image = @getimagesizefromstring($bytes);
        if ($image !== false && $image[2] === IMAGETYPE_PNG) {
            return 'png';
        }
        return self::parseSvg($bytes) !== null ? 'svg' : null;
    }

    public static function svgError(string $bytes): ?string
    {
        $svg = self::parseSvg($bytes);
        if ($svg === null) {
            return 'type';
        }
        return self::unsafeSvg($svg) ? 'unsafe' : null;
    }

    public static function generatedError(string $name, string $bytes): ?string
    {
        if (!in_array($name, self::GENERATED, true)) {
            return 'name';
        }
        if ($bytes === '') {
            return 'empty';
        }
        if ($name === 'favicon.svg') {
            return self::svgError($bytes);
        }
        if ($name === 'site.webmanifest') {
            $manifest = json_decode($bytes, true);
            $icons = is_array($manifest) ? ($manifest['icons'] ?? null) : null;
            if (!is_array($icons) || $icons === [] || !array_is_list($icons)) {
                return 'type';
            }
            foreach ($icons as $icon) {
                if (!is_array($icon) || !is_string($icon['src'] ?? null)) {
                    return 'type';
                }
            }
            return null;
        }
        if ($name === 'favicon.ico') {
            $length = strlen($bytes);
            if ($length < 6 || !str_starts_with($bytes, "\0\0\1\0")) {
                return 'type';
            }
            $count = unpack('vcount', $bytes, 4)['count'];
            if ($count < 1 || 6 + 16 * $count > $length) {
                return 'type';
            }
            for ($index = 0; $index < $count; ++$index) {
                $entry = unpack('Vsize/Voffset', $bytes, 6 + 16 * $index + 8);
                if ($entry['offset'] + $entry['size'] > $length) {
                    return 'type';
                }
            }
            return null;
        }
        $size = match ($name) {
            'favicon-96x96.png' => 96,
            'apple-touch-icon.png' => 180,
            'web-app-manifest-192x192.png' => 192,
            'web-app-manifest-512x512.png' => 512,
        };
        $image = @getimagesizefromstring($bytes);
        return $image !== false && $image[2] === IMAGETYPE_PNG && $image[0] === $size && $image[1] === $size
            ? null : 'type';
    }

    /**
     * @param array<string,string> $values
     * @param list<string> $slotsPresent
     * @return list<string>
     */
    public static function crossErrors(array $values, array $slotsPresent): array
    {
        $errors = [];
        if (!in_array('favicon', $slotsPresent, true)) {
            $errors[] = 'no_source';
        }
        if (($values['favicon_dark_icon'] ?? 'none') === 'specific' && !in_array('favicon-dark', $slotsPresent, true)) {
            $errors[] = 'dark_source';
        }
        return $errors;
    }

    private static function parseSvg(string $bytes): ?DOMDocument
    {
        if ($bytes === '') {
            return null;
        }
        $previous = libxml_use_internal_errors(true);
        try {
            libxml_clear_errors();
            $document = new DOMDocument();
            $document->resolveExternals = false;
            $document->substituteEntities = false;
            if (!$document->loadXML($bytes, LIBXML_NONET) || $document->documentElement?->localName !== 'svg') {
                return null;
            }
            foreach (libxml_get_errors() as $error) {
                if ($error->level >= LIBXML_ERR_ERROR) {
                    return null;
                }
            }
            // Only encodings every browser's XML parser reads the same way. libxml also decodes e.g. UTF-7,
            // where browsers fall back to UTF-8 and then see markup that was hidden from this check.
            if (!in_array(strtolower($document->xmlEncoding ?? 'utf-8'), ['utf-8', 'utf-16', 'utf-16le', 'utf-16be', 'iso-8859-1', 'us-ascii'], true)) {
                return null;
            }
            return $document;
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($previous);
        }
    }

    private static function unsafeSvg(DOMDocument $document): bool
    {
        // A root outside the SVG namespace is not an SVG image to a browser.
        if ($document->doctype !== null || $document->documentElement?->namespaceURI !== 'http://www.w3.org/2000/svg') {
            return true;
        }
        $nodes = [$document];
        while ($node = array_pop($nodes)) {
            foreach ($node->childNodes as $child) {
                $nodes[] = $child;
            }
            if ($node->nodeType === XML_PI_NODE && strtolower($node->nodeName) === 'xml-stylesheet') {
                return true;
            }
            if ($node->nodeType !== XML_ELEMENT_NODE) {
                continue;
            }
            // HTML elements are the active ones. Other namespaces stay allowed: the engine itself writes
            // RDF/Dublin Core <metadata> into favicon.svg, and editors add their own (inkscape:, sodipodi:).
            if ($node->namespaceURI === 'http://www.w3.org/1999/xhtml'
                || in_array(strtolower($node->localName), ['script', 'foreignobject'], true)) {
                return true;
            }
            $element = strtolower($node->localName);
            if ((str_starts_with($element, 'set') || str_starts_with($element, 'animate'))
                && str_ends_with(strtolower($node->getAttribute('attributeName')), 'href')) {
                return true;
            }
            foreach ($node->attributes as $attribute) {
                $name = strtolower($attribute->localName);
                if (str_starts_with($name, 'on')
                    || ($name === 'href' && str_starts_with(strtolower(preg_replace('/[\x00-\x20\x7f]/', '', $attribute->value)), 'javascript:'))) {
                    return true;
                }
            }
        }
        return false;
    }
}
