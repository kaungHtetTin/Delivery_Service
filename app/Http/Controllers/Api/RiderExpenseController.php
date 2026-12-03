<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AdminLog;
use App\Models\Rider;
use App\Models\RiderExpense;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class RiderExpenseController extends Controller
{
    public function index(Request $request)
    {
        $query = RiderExpense::with(['rider:id,code,name', 'reviewer:id,name', 'settlement:id,amount,expense_total,net_amount,collected_at']);
        if ($request->user()->role === User::ROLE_RIDER) {
            $query->where('rider_id', $this->ownRider($request)->id);
        } else {
            $query->when($request->integer('rider_id'), fn ($q, $id) => $q->where('rider_id', $id));
        }
        $totals = (clone $query)->reorder()->select('status')->selectRaw('SUM(amount) as total')->groupBy('status')->pluck('total', 'status');
        $query->when($request->input('status'), fn ($q, $status) => $q->where('status', $status));
        return response()->json(['summary' => $totals, 'ledger' => $query->orderByDesc('expense_date')->orderByDesc('id')->paginate(min(max($request->integer('per_page', 25), 1), 100))]);
    }

    public function store(Request $request)
    {
        $input = $request->validate($this->rules() + ['request_key' => ['required', 'uuid']]);
        $rider = $this->ownRider($request);
        $hash = hash('sha256', json_encode($input));
        $result = DB::transaction(function () use ($request, $rider, $input, $hash) {
            Rider::whereKey($rider->id)->lockForUpdate()->firstOrFail();
            $existing = RiderExpense::where('request_key', $input['request_key'])->first();
            if ($existing) {
                abort_unless($existing->rider_id == $rider->id && hash_equals($existing->request_hash, $hash), 409, 'Expense request key already used with different details.');
                return [$existing, true];
            }
            $expense = RiderExpense::create($input + ['rider_id' => $rider->id, 'request_hash' => $hash]);
            $this->audit($request, $expense, 'rider_expense_submitted', $expense->toArray());
            return [$expense, false];
        });
        return response()->json($result[0]->fresh(), $result[1] ? 200 : 201);
    }

    public function update(Request $request, RiderExpense $expense)
    {
        $input = $request->validate($this->rules() + ['version' => ['required', 'integer', 'min:0']]);
        $rider = $this->ownRider($request);
        abort_unless($expense->rider_id == $rider->id, 403);
        $result = DB::transaction(function () use ($request, $rider, $expense, $input) {
            Rider::whereKey($rider->id)->lockForUpdate()->firstOrFail();
            $row = RiderExpense::whereKey($expense->id)->lockForUpdate()->firstOrFail();
            abort_unless(in_array($row->status, ['pending', 'rejected'], true) && !$row->rider_settlement_id, 422, 'Only pending or rejected expenses can be edited.');
            abort_unless($row->version === (int) $input['version'], 409, 'Expense changed. Refresh before editing.');
            $previous = $row->toArray();
            $row->update(array_merge($input, ['version' => $row->version + 1, 'status' => 'pending', 'reviewed_by' => null, 'reviewed_at' => null, 'review_note' => null]));
            $this->audit($request, $row, 'rider_expense_resubmitted', ['previous' => $previous, 'current' => $row->toArray()]);
            return $row;
        });
        return response()->json($result);
    }

    public function review(Request $request, RiderExpense $expense)
    {
        $input = $request->validate(['status' => ['required', Rule::in(['approved', 'rejected'])], 'version' => ['required', 'integer', 'min:0'], 'review_note' => ['required_if:status,rejected', 'nullable', 'string', 'max:1000']]);
        $row = DB::transaction(function () use ($request, $expense, $input) {
            Rider::whereKey($expense->rider_id)->lockForUpdate()->firstOrFail();
            $row = RiderExpense::whereKey($expense->id)->lockForUpdate()->firstOrFail();
            abort_if($row->rider_settlement_id || $row->status === 'deducted', 422, 'Collection is approved; this expense is locked.');
            abort_unless($row->version === (int) $input['version'], 409, 'Expense changed. Refresh before reviewing.');
            $previous = $row->toArray();
            $row->update(array_merge($input, ['version' => $row->version + 1, 'reviewed_by' => $request->user()->id, 'reviewed_at' => now(), 'review_note' => $input['review_note'] ?? null]));
            $this->audit($request, $row, 'rider_expense_reviewed', ['previous' => $previous, 'current' => $row->toArray()]);
            return $row;
        });
        return response()->json($row->load('reviewer:id,name'));
    }

    private function ownRider(Request $request): Rider { return Rider::where('user_id', $request->user()->id)->firstOrFail(); }
    private function rules(): array
    {
        return ['expense_date' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.now(config('app.business_timezone', 'Asia/Yangon'))->toDateString()], 'category' => ['required', Rule::in(RiderExpense::CATEGORIES)], 'description' => ['required', 'string', 'max:1000'], 'amount' => ['required', 'numeric', 'min:0.01', 'max:999999999', 'regex:/^\d+(\.\d{1,2})?$/']];
    }
    private function audit(Request $request, RiderExpense $expense, string $action, array $metadata): void
    {
        AdminLog::create(['action' => $action, 'subject_type' => RiderExpense::class, 'subject_id' => $expense->id, 'actor_type' => $request->user()->role, 'actor_id' => $request->user()->id, 'metadata' => $metadata]);
    }
}
