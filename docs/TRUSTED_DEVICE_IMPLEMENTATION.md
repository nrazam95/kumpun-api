# Trusted Device Implementation Plan

This document outlines the strategy for implementing a "Trusted Device" mechanism to reduce costs associated with SMS and Email MFA, while providing a seamless approval experience for sensitive transactions via Push Notifications.

## 1. Objectives
- **Cost Efficiency:** Significantly reduce the usage of SMS (Twilio/Firebase) and Email (Resend/Brevo) providers.
- **Enhanced Security:** Move from possession-based (OTP) to device-bound (Trusted Device) identity.
- **Improved UX:** Approve transactions with a single tap on a push notification instead of manually entering 6-digit codes.

---

## 2. Trusted Device Enrollment (Provisioning)

After a user successfully registers or logs in via any provider (Google, Apple, Phone, or Email), they can "Trust" their current device.

### The Flow:
1. **Initial Verification:** The user must first verify their identity using a primary method (SMS or Email OTP).
2. **Device Registration:** The mobile app generates a unique `device_id` and collects hardware metadata.
3. **Trust Request:** The app calls `POST /api/user/device/trust` with the current FCM token and device info.
4. **Binding:** The server updates the `kumpun_user_devices` table, marking the record as `is_trusted = 1` and `trusted_at = NOW()`.
5. **Key Exchange (Optional/Future):** For high-security environments, a public key could be stored to verify signatures from the device's Secure Enclave.

---

## 3. Transaction Approval Flow

When a user performs a sensitive action (e.g., budget deletion, account export, large transaction), the system switches to Push Approval.

### Step-by-Step Mechanism:

1. **Initiation:** The user performs an action on a device (could be the same device or a web dashboard).
2. **Challenge Creation:** 
   - The server generates a unique `request_id`.
   - The request details are stored in **Cloudflare KV** (or a Redis-like cache) with a short TTL (e.g., 5-10 minutes).
   - Format: `approval:{request_id} -> { status: "pending", userId, action, timestamp }`
3. **Push Notification:**
   - The server identifies the user's **Trusted Device(s)** from `kumpun_user_devices`.
   - A high-priority FCM Data Message is sent to these devices.
   - Message Payload: `{ type: "APPROVAL_REQUIRED", requestId: "...", action: "..." }`
4. **Device Interaction:**
   - The mobile app displays a native prompt (ideally requiring Biometrics/FaceID).
   - User taps "Approve" or "Deny".
5. **Resolution:**
   - The app calls `POST /api/user/approval/resolve` with the `request_id` and the decision.
   - The server updates the cache status to `approved` or `denied`.
6. **Polling/Webhook:**
   - The original client waiting for the transaction either polls the status or receives a signal (via WebSocket/SSE) that the request is fulfilled.

---

## 4. Data Architecture

### Database Updates (`kumpun_user_devices`)
Add the following columns to track trust status:
- `is_trusted`: Boolean (Default 0)
- `trusted_at`: Timestamp (Nullable)
- `last_trusted_active_at`: Timestamp (To track usage of the trust)
- `device_metadata`: JSON (Store OS version, model, and hardware ID to detect tampering)

### Cache Schema (Cloudflare KV)
Using KV for fast, temporary storage of pending approvals:
- **Key:** `approval:{requestId}`
- **Value:** JSON object
  ```json
  {
    "userId": "uuid",
    "action": "DELETE_ACCOUNT",
    "status": "pending",
    "payload": { ... },
    "expires_at": 123456789
  }
  ```

---

## 5. Security Considerations

- **Auto-Revocation:** If an FCM token is invalidated or refreshed without proper migration, the "Trusted" status is flagged for re-verification.
- **Biometric Requirement:** The mobile app MUST enforce FaceID/TouchID or Device Passcode before allowing a "Trust" approval signal to be sent.
- **Expiry:** Approval requests MUST expire within a very short window (e.g., 300 seconds) to prevent replay attacks.
- **Multi-Device Conflict:** If a user has multiple trusted devices, the notification is sent to all. The first one to respond resolves the request.

---

## 6. Planned API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/user/device/trust` | POST | Marks current device as trusted (requires valid session). |
| `/api/user/device/untrust` | POST | Revokes trust from a specific device. |
| `/api/user/approval/status/:id`| GET | Polls the status of a pending approval. |
| `/api/user/approval/resolve` | POST | Called by the trusted device to Approve/Deny. |

---

## 7. Migration Plan
1. Update `D1` schema to include `is_trusted` and `device_metadata`.
2. Implement KV-based Approval service.
3. Update `NotificationService` to support Approval-type data payloads.
4. Modify `AuthService` to prioritize Push-Approvals over SMS/Email for registered users.
