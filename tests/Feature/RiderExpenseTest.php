<?php

namespace Tests\Feature;

use App\Models\FinanceTransaction;
use App\Models\Rider;
use App\Models\RiderExpense;
use App\Models\RiderSettlement;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class RiderExpenseTest extends TestCase
{
    use RefreshDatabase;
    private function rider(): array
    {
        $user = User::factory()->create(['role' => 'rider']);
        $rider = Rider::create(['user_id' => $user->id, 'name' => 'Ledger Rider', 'code' => 'R-'.Str::random(6), 'phone' => Str::random(12), 'cash_held' => 50000]);
        Sanctum::actingAs($user);
        return [$user, $rider];
    }
    private function expense(int $amount = 5000): array
    {
        return ['request_key' => (string) Str::uuid(), 'expense_date' => now()->toDateString(), 'category' => 'fuel', 'description' => 'Fuel for delivery route', 'amount' => $amount];
    }
    private function office(): void { Sanctum::actingAs(User::factory()->create(['role' => 'manager'])); }
    private function collection(Rider $rider, array $expenses, int $gross = 50000): array
    {
        return ['amount' => $gross, 'request_key' => (string) Str::uuid(), 'expected_cash_held' => 50000, 'expense_ids' => array_map(fn ($expense) => $expense->id, $expenses), 'expense_versions' => collect($expenses)->mapWithKeys(fn ($expense) => [$expense->id => $expense->version])->all(), 'expected_net_amount' => $gross - collect($expenses)->sum('amount')];
    }

    public function test_collection_deducts_once_and_locks_expenses_and_finance_records(): void
    {
        [, $rider] = $this->rider();
        $input = $this->expense();
        $response = $this->postJson('/api/rider/expenses', $input)->assertCreated();
        $this->postJson('/api/rider/expenses', $input)->assertOk();
        $this->assertSame(1, RiderExpense::count());
        $id = $response->json('id'); $this->office();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'approved', 'version' => 0])->assertOk();
        $expense = RiderExpense::findOrFail($id);
        $body = $this->collection($rider, [$expense]);
        $url = "/api/riders/{$rider->id}/settlements";
        $this->postJson($url, $body)->assertOk()->assertJsonPath('settlement.amount', '50000.00')->assertJsonPath('settlement.expense_total', '5000.00')->assertJsonPath('settlement.net_amount', '45000.00');
        $this->assertSame('0.00', $rider->fresh()->cash_held);
        $this->assertSame('deducted', $expense->fresh()->status);
        $this->assertSame(1, RiderSettlement::count());
        $this->postJson($url, $body)->assertOk();
        $this->assertSame(1, RiderSettlement::count());
        $this->assertSame(2, FinanceTransaction::count());
        $this->assertSame(45000.0, (float) FinanceTransaction::where('type', 'income')->sum('amount') - (float) FinanceTransaction::where('type', 'expense')->sum('amount'));
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'rejected', 'review_note' => 'Too late', 'version' => 2])->assertUnprocessable();
        $transaction = FinanceTransaction::where('reference_type', RiderExpense::class)->firstOrFail();
        $this->deleteJson('/api/finance/transactions/'.$transaction->id)->assertUnprocessable();
    }

    public function test_office_can_reject_an_approved_expense_before_collection_and_stale_review_is_blocked(): void
    {
        [, $rider] = $this->rider();
        $id = $this->postJson('/api/rider/expenses', $this->expense())->assertCreated()->json('id');
        $this->office(); $url = "/api/riders/{$rider->id}/settlements";
        $this->postJson($url, $this->collection($rider, []))->assertUnprocessable();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'approved', 'version' => 0])->assertOk();
        $stale = $this->collection($rider, [RiderExpense::findOrFail($id)]);
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'rejected', 'version' => 1, 'review_note' => 'Personal expense'])->assertOk();
        $this->postJson($url, $stale)->assertUnprocessable();
        $this->assertSame(0, RiderSettlement::count());
        $this->assertSame('50000.00', $rider->fresh()->cash_held);
        $this->postJson($url, $this->collection($rider, []))->assertOk()->assertJsonPath('settlement.net_amount', '50000.00');
        $this->assertNull(RiderExpense::find($id)->rider_settlement_id);
    }

    public function test_ownership_roles_resubmission_and_validation(): void
    {
        [$owner, $rider] = $this->rider();
        $id = $this->postJson('/api/rider/expenses', $this->expense())->assertCreated()->json('id');
        $this->postJson('/api/rider/expenses', array_merge($this->expense(), ['amount' => -1]))->assertUnprocessable();
        $this->postJson('/api/rider/expenses', array_merge($this->expense(), ['expense_date' => now(config('app.business_timezone'))->addDay()->toDateString()]))->assertUnprocessable();
        [$otherUser] = $this->rider();
        $this->getJson('/api/rider/expenses')->assertOk()->assertJsonCount(0, 'ledger.data');
        $this->patchJson("/api/rider/expenses/{$id}", array_merge($this->expense(), ['version' => 0]))->assertForbidden();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'approved', 'version' => 0])->assertForbidden();
        Sanctum::actingAs(User::factory()->create(['role' => 'office_staff']));
        $this->getJson('/api/rider-expenses')->assertForbidden();
        $this->office();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'rejected', 'version' => 0])->assertUnprocessable();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'rejected', 'version' => 0, 'review_note' => 'Please explain'])->assertOk();
        Sanctum::actingAs($owner);
        $this->patchJson("/api/rider/expenses/{$id}", array_merge($this->expense(), ['version' => 1, 'description' => 'Delivery route fuel']))->assertOk()->assertJsonPath('status', 'pending')->assertJsonPath('version', 2);
        $this->patchJson("/api/rider/expenses/{$id}", array_merge($this->expense(), ['version' => 1]))->assertStatus(409);
    }

    public function test_zero_net_partial_collections_and_expenses_cannot_be_used_twice(): void
    {
        [, $rider] = $this->rider();
        $id = $this->postJson('/api/rider/expenses', $this->expense())->assertCreated()->json('id');
        $this->office();
        $this->patchJson("/api/rider-expenses/{$id}/review", ['status' => 'approved', 'version' => 0])->assertOk();
        $expense = RiderExpense::findOrFail($id); $url = "/api/riders/{$rider->id}/settlements";
        $this->postJson($url, $this->collection($rider, [$expense], 4000))->assertUnprocessable();
        $this->postJson($url, $this->collection($rider, [$expense], 5000))->assertOk()->assertJsonPath('settlement.net_amount', '0.00');
        $this->assertSame('45000.00', $rider->fresh()->cash_held);
        $body = $this->collection($rider, [$expense], 10000); $body['expected_cash_held'] = 45000;
        $this->postJson($url, $body)->assertUnprocessable();
        $this->assertSame(1, RiderSettlement::count());
    }

    public function test_expense_dates_follow_the_office_business_day(): void
    {
        $this->rider();
        $this->travelTo(\Illuminate\Support\Carbon::parse('2026-12-02 19:00:00', 'UTC'), function () {
            $this->postJson('/api/rider/expenses', array_merge($this->expense(), ['expense_date' => '2026-12-03']))->assertCreated();
            $this->postJson('/api/rider/expenses', array_merge($this->expense(), ['expense_date' => '2026-12-04']))->assertUnprocessable();
        });
    }
}
