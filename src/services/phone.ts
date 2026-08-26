import { Env } from '../types/env';

/**
 * PHONE SERVICE PROVIDERS CONFIGURATION
 */
export interface PhoneOptions {
    to: string; // E.164 format
    message: string;
}

interface PhoneProvider {
    name: string;
    dailyLimit: number;
    monthlyLimit: number;
    switchThreshold?: number; // 0.0 to 1.0
    send: (options: PhoneOptions, env: Env) => Promise<{ success: boolean; error?: string }>;
}

/**
 * QUOTA MANAGEMENT (Shared logic with Email)
 */
interface PhoneQuota {
    dailyCount: number;
    monthlyCount: number;
    lastUpdated: string;
}

const QUOTA_KEY_PREFIX = 'phone_quota:';

async function getQuota(providerName: string, env: Env): Promise<PhoneQuota> {
    if (!env.CACHE) {
        return { dailyCount: 0, monthlyCount: 0, lastUpdated: new Date().toISOString() };
    }
    const key = `${QUOTA_KEY_PREFIX}${providerName}`;
    const data = await env.CACHE.get(key);
    if (!data) return { dailyCount: 0, monthlyCount: 0, lastUpdated: new Date().toISOString() };

    const quota: PhoneQuota = JSON.parse(data);
    const now = new Date();
    const lastUpdate = new Date(quota.lastUpdated);

    if (now.getDate() !== lastUpdate.getDate() || now.getMonth() !== lastUpdate.getMonth() || now.getFullYear() !== lastUpdate.getFullYear()) {
        quota.dailyCount = 0;
    }
    if (now.getMonth() !== lastUpdate.getMonth() || now.getFullYear() !== lastUpdate.getFullYear()) {
        quota.monthlyCount = 0;
    }
    return quota;
}

async function updateQuota(providerName: string, env: Env, quota: PhoneQuota) {
    if (!env.CACHE) return;
    const key = `${QUOTA_KEY_PREFIX}${providerName}`;
    quota.lastUpdated = new Date().toISOString();
    await env.CACHE.put(key, JSON.stringify(quota));
}

/**
 * PROVIDER IMPLEMENTATIONS
 */

const TwilioProvider: PhoneProvider = {
    name: 'twilio',
    dailyLimit: 100, // Balance dependent, but we set a safety cap
    monthlyLimit: 1000,
    switchThreshold: 0.9, // Switch at 90%
    send: async (options, env) => {
        try {
            if (!env.TWILIO_SID || !env.TWILIO_AUTH_TOKEN) return { success: false, error: 'Missing Twilio credentials' };
            const auth = btoa(`${env.TWILIO_SID}:${env.TWILIO_AUTH_TOKEN}`);
            const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${env.TWILIO_SID}/Messages.json`, {
                method: 'POST',
                headers: {
                    'Authorization': `Basic ${auth}`,
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    To: options.to,
                    From: env.TWILIO_FROM || '',
                    Body: options.message,
                }),
            });
            if (!response.ok) return { success: false, error: await response.text() };
            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

const WhatsAppProvider: PhoneProvider = {
    name: 'whatsapp',
    dailyLimit: 50,
    monthlyLimit: 500,
    switchThreshold: 0.8, // Switch earlier because WhatsApp is more expensive/limited
    send: async (options, env) => {
        try {
            if (!env.WHATSAPP_API_KEY || !env.WHATSAPP_PHONE_ID) return { success: false, error: 'Missing WhatsApp credentials' };
            const response = await fetch(`https://graph.facebook.com/v17.0/${env.WHATSAPP_PHONE_ID}/messages`, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${env.WHATSAPP_API_KEY}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    messaging_product: 'whatsapp',
                    to: options.to.replace('+', ''),
                    type: 'template',
                    template: {
                        name: 'verification_code',
                        language: { code: 'en_US' },
                        components: [{
                            type: 'body',
                            parameters: [{ type: 'text', text: options.message.split(' ')[0] }] // Assuming code is the first word
                        }]
                    }
                }),
            });
            if (!response.ok) return { success: false, error: await response.text() };
            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

const FirebasePhoneProvider: PhoneProvider = {
    name: 'firebase',
    dailyLimit: 50, // Firebase Spark Plan limit
    monthlyLimit: 1500,
    switchThreshold: 0.95,
    send: async (options, env) => {
        try {
            if (!env.FIREBASE_API_KEY) return { success: false, error: 'Missing FIREBASE_API_KEY' };

            // Note: Firebase Phone Auth API generates its own code or handles verification. 
            // If we are passing our own message, Firebase might not be the right choice 
            // for arbitrary SMS, but for OTP verification it is perfect.
            const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendVerificationCode?key=${env.FIREBASE_API_KEY}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    phoneNumber: options.to,
                    // This API often requires a reCAPTCHA token if called from clients, 
                    // but can be configured for server-to-server.
                }),
            });

            if (!response.ok) {
                const error = await response.text();
                // If Firebase rejects because it's not a verification flow, we handle it
                return { success: false, error };
            }

            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

/**
 * MAIN PHONE SERVICE
 */
export async function sendSMS(options: PhoneOptions, env: Env): Promise<{ success: boolean; provider?: string; error?: string }> {
    // Check if phone sending is explicitly disabled
    if (env.ENABLE_PHONE_SENDING === 'false') {
        return { success: false, error: 'Phone sending is disabled' };
    }

    const providers: PhoneProvider[] = [
        FirebasePhoneProvider,
        TwilioProvider,
        WhatsAppProvider,
    ];

    let lastError = 'No phone providers available';

    for (const provider of providers) {
        // 1. Check if configured
        if (provider.name === 'twilio' && !env.TWILIO_SID) continue;
        if (provider.name === 'whatsapp' && !env.WHATSAPP_API_KEY) continue;

        // 2. Check Quota with Threshold
        const quota = await getQuota(provider.name, env);
        const threshold = provider.switchThreshold || 0.95;

        if (quota.dailyCount >= provider.dailyLimit * threshold || quota.monthlyCount >= provider.monthlyLimit * threshold) {
            console.warn(`Phone provider ${provider.name} threshold reached (${quota.dailyCount}/${provider.dailyLimit}). Switching...`);
            continue;
        }

        // 3. Attempt Send
        const result = await provider.send(options, env);
        if (result.success) {
            quota.dailyCount++;
            quota.monthlyCount++;
            await updateQuota(provider.name, env, quota);
            return { success: true, provider: provider.name };
        } else {
            lastError = result.error || 'Unknown provider error';
        }
    }

    return { success: false, error: `All phone providers failed. Last error: ${lastError}` };
}

/**
 * Check if the phone service has any usable providers
 */
export async function hasAvailablePhoneProviders(env: Env): Promise<boolean> {
    // Check if phone authentication is explicitly disabled
    if (env.ENABLE_PHONE_AUTH === 'false') {
        return false;
    }

    const providers: PhoneProvider[] = [
        FirebasePhoneProvider,
        TwilioProvider,
        WhatsAppProvider,
    ];

    for (const provider of providers) {
        // 1. Check if configured
        const isConfigured =
            (provider.name === 'firebase' && !!env.FIREBASE_API_KEY) ||
            (provider.name === 'twilio' && !!env.TWILIO_SID) ||
            (provider.name === 'whatsapp' && !!env.WHATSAPP_API_KEY);

        if (!isConfigured) continue;

        // 2. Check Quota
        const quota = await getQuota(provider.name, env);
        const threshold = provider.switchThreshold || 0.95;

        if (quota.dailyCount < provider.dailyLimit * threshold && quota.monthlyCount < provider.monthlyLimit * threshold) {
            return true;
        }
    }

    return false;
}
