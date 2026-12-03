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
Financial endpoints return 403. Staff tracking refreshes every 15 seconds through
the filtered HTTP API, rather than joining the unrestricted office socket stream.

Changing an account's password or role revokes its API tokens, requiring a new
login. Owners cannot delete themselves or demote themselves. The last owner
cannot be deleted or demoted. Password hashes are excluded from user audit logs.
