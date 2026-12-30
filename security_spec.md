# Security Specification — Harbor

## 1. Data Invariants

1. **PII Isolation**: User email addresses are stored only in `users/{userId}/private/info`, readable strictly by `userId == request.auth.uid`. Public directory `profiles/{userId}` never stores email or phone fields.
2. **Application Privacy**: A job application in `applications/{applicationId}` may only be read by its `applicantId` or the posting's `posterId`. `posterId` is verified against the real `jobs/{jobId}` document on create via `get()`.
3. **Immutable Ownership & Timestamps**: `creatorId`, `posterId`, `applicantId`, `senderId`, `requesterId`, `callerId`, and `createdAt` cannot be modified after creation. `createdAt == request.time` on create; `updatedAt == request.time` on update.
4. **Master Gate on Subcollections**: Video comments require the parent video to exist; conversation messages require the parent conversation to exist and the user to be a participant (or the lounge channel); call ICE candidates require the parent call to exist and the user to be a participant (and the call not `ended`).
5. **Terminal State Locks**: Applications marked `withdrawn` and calls marked `ended` cannot be reopened or mutated further.
6. **Verified Accounts Only**: All write operations mandate `request.auth != null && request.auth.token.email_verified == true`.
7. **No Blanket List Rules**: Every `allow list` verifies `resource.data` (e.g., `visibility == 'public'`, `request.auth.uid in participantIds`, or owner match).
8. **Strict Key Allowlists & Size Bounds**: Every `isValid[Entity]` helper enforces `hasAll`, `hasOnly`, type checks, string length bounds, URL prefix checks, and regex ID checks (`^[a-zA-Z0-9_\-]+$`).

## 2. The Dirty Dozen Adversarial Payloads

1. **Profile PII Injection**: `{ uid: "u1", displayName: "A", headline: "", location: "", photoURL: "", availability: "Available", visibility: "public", email: "leak@example.com", updatedAt: SERVER_TIME }` → `PERMISSION_DENIED` (shadow key `email`).
2. **Profile Impersonation**: Writing `/profiles/victim` as `attacker` → `PERMISSION_DENIED`.
3. **Unverified Email Write**: Creating a job with `email_verified: false` → `PERMISSION_DENIED`.
4. **Job Shadow Field**: Creating a job with extra `featured: true` key → `PERMISSION_DENIED`.
5. **Application Poster Spoofing**: Creating an application with `posterId: "attacker"` when `jobs/{jobId}.posterId` is `"realOwner"` → `PERMISSION_DENIED`.
6. **Application Status Self-Promotion**: Applicant updating their own application `status` from `"applied"` to `"offer"` → `PERMISSION_DENIED`.
7. **Withdrawn Application Reopen**: Updating an application whose existing status is `"withdrawn"` → `PERMISSION_DENIED`.
8. **Cross-User Application Read**: Non-applicant, non-poster attempting `get` or `list` on `/applications` → `PERMISSION_DENIED`.
9. **Chat Impersonation**: Creating a message in `/conversations/{id}/messages` with `senderId: "otherUser"` → `PERMISSION_DENIED`.
10. **Non-Participant Message Read**: Third party reading messages inside a `direct` conversation where they are not in `participantIds` → `PERMISSION_DENIED`.
11. **Ended Call Mutation**: Updating `offerSdp` or `status` on a call whose existing status is `"ended"` → `PERMISSION_DENIED`.
12. **Oversized Document ID Poisoning**: Creating `/jobs/<200-char-invalid-id>` → `PERMISSION_DENIED`.
