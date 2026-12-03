<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExampleTest extends TestCase
{
    use RefreshDatabase;

    /**
     * A basic test example.
     *
     * @return void
     */
    public function test_the_application_returns_a_successful_response()
    {
        $response = $this->get('/');

        $response->assertRedirect(route('client'));
    }

    public function test_react_app_uses_relative_deployment_paths()
    {
        // Verify production asset URLs even while a local Vite server is running.
        app(\Illuminate\Foundation\Vite::class)->useHotFile(storage_path('framework/testing-vite.hot'));
        $response = $this->get('/client');

        $response
            ->assertOk()
            ->assertSee('data-app-base-url="/"', false)
            ->assertSee('data-api-base-url="/api"', false)
            ->assertSee('data-service-worker-url="/service-worker.js"', false)
            ->assertSee('href="/build/assets/', false)
            ->assertSee('src="/build/assets/', false)
            ->assertDontSee('href="http://localhost/build/', false)
            ->assertDontSee('src="http://localhost/build/', false);
    }

    public function test_firebase_messaging_worker_returns_installable_javascript_without_config()
    {
        config(['services.firebase.public' => null]);

        $response = $this->get('/firebase-messaging-sw.js');

        $response
            ->assertOk()
            ->assertHeader('Content-Type', 'application/javascript; charset=UTF-8')
            ->assertSee('const firebaseConfig = {};', false)
            ->assertSee('self.addEventListener("notificationclick"', false);
    }

    public function test_rider_manifest_installs_the_rider_portal()
    {
        $response = $this->get('/app.webmanifest?portal=rider');

        $response
            ->assertOk()
            ->assertJsonPath('id', url('/rider'))
            ->assertJsonPath('name', 'Top 1 Delivery Rider')
            ->assertJsonPath('short_name', 'Rider')
            ->assertJsonPath('start_url', url('/rider'));
    }
}
