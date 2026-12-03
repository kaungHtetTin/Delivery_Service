<?php

namespace Tests\Feature;

use App\Models\AdminLog;
use App\Models\DeliveryOrder;
use App\Models\Rider;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OrderSplitTest extends TestCase
{
    use RefreshDatabase;

    private function setupOrder(string $status = 'picked_up'): array
    {
        $user = User::factory()->create(['role' => 'rider']);
        $rider = Rider::create(['user_id' => $user->id, 'code' => 'R-SPLIT', 'name' => 'Rider', 'phone' => '09111', 'status' => 'busy']);
        $order = DeliveryOrder::create(['rider_id' => $rider->id, 'client_name' => 'Client', 'client_phone' => '09222', 'pickup_contact_name' => 'Shop A', 'pickup_address' => 'Pickup A', 'pickup_phone' => '09333', 'receiver_name' => 'B', 'receiver_phone' => '09444', 'receiver_address' => 'Destination B', 'product_name' => 'Package', 'quantity' => 1, 'status' => $status, 'picked_up_at' => $status === 'picked_up' ? now() : null, 'payment_status' => 'unpaid', 'internal_note' => 'Handle carefully']);
        Sanctum::actingAs($user);
        return [$user, $rider, $order->fresh()];
    }

    private function input(DeliveryOrder $order): array
    {
        $row = ['receiver_name' => 'Customer B', 'receiver_phone' => '09444', 'receiver_address' => 'Destination B', 'product_name' => 'Parcel B', 'quantity' => 1, 'product_value' => 1200, 'delivery_fee' => 500, 'product_payment_method' => 'rider_collects', 'cod_amount' => 1200];
        return ['request_key' => (string) Str::uuid(), 'expected_status' => $order->status, 'expected_split_version' => (int) $order->split_version, 'deliveries' => [$row, array_merge($row, ['receiver_name' => 'Customer C', 'receiver_address' => 'Destination C', 'product_payment_method' => 'already_paid', 'cod_amount' => 9999, 'delivery_fee' => 700])]];
    }

    public function test_rider_split_creates_independent_deliveries_and_retry_is_idempotent(): void
    {
        [, $rider, $source] = $this->setupOrder();
        $input = $this->input($source);
        $url = "/api/delivery-orders/{$source->id}/split";
        $response = $this->postJson($url, $input)->assertCreated()->assertJsonCount(2, 'orders')
            ->assertJsonPath('orders.0.id', $source->id)
            ->assertJsonPath('orders.1.split_from_code', $source->code)
            ->assertJsonPath('orders.1.status', 'picked_up');
        $clone = DeliveryOrder::findOrFail($response->json('orders.1.id'));
        $this->assertNotSame($source->code, $clone->code);
        $this->assertSame($rider->id, $clone->rider_id);
        $this->assertSame('Pickup A', $clone->pickup_address);
        $this->assertSame('Handle carefully', $clone->internal_note);
        $this->assertSame('0.00', $clone->cod_amount);
        $this->assertSame('700.00', $clone->delivery_fee);
        $this->assertTrue($clone->payments->isEmpty());
        $this->postJson($url, $input)->assertOk()->assertJsonPath('replayed', true);
        $this->assertSame(2, DeliveryOrder::count());
        $this->assertSame(1, AdminLog::where('action', 'delivery_order_split')->count());
        $stale = $input; $stale['request_key'] = (string) Str::uuid();
        $this->postJson($url, $stale)->assertUnprocessable();
        $input['deliveries'][0]['receiver_name'] = 'Changed';
        $this->postJson($url, $input)->assertStatus(409);
        $this->patchJson("/api/delivery-orders/{$clone->id}/status", ['status' => 'delivered'])->assertOk();
        $this->assertSame('picked_up', $source->fresh()->status);
        $this->patchJson("/api/delivery-orders/{$clone->id}/status", ['status' => 'completed', 'delivery_fee' => 700])->assertOk();
        $this->assertSame('700.00', $rider->fresh()->cash_held);
        $this->assertSame('picked_up', $source->fresh()->status);
        Sanctum::actingAs(User::factory()->create(['role' => 'super_admin']));
        $this->deleteJson("/api/delivery-orders/{$source->id}")->assertOk();
        $this->assertNotNull($clone->fresh());
    }

    public function test_permissions_stages_validation_and_financial_guards(): void
    {
        [, , $order] = $this->setupOrder('rider_assigned');
        $url = "/api/delivery-orders/{$order->id}/split";
        $input = $this->input($order);
        Sanctum::actingAs(User::factory()->create(['role' => 'rider']));
        $this->postJson($url, $input)->assertForbidden();
        Sanctum::actingAs(User::factory()->create(['role' => 'client']));
        $this->postJson($url, $input)->assertForbidden();
        Sanctum::actingAs(User::factory()->create(['role' => 'office_staff']));
        $bad = $input; $bad['deliveries'][1]['receiver_phone'] = '';
        $this->postJson($url, $bad)->assertUnprocessable();
        $this->assertSame(1, DeliveryOrder::count());
        $order->payments()->create(['type' => 'delivery_fee', 'method' => 'cash', 'amount' => 10, 'status' => 'paid']);
        $this->postJson($url, $input)->assertUnprocessable();
        $order->payments()->delete();
        foreach (['delivered', 'completed', 'cancelled', 'failed'] as $status) {
            $order->update(['status' => $status]);
            $this->postJson($url, $input)->assertUnprocessable();
        }
        $order->update(['status' => 'rider_assigned']);
        $this->postJson($url, $input)->assertCreated()->assertJsonPath('orders.1.status', 'rider_assigned');
    }

    public function test_android_endpoint_returns_native_payload_and_scopes_orders(): void
    {
        [, , $order] = $this->setupOrder();
        $this->postJson("/api/android/rider/jobs/{$order->id}/split", $this->input($order))
            ->assertCreated()->assertJsonPath('orders.1.pickup.address', 'Pickup A')
            ->assertJsonPath('orders.1.delivery.receiver_name', 'Customer C');
        $this->getJson('/api/android/rider/jobs?scope=active')->assertOk()->assertJsonCount(2, 'data');
    }
}
