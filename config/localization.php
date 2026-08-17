<?php

return [
    'supported' => array_values(array_filter(array_map(
        fn ($locale) => trim($locale),
        explode(',', env('APP_SUPPORTED_LOCALES', 'en,my'))
    ))),

    'cookie' => env('APP_LOCALE_COOKIE', 'flowdrop_locale'),
];
