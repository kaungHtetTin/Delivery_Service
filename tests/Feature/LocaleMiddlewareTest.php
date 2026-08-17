<?php

namespace Tests\Feature;

use Tests\TestCase;

class LocaleMiddlewareTest extends TestCase
{
    public function test_web_requests_can_set_locale_from_query_string(): void
    {
        $this->get('/client?locale=my')
            ->assertOk()
            ->assertHeader('Content-Language', 'my')
            ->assertSee('data-locale="my"', false)
            ->assertCookie('flowdrop_locale', 'my');
    }

    public function test_api_requests_can_set_locale_from_header(): void
    {
        $this->withHeader('X-Locale', 'my')
            ->getJson('/api/settings/public')
            ->assertOk()
            ->assertHeader('Content-Language', 'my');
    }

    public function test_unsupported_locale_falls_back_to_default(): void
    {
        $this->withHeader('X-Locale', 'zz')
            ->getJson('/api/settings/public')
            ->assertOk()
            ->assertHeader('Content-Language', 'en');
    }
}
