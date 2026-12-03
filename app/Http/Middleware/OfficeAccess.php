<?php

namespace App\Http\Middleware;

use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class OfficeAccess
{
    public function handle(Request $request, Closure $next)
    {
        $user = $request->user() ?? Auth::guard('sanctum')->user();
        if ($user && in_array($user->role, User::OFFICE_ROLES, true)) {
            $ownerOnly = ! $request->is('api/settings/public') && $request->is('api/users*', 'api/settings', 'api/settings/*', 'api/system/*', 'api/admin-logs*', 'api/notifications/broadcast', 'api/notifications/push-logs');
            abort_if($ownerOnly && $user->role !== User::ROLE_SUPER_ADMIN, 403, 'Only the business owner can manage accounts and system settings.');

            if ($user->role === User::ROLE_OFFICE_STAFF) {
                $restricted = $request->is('api/finance/*', 'api/rider-expenses*', 'api/commission-rules*', 'api/payments*', 'api/reports/*', 'api/riders/*/settlements', 'api/realtime/token');
                $riderWrite = ! $request->isMethod('GET') && $request->is('api/riders', 'api/riders/*');
                abort_if($restricted || $riderWrite, 403, 'Financial information and rider account changes are not available to office staff.');
            }
        }

        $response = $next($request);
        if ($user?->role === User::ROLE_OFFICE_STAFF && $response instanceof \Illuminate\Http\JsonResponse) {
            $response->setData($this->withoutFinancialTotals($response->getData(true)));
        }

        return $response;
    }

    private function withoutFinancialTotals(array $data): array
    {
        foreach ($data as $key => $value) {
            if (in_array($key, ['cash_held', 'cash_held_before', 'cash_held_after', 'settlements', 'cash_collections', 'commission_rules', 'finance_transactions'], true)) {
                unset($data[$key]);
            } elseif (is_array($value)) {
                $data[$key] = $this->withoutFinancialTotals($value);
            }
        }

        return $data;
    }
}
