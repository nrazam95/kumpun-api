# User Registration & Cloud Sync Implementation Plan

This document outlines the strategy for implementing a cloud-based user registration system for Kumpun, enabling multi-device synchronization and secure identity management.

## 1. Objectives
- Enable social registration/login (Google & Apple).
- Move from "Device-only" to "Account-centric" data model.
- Link multiple devices (FCM tokens) to a single user account.
- Implement a flexible and tier-safe SMTP email system.

---

## 2. Database Schema Evolution (D1)

We will introduce two new tables to manage identities and multi-device relationships.

### `kumpun_users` (Identity)
Stores the central user profile.
- `id`: UUID (Primary Key)
- `email`: String (Unique, Lowercase)
- `full_name`: String
- `avatar_url`: String (Optional)
- `provider`: String ('google' | 'apple')
- `provider_id`: String (Unique per provider)
- `created_at`: Timestamp
- `updated_at`: Timestamp

### `kumpun_user_devices` (FCM Relationship)
Links FCM tokens to users. This allows one user to have multiple active tokens.
- `id`: UUID (Primary Key)
- `user_id`: UUID (Foreign Key to `kumpun_users.id`)
- `fcm_token`: String (Unique)
- `device_name`: String (e.g., "iPhone 15 Pro")
- `device_type`: String ('ios' | 'android' | 'web')
- `last_active_at`: Timestamp
- `created_at`: Timestamp

---

## 3. Social Authentication Flow

### Registration/Login Process
1. **Mobile App:** Initiates Google/Apple Sign-In and receives an `idToken`.
2. **API Endpoint (`POST /api/user/auth/social`):** receives the `idToken` and `provider`.
3. **Verification:**
   - **Google:** Use `google-auth-library` logic (manual fetch to `https://oauth2.googleapis.com/tokeninfo` for Workers compatibility).
   - **Apple:** Verify signature using Apple's public keys.
4. **Account Creation:** If the user doesn't exist (check `provider_id`), create a new `kumpun_users` record.
5. **Session:** Return a JWT signed by our `worker` secret containing `user_id`.

---

## 4. Multi-Device FCM Management

When a user logs in or the FCM token refreshes:
1. The app calls `POST /api/user/device/register` with:
   - `fcm_token`
   - `device_name`
   - `device_type`
2. The API upserts the `kumpun_user_devices` table.
   - If the token exists, it updates the `user_id` and `last_active_at`.
   - This ensures that if a user logs out and another logs in on the same device, the token is reassigned.

**Sending Notifications:**
When sending a notification to a `user_id`, we query `kumpun_user_devices` for all active tokens associated with that ID and send them in batch.

---

## 5. SMTP Infrastructure & Quota Security

To stay within free tiers (e.g., Resend's 3,000/month or Brevo's 300/day), we will implement a persistent quota tracker.

### Provider Strategy: "Resend" (Native Choice)
- **Quota Guard:** Integrated with Cloudflare KV to track daily/monthly sends.
- **Threshold Switching:** Automatically switches to the next provider when the current one reaches **90-95%** of its capacity (Managed via `switchThreshold`).
- **Chain of Command:** `Resend` -> `Brevo` -> `Gmail`.

### Implementation: `EmailService`
We will create a service that wraps the SMTP logic with a **Quota Guard**.

```typescript
interface EmailQuota {
  daily_sent: number;
  monthly_sent: number;
  last_reset_day: string;  // YYYY-MM-DD
  last_reset_month: string; // YYYY-MM
}

// Logic:
// 1. Fetch current quota from Cloudflare KV (e.g., KV_AUTH_QUOTAS)
// 2. Check: if (daily_sent >= PROVIDER_DAILY_LIMIT) -> Stop or Switch Provider
// 3. Send email via Fetch API (to keep worker light)
// 4. Increment KV counters upon success
```

### Flexibility
The `EmailService` will use a driver pattern:
- `ResendDriver`
- `BrevoDriver`
- `SesDriver`
- `MockDriver` (for testing)

---

## 6. Communication Plan (Suggested Emails)

Once users register, we should provide value through their inbox:

1. **Welcome Email:** Sent immediately after registration. Includes tips on how to start tracking their first expense.
2. **Weekly Financial Digest:** A summary of their spending habits for the week vs the previous week.
3. **Budget Legend Status:** Monthly badge/congratulations if they stayed under their budget.
4. **Security Alert:** Email when a new device is linked to their account (Security best practice).
5. **Cloud Backup Confirmation:** A weekly or monthly status update confirming their data is safely synced.

---

## 8. Phone Verification Strategy (Alternative to Email)

If we want to verify users via phone number without high costs, we have three main paths:
---

## 11. Configuration (Internal)
*   **Resend API Key:** (stored as Cloudflare secret `RESEND_API_KEY` — never commit the value)
*   **Brevo API Key:** (TBD)

> **⚠️ Security Note:** Ensure these keys are moved to Cloudflare Worker Secrets (`wrangler secret put RESEND_API_KEY`) before deploying to production.

### Option A: Firebase Phone Auth (The "Safe" Free Path)
- **Status:** Semi-Free.
- **Limit:** 50 SMS per day on the Spark (Free) plan.
- **Pros:** Extremely secure, native integration with iOS/Android.
- **Cons:** Hard limit of 50/day. If Kumpun goes viral, registration stops until the next day unless we move to the Blaze (Paid) plan.

### Option B: Telegram Bot (The "Truly" Free Path)
- **Status:** 100% Free.
- **Workflow:** 
  1. User enters phone number in Kumpun.
  2. App provides a link: `t.me/KumpunVerifyBot?start=CODE`.
  3. User taps link, clicks "Start" in Telegram.
  4. Bot verifies the account instantly.
- **Pros:** Zero cost, high reliability.
- **Cons:** Requires user to have Telegram installed.

### Option C: WhatsApp (The "Premium" Path)
- **Status:** Paid (via Official API) or Risky (via Unofficial API).
- **Official (Meta Cloud API):** Costs ~$0.01 - $0.05 per OTP message. No free tier for authentication.
- **Unofficial (Headless):** Services like *Whapi.cloud* or *Wasender* allow you to use your own WhatsApp number to send messages.
  - **Pros:** Familiar to users.
  - **Cons:** Risk of your WhatsApp number being banned by Meta for automation.

### Option D: iMessage
- **Status:** Not Recommended.
- **Reason:** Apple does not provide a server-side API for iMessage. To send programmatically, you would need a Mac running 24/7 as a "bridge," which is unreliable for a production service.

### Option E: Google Mail (Gmail/Workspace)
- **Status:** Semi-Free.
- **Limit:** 
  - Standard Gmail: 500 emails/day.
  - Google Workspace: 2,000 emails/day.
- **Pros:** High trust, great deliverability.
- **Cons:** Tricky to set up on Cloudflare Workers (requires OAuth2 or App Passwords); manual setup of SPF/DKIM/DMARC is required for domain sending.

### Option F: Firebase Auth Email
- **Status:** Truly Free.
- **Limit:** 1,000 verification emails/day (Spark Plan).
- **Pros:** No API keys needed, zero maintenance.
- **Cons:** Generic templates unless upgraded.

---

---

## 9. Recommended "Hybrid" Approach

1. **Default:** Email Verification (using Resend/Brevo/Gmail) - **[IMPLEMENTED]**
2. **Optional:** Firebase Phone Auth as a secondary method (capped at 50/day to keep it free).
3. **Identity Sync:** Ensure the `kumpun_users` table has both `email` and `phone_number` fields (nullable) to allow users to link both. **[IMPLEMENTED]**

---

## 10. Implementation Status
*   ✅ **Email Service:** Multi-provider (Resend, Brevo, SendGrid, Gmail) with **95% Threshold Switching**.
*   ✅ **Phone Service:** Multi-provider (Firebase, Twilio, WhatsApp) with **90% Threshold Switching**.
*   ✅ **Template System:** Managed HTML templates for Verification, Welcome, and Security alerts.
*   ✅ **User Auth:** Social (Google/Apple) and Email OTP flows implemented.
*   🛠 **Next Step:** Implement Cloud Data Sync (JSON diffing/merging).
