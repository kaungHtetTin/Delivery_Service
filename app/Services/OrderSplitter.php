<?php

namespace App\Services;

use App\Models\AdminLog;
use App\Models\DeliveryOrder;
use App\Models\Rider;
use App\Models\User;
use App\Notifications\OrderActivityNotification;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class OrderSplitter
{
    public const STATUSES = ['pending', 'approved', 'rider_assigned', 'rider_accepted', 'going_to_pickup', 'arrived_at_pickup', 'picked_up', 'going_to_delivery', 'arrived_at_delivery'];

    public function split(User $actor, DeliveryOrder $source, array $input): array
    {
        abort_unless($actor->hasAnyRole([...User::OFFICE_ROLES, User::ROLE_RIDER]), 403);
        $hash = hash('sha256', json_encode($input));
        $result = DB::transaction(function () use ($actor, $source, $input, $hash) {
            $order = DeliveryOrder::whereKey($source->id)->lockForUpdate()->firstOrFail();
            if ($actor->role === User::ROLE_RIDER) {
                abort_unless(Rider::whereKey($order->rider_id)->where('user_id', $actor->id)->exists(), 403, 'You can only split your assigned orders.');
            }
            $previous = DB::table('order_split_requests')->where('request_key', $input['request_key'])->first();
            if ($previous) {
                abort_unless((int) $previous->order_id === $order->id && (int) $previous->actor_id === $actor->id && hash_equals($previous->payload_hash, $hash), 409, 'This split request key was already used with different details.');
                return ['ids' => json_decode($previous->order_ids, true), 'replayed' => true];
            }
            if (! in_array($order->status, self::STATUSES, true) || $order->status !== $input['expected_status'] || (int) $order->split_version !== (int) $input['expected_split_version']) {
                throw ValidationException::withMessages(['order' => 'The order changed or is no longer eligible. Refresh and review before splitting.']);
            }
            if ($order->payments()->exists() || $order->cashCollection()->exists() || (float) $order->prepaid_amount > 0 || $order->payment_status !== 'unpaid') {
                throw ValidationException::withMessages(['order' => 'Orders with payments, prepayments or cash collections cannot be split.']);
            }
            $shared = $order->only(['client_user_id', 'customer_id', 'shop_id', 'client_name', 'client_phone', 'pickup_contact_name', 'pickup_phone', 'pickup_address', 'pickup_latitude', 'pickup_longitude', 'is_fragile', 'is_important', 'product_category', 'special_handling_note', 'client_note', 'internal_note', 'status', 'rider_id', 'approved_at', 'assigned_at', 'picked_up_at']);
            $before = $order->only(['receiver_name', 'receiver_phone', 'receiver_address', 'product_name', 'quantity', 'delivery_fee', 'cod_amount']);
            $ids = [];
            foreach ($input['deliveries'] as $index => $delivery) {
                $attributes = $delivery + ['receiver_latitude' => null, 'receiver_longitude' => null, 'payment_status' => 'unpaid', 'prepaid_amount' => 0, 'delivery_fee_payment_method' => 'cash'];
                $attributes['cod_amount'] = $delivery['product_payment_method'] === 'rider_collects' ? $delivery['cod_amount'] : 0;
                $attributes['receiver_name'] = $delivery['receiver_name'] ?? '';
                $attributes['product_name'] = $delivery['product_name'] ?? '';
                if ($index === 0) {
                    $order->update($attributes + ['split_version' => $order->split_version + 1]);
                    $target = $order;
                } else {
                    $target = DeliveryOrder::create($attributes + $shared + ['split_from_code' => $order->code]);
                }
                $target->statusHistories()->create(['status' => $target->status, 'actor_type' => $actor->role, 'actor_id' => $actor->id, 'note' => 'Delivery split from '.$order->code]);
                $ids[] = $target->id;
            }
            AdminLog::create(['action' => 'delivery_order_split', 'subject_type' => DeliveryOrder::class, 'subject_id' => $order->id, 'actor_type' => $actor->role, 'actor_id' => $actor->id, 'metadata' => ['previous' => $before, 'order_ids' => $ids, 'deliveries' => $input['deliveries']]]);
            DB::table('order_split_requests')->insert(['request_key' => $input['request_key'], 'order_id' => $order->id, 'actor_id' => $actor->id, 'payload_hash' => $hash, 'order_ids' => json_encode($ids), 'created_at' => now(), 'updated_at' => now()]);
            return ['ids' => $ids, 'replayed' => false];
        });

        $orders = DeliveryOrder::with(['rider.latestLocation', 'payments', 'customer', 'shop', 'clientUser'])->whereIn('id', $result['ids'])->get()->sortBy(fn ($order) => array_search($order->id, $result['ids']))->values();
        if (! $result['replayed']) {
            foreach ($orders as $index => $order) {
                $publisher = app(RealtimeSocketPublisher::class);
                $index === 0 ? $publisher->orderUpdated($order) : $publisher->orderCreated($order);
                $recipients = User::whereIn('role', User::OFFICE_ROLES)->get();
                if ($order->clientUser) $recipients->push($order->clientUser);
                if ($order->rider?->user) $recipients->push($order->rider->user);
                foreach ($recipients->unique('id') as $recipient) {
                    $recipient->notify(new OrderActivityNotification($order, 'order_split', 'Delivery split', $order->code.' is a separate delivery order.'));
                }
            }
        }
        return ['orders' => $orders, 'replayed' => $result['replayed']];
    }
}
