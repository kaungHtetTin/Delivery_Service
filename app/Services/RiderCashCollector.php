<?php

namespace App\Services;

use App\Models\AdminLog;
use App\Models\FinanceCategory;
use App\Models\FinanceTransaction;
use App\Models\Rider;
use App\Models\RiderExpense;
use App\Models\RiderSettlement;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class RiderCashCollector
{
    public function collect(Rider $rider, User $actor, array $input): array
    {
        return DB::transaction(function () use ($rider, $actor, $input) {
            $locked = Rider::whereKey($rider->id)->lockForUpdate()->firstOrFail();
            $hash = hash('sha256', json_encode($input));
            if (!empty($input['request_key'])) {
                $previous = RiderSettlement::where('request_key', $input['request_key'])->first();
                if ($previous) {
                    abort_unless($previous->rider_id == $locked->id && $previous->collected_by == $actor->id && hash_equals($previous->request_hash, $hash), 409, 'Collection request key already used with different details.');
                    return $this->response($locked, $previous);
                }
            }
            $gross = $this->cents($input['amount']);
            $held = $this->cents($locked->cash_held);
            $oil = $this->cents($input['rider_oil_cost'] ?? 0);
            if ($gross > $held) $this->invalid('amount', 'Collection amount cannot be greater than the rider cash held.');
            if (isset($input['expected_cash_held']) && $this->cents($input['expected_cash_held']) !== $held) $this->invalid('amount', 'Rider balance changed. Refresh the collection before approving.');
            $ledger = RiderExpense::where('rider_id', $locked->id)->whereNull('rider_settlement_id');
            if ((clone $ledger)->where('status', 'pending')->exists()) $this->invalid('expenses', 'Review all pending rider expenses before approving collection.');
            if (!array_key_exists('expense_ids', $input) && (clone $ledger)->where('status', 'approved')->exists()) $this->invalid('expenses', 'Review approved expenses from the current collection screen.');
            $ids = $input['expense_ids'] ?? [];
            $expenses = RiderExpense::where('rider_id', $locked->id)->whereIn('id', $ids)->lockForUpdate()->get();
            if ($expenses->count() !== count($ids)) $this->invalid('expenses', 'Select only expenses belonging to this rider.');
            foreach ($expenses as $expense) {
                if ($expense->status !== 'approved' || $expense->rider_settlement_id || !isset($input['expense_versions'][$expense->id]) || (int) $input['expense_versions'][$expense->id] !== $expense->version) {
                    $this->invalid('expenses', 'An expense changed or is not approved. Refresh before collecting.');
                }
            }
            $total = $expenses->sum(fn ($expense) => $this->cents($expense->amount));
            $net = $gross - $total - $oil;
            if ($net < 0) $this->invalid('expenses', 'Deductions exceed the gross collection. Leave some expenses for a later collection.');
            if ($expenses->isNotEmpty() && !isset($input['expected_net_amount'])) $this->invalid('expected_net_amount', 'Confirm the net cash amount before approval.');
            if (isset($input['expected_net_amount']) && $this->cents($input['expected_net_amount']) !== $net) $this->invalid('expected_net_amount', 'Net cash changed. Review the collection again.');
            $settlement = RiderSettlement::create([
                'rider_id' => $locked->id, 'collected_by' => $actor->id,
                'amount' => $gross / 100, 'expense_total' => $total / 100, 'net_amount' => $net / 100,
                'payment_method' => $input['payment_method'] ?? 'cash', 'rider_oil_cost' => $oil / 100,
                'cash_held_before' => $held / 100, 'cash_held_after' => ($held - $gross) / 100,
                'note' => $input['note'] ?? null, 'collected_at' => now(),
                'request_key' => $input['request_key'] ?? null, 'request_hash' => !empty($input['request_key']) ? $hash : null,
            ]);
            $locked->update(['cash_held' => ($held - $gross) / 100]);
            $income = $this->post($locked, $actor, $settlement, FinanceTransaction::TYPE_INCOME, FinanceCategory::deliveryFeeIncomeCategory($actor->id), $gross, RiderSettlement::class, $settlement->id, "Gross delivery fees settled for {$locked->name}; net cash received ".($net / 100).'.');
            $oilTransaction = null;
            if ($oil > 0) $oilTransaction = $this->post($locked, $actor, $settlement, FinanceTransaction::TYPE_EXPENSE, FinanceCategory::riderOilExpenseCategory($actor->id), $oil, RiderSettlement::class, $settlement->id, "Rider oil cost for {$locked->name}.");
            foreach ($expenses as $expense) {
                $category = $expense->category === 'fuel' ? FinanceCategory::riderOilExpenseCategory($actor->id) : FinanceCategory::firstOrCreate(['type' => 'expense', 'name' => 'Rider expense - '.ucfirst($expense->category)], ['description' => 'Approved rider expense reimbursements.', 'is_active' => true, 'created_by' => $actor->id]);
                $this->post($locked, $actor, $settlement, FinanceTransaction::TYPE_EXPENSE, $category, $this->cents($expense->amount), RiderExpense::class, $expense->id, $expense->description);
                $expense->update(['status' => 'deducted', 'rider_settlement_id' => $settlement->id, 'version' => $expense->version + 1]);
            }
            AdminLog::create(['action' => 'rider_delivery_fees_collected', 'subject_type' => Rider::class, 'subject_id' => $locked->id, 'actor_type' => $actor->role, 'actor_id' => $actor->id, 'metadata' => ['settlement_id' => $settlement->id, 'finance_transaction_id' => $income->id, 'rider_oil_transaction_id' => $oilTransaction?->id, 'amount' => $gross / 100, 'expense_total' => $total / 100, 'net_amount' => $net / 100, 'expense_ids' => $ids, 'rider_oil_cost' => $oil / 100, 'payment_method' => $settlement->payment_method, 'cash_held_before' => $held / 100, 'cash_held_after' => ($held - $gross) / 100], 'note' => $input['note'] ?? null]);
            return $this->response($locked, $settlement);
        });
    }

    private function response(Rider $rider, RiderSettlement $settlement): array
    {
        $transactions = FinanceTransaction::with('category')->where('reference_type', RiderSettlement::class)->where('reference_id', $settlement->id)->get();
        return ['rider' => $rider->fresh()->load(['latestLocation', 'user'])->loadCount(['deliveryOrders as active_orders_count' => fn ($query) => $query->whereNotIn('status', ['completed', 'failed', 'cancelled'])]), 'settlement' => $settlement->fresh(['collector', 'expenses']), 'finance_transaction' => $transactions->firstWhere('type', 'income'), 'rider_oil_transaction' => $transactions->firstWhere('type', 'expense'), 'expense_transactions' => FinanceTransaction::with('category')->where('reference_type', RiderExpense::class)->whereIn('reference_id', $settlement->expenses()->pluck('id'))->get()];
    }
    private function post(Rider $rider, User $actor, RiderSettlement $settlement, string $type, FinanceCategory $category, int $amount, string $referenceType, int $referenceId, string $description): FinanceTransaction
    {
        return FinanceTransaction::create(['type' => $type, 'category_id' => $category->id, 'amount' => $amount / 100, 'payment_method' => $settlement->payment_method, 'transaction_date' => $settlement->collected_at->toDateString(), 'description' => $description, 'reference_type' => $referenceType, 'reference_id' => $referenceId, 'rider_id' => $rider->id, 'created_by' => $actor->id, 'updated_by' => $actor->id]);
    }
    private function cents($amount): int { return (int) round((float) $amount * 100); }
    private function invalid(string $key, string $message): void { throw ValidationException::withMessages([$key => $message]); }
}
