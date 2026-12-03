<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\DeliveryOrder;
use App\Services\OrderSplitter;
use App\Support\AndroidRiderPayload;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class OrderSplitController extends Controller
{
    public function store(Request $request, DeliveryOrder $deliveryOrder, OrderSplitter $splitter, AndroidRiderPayload $android)
    {
        $input = $request->validate([
            'request_key' => ['required', 'uuid'],
            'expected_status' => ['required', Rule::in(OrderSplitter::STATUSES)],
            'expected_split_version' => ['required', 'integer', 'min:0'],
            'deliveries' => ['required', 'array', 'min:2', 'max:20'],
            'deliveries.*' => ['array:receiver_name,receiver_phone,receiver_address,product_name,quantity,product_value,delivery_fee,product_payment_method,cod_amount'],
            'deliveries.*.receiver_name' => ['nullable', 'string', 'max:255'],
            'deliveries.*.receiver_phone' => ['required', 'string', 'max:30'],
            'deliveries.*.receiver_address' => ['required', 'string', 'max:1000'],
            'deliveries.*.product_name' => ['nullable', 'string', 'max:255'],
            'deliveries.*.quantity' => ['required', 'integer', 'min:1', 'max:65535'],
            'deliveries.*.product_value' => ['required', 'numeric', 'min:0', 'max:999999999'],
            'deliveries.*.delivery_fee' => ['required', 'numeric', 'min:0', 'max:999999999'],
            'deliveries.*.product_payment_method' => ['required', Rule::in(['already_paid', 'rider_collects'])],
            'deliveries.*.cod_amount' => ['required', 'numeric', 'min:0', 'max:999999999'],
        ]);
        $result = $splitter->split($request->user(), $deliveryOrder, $input);
        $orders = $request->is('api/android/*') ? $result['orders']->map(fn ($order) => $android->order($order)) : $result['orders'];
        return response()->json(['orders' => $orders, 'replayed' => $result['replayed']], $result['replayed'] ? 200 : 201);
    }
}
