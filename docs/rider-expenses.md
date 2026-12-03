# Rider expense ledger and collection approval

Riders open Expense ledger from Jobs or Account in the web rider app or native
Android app. Add a date, category (fuel/oil, maintenance, parking, other), amount
and description. Only the rider's own ledger is returned by the rider endpoints.
Dates are checked against the office business day (`APP_BUSINESS_TIMEZONE`, default
`Asia/Yangon`), rather than the device or database clock.

Super Admin, Manager and legacy Office Admin can open Rider expense ledger from
the office sidebar, or review the rider's ledger inside the collection dialog.
Office Staff cannot access this financial feature.

## Review states

- Pending: submitted or resubmitted; blocks collection approval until reviewed.
- Approved: eligible for a deduction; the office can still reject it.
- Rejected: not deducted; a reason is required. The rider may edit and resubmit.
- Deducted: linked to an approved collection and permanently locked.

Riders can edit only Pending or Rejected entries. Edits reset them to Pending.
The office can reverse an Approved decision before the expense is deducted.
Review and edit requests carry a version; stale requests fail instead of
overwriting someone else's changes. Every change is recorded in the admin log.

## Collection math

The office's final **Approve collection** button is the approval point. There is
no separate rider-submitted collection draft.

Example: gross fees settled **50,000**, approved expenses **5,000**, net cash
received **45,000 MMK**. The rider's fees balance decreases by **50,000**, not
45,000, because the approved expense accounts for the remaining cash.

All approved expenses are initially selected (up to 100 per collection). Uncheck
entries to carry them forward, such as when expenses exceed a partial collection.
The net cannot be negative. A zero-net collection is supported when deductions
exactly equal gross fees. Rejected expenses never reduce cash received.

Gross fees, expense deductions, and net cash remain visible in the approval
dialog. The server checks the current rider balance, selected expense versions,
ownership, approval states and expected net. Pending expenses must be reviewed
first, including ones outside the displayed page.

Creation, review, editing and collection lock the rider row first. Collection
approval locks the selected expense rows, records the settlement, marks those
entries Deducted, updates the rider balance and posts finance records in one
transaction. A concurrent rejection either wins first and invalidates collection,
or loses to approval and is rejected because the expense is locked.

Finance records recognize gross fee income and one expense per deducted claim.
Thus income minus expenses equals net cash received. Merely submitting or
approving an expense does not post a finance transaction. Generated collection
and expense transactions cannot be edited or deleted through the finance API.
The settlement records `amount` (gross), `expense_total`, `net_amount`, the
approver and timestamp. Ledger entries retain their original expense dates and
the settlement reference.

The legacy `rider_oil_cost` API field remains supported for older collection
clients and is also deducted when computing net cash. The updated collection UI
uses fuel/oil ledger entries instead, avoiding a second manual oil input.
Old clients cannot bypass outstanding approved/pending expenses by omitting the
reviewed expense selection.

## API

- `GET/POST /api/rider/expenses`: rider's own ledger and submissions.
- `PATCH /api/rider/expenses/{id}`: rider edit/resubmit with `version`.
- `GET /api/rider-expenses?rider_id=...&status=...`: office ledger.
- `PATCH /api/rider-expenses/{id}/review`: `status` Approved/Rejected,
  `version`, and `review_note` (required for rejection).
- `POST /api/riders/{id}/settlements`: existing collection endpoint, extended with
  `expense_ids`, `expense_versions`, `expected_net_amount`, `expected_cash_held`
  and `request_key`.

New expense submissions and collection approvals use UUID request keys. Identical
retries return the existing result. A changed payload with an already committed
key returns 409, preventing a duplicate claim or collection after a lost response.

Ledger responses contain `summary` totals by state and a paginated `ledger`.
The Android client uses the same rider expense endpoints as the web app.

Deployment requires the Laravel changes and migration, updated web build, and
the new Android APK. The local migration has been applied; hosted deployments
must run `php artisan migrate --force` as well.
