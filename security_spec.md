# Security Specification for Network Pass

## 1. Data Invariants
- A `User` can only be created with a valid `discordId`.
- A `Pass` must belong to an existing `User`.
- A `Claim` must reference an existing `User` and `Partner`.
- Only members of the "Verified Member" role can claim discounts.

## 2. The "Dirty Dozen" Payloads
1. Create a user document with a different `discordId` than the authenticated user.
2. Update a user's `roles` field without being an admin.
3. Create a `Pass` for another user.
4. Update a `Pass` status to "active" without permission.
5. Create a `Partner` document as a normal user.
6. Update a `Partner`'s discount code as a normal user.
7. Create a `Claim` for another user.
8. Create a `Claim` with a future `claimedAt` timestamp.
9. Inject 1MB of data into the `name` field of a `User`.
10. Delete another user's `User` profile.
11. List all `User` profiles when not an admin.
12. Create a `Claim` referencing a non-existent `Partner`.

## 3. The Test Runner Plan
I will create `firestore.rules.test.ts` to verify these constraints.
