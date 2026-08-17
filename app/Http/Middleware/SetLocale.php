<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\App;

class SetLocale
{
    public function handle(Request $request, Closure $next)
    {
        $locale = $this->resolveLocale($request);
        App::setLocale($locale);

        if ($request->hasSession()) {
            $request->session()->put('locale', $locale);
        }

        $response = $next($request);
        $response->headers->set('Content-Language', str_replace('_', '-', $locale));

        if (! $request->expectsJson()) {
            $response->headers->setCookie(cookie(
                config('localization.cookie', 'flowdrop_locale'),
                $locale,
                60 * 24 * 365,
                null,
                null,
                $request->isSecure(),
                false,
                false,
                'lax'
            ));
        }

        return $response;
    }

    private function resolveLocale(Request $request): string
    {
        $supportedLocales = config('localization.supported', ['en']);
        $candidates = [
            $request->query('locale'),
            $request->header('X-Locale'),
            $request->hasSession() ? $request->session()->get('locale') : null,
            $request->cookie(config('localization.cookie', 'flowdrop_locale')),
            $request->getPreferredLanguage($supportedLocales),
            config('app.locale'),
        ];

        foreach ($candidates as $candidate) {
            $locale = $this->normalizeLocale($candidate, $supportedLocales);

            if ($locale !== null) {
                return $locale;
            }
        }

        return config('app.fallback_locale', 'en');
    }

    private function normalizeLocale(?string $locale, array $supportedLocales): ?string
    {
        if (! is_string($locale) || trim($locale) === '') {
            return null;
        }

        $normalized = str_replace('-', '_', strtolower(trim($locale)));
        $normalizedSupported = array_map(fn ($item) => str_replace('-', '_', strtolower($item)), $supportedLocales);
        $matchIndex = array_search($normalized, $normalizedSupported, true);

        if ($matchIndex !== false) {
            return $supportedLocales[$matchIndex];
        }

        $language = strtok($normalized, '_');
        $languageIndex = array_search($language, $normalizedSupported, true);

        return $languageIndex !== false ? $supportedLocales[$languageIndex] : null;
    }
}
