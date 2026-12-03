<?php

namespace Tests\Feature;

use App\Models\Rider;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OfficeRealtimeTest extends TestCase
{
    use RefreshDatabase;

    public function test_every_office_role_receives_a_signed_token_with_the_appropriate_scope(): void
    {
        config(['services.socket_server.auth_secret' => 'office-test-secret']);
        foreach (User::OFFICE_ROLES as $role) {
            $user = User::factory()->create(['role' => $role]);
            Sanctum::actingAs($user);
            $response = $this->getJson('/api/realtime/token')->assertOk();
            [$encoded, $signature] = explode('.', $response->json('token'));
            $expected = rtrim(strtr(base64_encode(hash_hmac('sha256', $encoded, 'office-test-secret', true)), '+/', '-_'), '=');
            $this->assertSame($expected, $signature);
            $claims = json_decode(base64_decode(strtr($encoded, '-_', '+/')), true);
            $this->assertSame($role === User::ROLE_OFFICE_STAFF ? 'office_staff' : 'office', $claims['role']);
            $this->assertSame((string) $user->id, $claims['userId']);
            $this->assertSame([], $claims['orderIds']);
            $this->assertGreaterThan(time(), $claims['exp']);
        }
    }

    public function test_two_office_accounts_can_manage_orders_and_each_change_publishes_a_realtime_event(): void
    {
        config(['services.socket_server.enabled' => true, 'services.socket_server.url' => 'https://socket.example.test', 'services.socket_server.key' => 'test-key']);
        Http::preventStrayRequests();
        Http::fake(['https://socket.example.test/events' => Http::response(['ok' => true])]);
        $staff = User::factory()->create(['role' => User::ROLE_OFFICE_STAFF]);
        $manager = User::factory()->create(['role' => User::ROLE_MANAGER]);
        Sanctum::actingAs($staff);
        $created = $this->postJson('/api/delivery-orders', [
            'pickup_phone' => '09111', 'pickup_address' => 'Pickup',
            'receiver_phone' => '09222', 'receiver_address' => 'Destination',
            'quantity' => 1, 'delivery_fee_payment_method' => 'cash',
            'product_payment_method' => 'already_paid', 'delivery_fee' => 0,
        ])->assertCreated();
        $id = $created->json('id');

        Sanctum::actingAs($manager);
        $this->getJson('/api/delivery-orders/'.$id)->assertOk();
        $this->patchJson('/api/delivery-orders/'.$id, ['receiver_address' => 'Updated destination'])->assertOk();
        $rider = Rider::create(['code' => 'R-REALTIME', 'name' => 'Rider', 'phone' => '09333', 'status' => 'available']);
        $this->postJson('/api/delivery-orders/'.$id.'/assign', ['rider_id' => $rider->id])->assertOk();

        Sanctum::actingAs($staff);
        $this->getJson('/api/delivery-orders/'.$id)->assertJsonPath('receiver_address', 'Updated destination')->assertJsonPath('rider_id', $rider->id);
        $this->patchJson('/api/delivery-orders/'.$id, ['status' => 'cancelled'])->assertOk();
        $this->deleteJson('/api/delivery-orders/'.$id)->assertOk();
        Sanctum::actingAs($manager);
        $this->getJson('/api/delivery-orders/'.$id)->assertNotFound();

        foreach (['order.created', 'order.updated', 'order.assigned', 'order.status.updated', 'order.deleted'] as $type) {
            Http::assertSent(fn ($request) => $request->url() === 'https://socket.example.test/events'
                && $request['type'] === $type && $request['data']['order_id'] === $id);
        }
    }
}
