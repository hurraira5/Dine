# Firestore Security Specification & Dirty-Dozen Adversarial TDD

## 1. Data Invariants
- All user accounts isolate PII (`email`, `phone`) under `/users/{userId}/private/{docId}`; `/users/{userId}` stores only non-PII identity attributes (`uid`, `userCode`, `username`, `displayName`, `role`).
- Self-signup cannot escalate RBAC privileges: creating `/users/{userId}` restricts `role` to `'staff'` unless `isAdmin()` is true.
- Every tenant sub-resource (`branches`, `categories`, `menuItems`, `orders`, `activityLogs`) under `/restaurants/{restaurantId}` requires the parent `/restaurants/{restaurantId}` document to exist via `exists()` / `get()`, preventing orphaned records.
- Terminal order states (`delivered`, `completed`, `rejected`) lock against further non-admin mutations.
- All document IDs are hardened via `isValidId()` (`^[a-zA-Z0-9_\-]+$`, max 128 chars), every string enforces explicit `.size()` bounds, and timestamps enforce `request.time`.

## 2. Dirty Dozen Attack Payloads (All Expected `PERMISSION_DENIED`)
1. **Identity Spoofing**: Creating `/users/victim_uid` while signed in as `attacker_uid`.
2. **Privilege Escalation**: Creating `/users/attacker_uid` with `role: "super_admin"`.
3. **Ghost / Shadow Field Injection**: Updating `/restaurants/{id}` with `{ name: "New", isVerified: true }`.
4. **Email Spoofing**: Admin check attempt with matching email where `email_verified == false`.
5. **PII Blanket Read**: Signed-in non-owner reading `/users/{otherUid}/private/info`.
6. **Blanket List Query**: Listing `/restaurants/{id}/orders` without filtering `customerUid == request.auth.uid` or owner/admin check.
7. **Resource Poisoning**: Writing a document with a 1,500-character ID or oversized `name` (> 120 chars).
8. **State Shortcutting**: Non-admin updating an already `'completed'` order back to `'preparing'`.
9. **Timestamp Forgery**: Writing `createdAt` or `updatedAt` with a client-supplied past timestamp instead of `request.time`.
10. **Orphaned Subcollection Write**: Creating `/restaurants/missing_rest/categories/cat_1` when the parent restaurant does not exist.
11. **Owner Mutation / Immutability Bypass**: Attempting to change `ownerUid` or `createdAt` on an update to `/restaurants/{id}`.
12. **Unverified User Write**: Attempting to create a restaurant or order when `request.auth.token.email_verified == false`.
