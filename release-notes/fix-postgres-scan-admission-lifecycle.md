Fixed PostgreSQL scans and download synchronization freezing when concurrent
items competed for service configuration locks. Service and account operations
now acquire database admission before their local locks, so waiting work cannot
hold a lock needed by every occupied admission slot.

Manually started jobs, library scans, and durable request dispatches also
receive their own admission context. They can continue after the initiating
HTTP response without reusing its released database transaction. Request
dispatch still waits for the source transaction to commit. This addresses
SeerrNG issue #729.
