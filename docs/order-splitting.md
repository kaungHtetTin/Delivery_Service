# Split delivery

Office: open an order → Split delivery. Rider web/Android: open an assigned job
→ Split delivery. Enter 2–20 destinations, review, then confirm.

The first destination updates the original order. Each additional destination
gets its own order number and independent status, fees, COD, payments, collection,
transfer and deletion. All initially share the source pickup and rider. A
`split_from_code` string is informational; there is no parent lifecycle or cascade
dependency. Order counts and financial reports count the resulting orders normally.

Splitting is supported before pickup and after pickup, up to but excluding
Delivered. The existing stage is retained: splitting a picked-up order produces
picked-up orders; splitting an assigned order produces assigned orders. Each
pre-pickup result still follows the ordinary pickup confirmation workflow.

Riders can split only jobs assigned to their own rider account. Super Admin,
Manager, legacy Office Admin and Office Staff can split office orders. Clients
cannot split orders.

Each destination requires a phone, delivery address, quantity and non-negative
product value, delivery fee and COD amount. New destinations start with zero
amounts and product already paid. The first destination is prefilled from the
source for review. Nothing allocates or duplicates an existing payment.

Any payment record, prepaid amount, payment status other than unpaid, or cash
collection blocks splitting. Each resulting order creates its own future payment
and collection records through the normal workflow.

POST `/api/delivery-orders/{id}/split` or the Android counterpart
`/api/android/rider/jobs/{id}/split` with:

```json
{
  "request_key": "a UUID kept unchanged for retries",
  "expected_status": "picked_up",
  "expected_split_version": 0,
  "deliveries": [
    {
      "receiver_name": "Customer B",
      "receiver_phone": "09111111",
      "receiver_address": "Address B",
      "product_name": "Parcel B",
      "quantity": 1,
      "product_value": 1200,
      "delivery_fee": 500,
      "product_payment_method": "rider_collects",
      "cod_amount": 1200
    },
    {
      "receiver_name": "Customer C",
      "receiver_phone": "09222222",
      "receiver_address": "Address C",
      "product_name": "Parcel C",
      "quantity": 1,
      "product_value": 0,
      "delivery_fee": 700,
      "product_payment_method": "already_paid",
      "cod_amount": 0
    }
  ]
}
```

All changes, initial histories, audit entry and request-key record commit in one
transaction under a source-row lock. The original's split version increments;
stale new requests fail, while an identical retry returns the prior result. Reusing
a key with different data fails with 409. Financial amounts are explicit for each
destination. Notifications and realtime updates follow commit.

Deployment: deploy the Laravel changes and run `php artisan migrate --force`,
build/deploy web assets, then distribute the updated Android APK. Old Android
servers without `can_split` keep the action hidden. Deploying the APK alone does
not activate the feature on the hosted service.
