# Office access

Manage office accounts from Office → Users while signed in as Super Admin.
Create an account with a unique email and phone, a password of at least eight
characters, and one of the office roles. The account signs in at `/office`.

| Access | Super Admin (business owner) | Manager | Office Staff |
| --- | --- | --- | --- |
| Orders, assignment, customers, shops, tracking | Yes | Yes | Yes |
| Rider account management | Yes | Yes | No |
| Financial reports, transactions, collections and commissions | Yes | Yes | No |
| User accounts, passwords and roles | Yes | No | No |
| System settings, health and audit logs | Yes | No | No |

Existing `office_admin` accounts retain manager-level access. They no longer
manage accounts or settings. Existing super admins remain owners; no seed or
database reset is needed.

Staff can see individual order delivery fees and COD amounts needed for dispatch.
Rider cash balances and settlement data are removed from staff API responses.
Financial endpoints return 403. All office roles use realtime for order creation,
updates, assignment/transfer, split, status changes and deletion. Staff receive a
signed `office_staff` token and join `office:operations`, which carries order and
tracking events. They do not join the unrestricted `office` or per-order rooms,
so payment and cash-collection streams remain restricted. Event data triggers a
refetch through the account's existing filtered HTTP API.

Office sockets stay connected when order lists change. Reconnect renews the
signed token and refetches current data, covering changes missed while offline.
Refreshes are grouped and serialized, with a trailing refresh when another event
arrives during a request. Background updates preserve filters and open forms.
If the socket is disconnected, a 15-second HTTP fallback remains available until
it reconnects.

Deploy the updated socket server before the Laravel/frontend update. Its
`/health` response advertises `capabilities.officeOperations: true`. Older socket
servers reject the separate staff role rather than granting unrestricted office
access. Restart the Node.js service after deploying its `src` files, then deploy
the Laravel files and built web assets. No database migration is required.

Changing an account's password or role revokes its API tokens, requiring a new
login. Owners cannot delete themselves or demote themselves. The last owner
cannot be deleted or demoted. Password hashes are excluded from user audit logs.
