<?php

abstract class rex_api_function {}

class rex_i18n
{
    public static array $messages = ['viterex_favicon_error_not_writable' => 'not writable: {0}'];

    public static function hasMsg(string $key): bool
    {
        return isset(self::$messages[$key]);
    }

    public static function rawMsg(string $key, string ...$values): string
    {
        $message = self::$messages[$key] ?? $key;
        foreach ($values as $index => $value) {
            $message = str_replace('{' . $index . '}', $value, $message);
        }
        return $message;
    }
}
