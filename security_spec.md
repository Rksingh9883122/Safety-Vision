# Safety Vision — Firestore Security Specification

## 1. Data Invariants
1. **Company Registration Integrity**: A company record must belong to the authenticated user (`ownerUid == request.auth.uid`), require explicit voluntary evaluation consent (`voluntaryConsent == true`), limit free trial duration to 7–30 days (`1 week` to `1 month`), and cap free-tier camera quota at `maxCameras <= 5`.
2. **Camera Stream Ownership & Quota**: A camera stream cannot exist without a valid parent `/companies/{companyId}` document whose `accessStatus == 'active'`, and adding a camera must atomically keep `cameraCount <= maxCameras`.
3. **Observation Referential Integrity**: Every PPE observation must reference an existing `/cameras/{cameraId}` and match the owning `ownerUid` (unless created by Intelsense Admin).
4. **Model Weights Isolation**: Only Intelsense Admins (`admin@intelsense.org` / bootstrapped admin / `/admins/{uid}`) may create, activate, update, or delete trained object-detection weights in `/modelWeights`.
5. **Communication Routing & Deletion Control**: All support messages in `/communications` must target `admin@intelsense.org`, and only Intelsense Admins can delete companies, observations, model weights, or communication logs.

## 2. The "Dirty Dozen" Attack Payloads (Must Return PERMISSION_DENIED)
1. **Self-Assigned Admin Privilege**: Non-admin user attempts to create `/admins/{uid}` for themselves.
2. **Quota Escalation on Signup**: Company Admin tries to register `/companies/{id}` with `maxCameras: 100`.
3. **Trial Duration Bypass**: Company Admin tries to register `/companies/{id}` with `trialDurationDays: 365`.
4. **Missing Voluntary Consent**: Company Admin tries to register with `voluntaryConsent: false`.
5. **Shadow Ghost Field Injection**: Client sends extra `isEnterprise: true` field to `/companies/{id}` or `/cameras/{id}`.
6. **Privilege Escalation Update**: Company Admin updates their own `/companies/{id}` to raise `maxCameras` or flip `accessStatus` from `suspended` to `active`.
7. **Orphaned Camera Creation**: User attempts to create `/cameras/{id}` referencing a non-existent `companyId`.
8. **Camera Quota Exceeded**: User tries to add a 6th camera without atomic `cameraCount <= maxCameras` enforcement.
9. **Unauthorized Model Weight Upload**: Company Admin attempts to create or activate a document in `/modelWeights`.
10. **Email Spoofing Admin Bypass**: Token has `email == 'admin@intelsense.org'` with `email_verified: false`.
11. **Cross-Tenant List Scraping**: Company A lists `/cameras` or `/observations` without filtering to `ownerUid == auth.uid`.
12. **Unauthorized Observation Deletion**: Company Admin attempts to delete historical `/observations/{id}` (reserved for Intelsense Admin).
