<?php

namespace Tests\Feature;

use App\Models\AdminLog;
use App\Models\Rider;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class OfficeAccessTest extends TestCase
{
    use RefreshDatabase;

    public function test_staff_can_read_operations_but_cannot_read_finance_or_manage_accounts(): void
    {
        $staff = User::factory()->create(['role' => User::ROLE_OFFICE_STAFF]);
        $rider = Rider::create(['code' => 'R-1', 'name' => 'Test rider', 'phone' => '0912345', 'cash_held' => 123456]);
        $this->withToken($staff->createToken('test')->plainTextToken);
        foreach (['delivery-orders', 'riders', 'customers', 'shops', 'settings/public'] as $path) {
            $this->getJson('/api/'.$path)->assertOk();
        }
        $this->getJson('/api/riders')->assertJsonMissingPath('data.0.cash_held');
        foreach (['reports/summary', 'finance/transactions', 'finance/transactions/summary', 'commission-rules', 'payments', 'users', 'settings', 'system/health', 'admin-logs', 'realtime/token'] as $path) {
            $this->getJson('/api/'.$path)->assertForbidden();
        }
        $this->patchJson('/api/riders/'.$rider->id, ['user_id' => $staff->id])->assertForbidden();
        $this->postJson('/api/riders/'.$rider->id.'/settlements', ['amount' => 1])->assertForbidden();
        $this->postJson('/api/users', $this->account('super_admin'))->assertForbidden();
    }

    public function test_manager_has_finance_but_no_owner_administration_and_cannot_hijack_owner_via_rider(): void
    {
        Sanctum::actingAs(User::factory()->create(['role' => User::ROLE_MANAGER]));
        $owner = User::factory()->create(['role' => User::ROLE_SUPER_ADMIN]);
        $rider = Rider::create(['code' => 'R-1', 'name' => 'Test rider', 'phone' => '0912345']);
        $this->getJson('/api/reports/summary')->assertOk();
        $this->getJson('/api/finance/transactions')->assertOk();
        $this->getJson('/api/settings/public')->assertOk();
        $this->getJson('/api/users')->assertForbidden();
        $this->patchJson('/api/users/'.$owner->id, ['password' => 'new-password'])->assertForbidden();
        $this->getJson('/api/settings')->assertForbidden();
        $this->patchJson('/api/riders/'.$rider->id, ['user_id' => $owner->id])->assertUnprocessable();
    }

    public function test_owner_can_manage_office_roles_and_changes_revoke_tokens_without_logging_passwords(): void
    {
        $owner = User::factory()->create(['role' => User::ROLE_SUPER_ADMIN]);
        Sanctum::actingAs($owner);
        foreach (['manager', 'office_staff'] as $role) {
            $response = $this->postJson('/api/users', $this->account($role))->assertCreated()->assertJsonPath('role', $role);
            $user = User::findOrFail($response->json('id'));
            $user->createToken('old-session');
            $this->patchJson('/api/users/'.$user->id, ['role' => 'client', 'password' => 'changed-password'])->assertOk();
            $this->assertSame(0, $user->tokens()->count());
            $this->deleteJson('/api/users/'.$user->id)->assertOk();
        }
        $this->patchJson('/api/users/'.$owner->id, ['role' => 'manager'])->assertUnprocessable();
        $this->deleteJson('/api/users/'.$owner->id)->assertUnprocessable();
        foreach (AdminLog::all() as $log) {
            $this->assertStringNotContainsString('password', json_encode($log->metadata));
        }
    }

    private function account(string $role): array
    {
        return ['name' => 'Office '.$role, 'email' => $role.'@example.test', 'phone' => '09-'.$role, 'role' => $role, 'password' => 'test-password'];
    }
}
