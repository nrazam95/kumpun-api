import { Env } from '../types/env';

/**
 * EMAIL SERVICE PROVIDERS CONFIGURATION
 */
export interface EmailOptions {
    to: string;
    subject: string;
    html: string;
    from?: string;
}

interface EmailProvider {
    name: string;
    dailyLimit: number;
    monthlyLimit: number;
    switchThreshold?: number; // 0.0 to 1.0 (e.g., 0.9 = switch when 90% full)
    send: (options: EmailOptions, env: Env) => Promise<{ success: boolean; error?: string }>;
}

/**
 * QUOTA MANAGEMENT
 */
interface EmailQuota {
    dailyCount: number;
    monthlyCount: number;
    lastUpdated: string; // ISO string
}

const QUOTA_KEY_PREFIX = 'email_quota:';

async function getQuota(providerName: string, env: Env): Promise<EmailQuota> {
    if (!env.CACHE) {
        return { dailyCount: 0, monthlyCount: 0, lastUpdated: new Date().toISOString() };
    }

    const key = `${QUOTA_KEY_PREFIX}${providerName}`;
    const data = await env.CACHE.get(key);

    if (!data) {
        return { dailyCount: 0, monthlyCount: 0, lastUpdated: new Date().toISOString() };
    }

    const quota: EmailQuota = JSON.parse(data);
    const now = new Date();
    const lastUpdate = new Date(quota.lastUpdated);

    // Reset daily if it's a new day
    if (now.getDate() !== lastUpdate.getDate() || now.getMonth() !== lastUpdate.getMonth() || now.getFullYear() !== lastUpdate.getFullYear()) {
        quota.dailyCount = 0;
    }

    // Reset monthly if it's a new month
    if (now.getMonth() !== lastUpdate.getMonth() || now.getFullYear() !== lastUpdate.getFullYear()) {
        quota.monthlyCount = 0;
    }

    return quota;
}

async function updateQuota(providerName: string, env: Env, quota: EmailQuota) {
    if (!env.CACHE) return;
    const key = `${QUOTA_KEY_PREFIX}${providerName}`;
    quota.lastUpdated = new Date().toISOString();
    await env.CACHE.put(key, JSON.stringify(quota));
}

/**
 * PROVIDER IMPLEMENTATIONS
 */

const ResendProvider: EmailProvider = {
    name: 'resend',
    dailyLimit: 100, // Safe buffer for free tier
    monthlyLimit: 3000,
    send: async (options, env) => {
        try {
            const resendKey = env.RESEND_API_KEY;
            if (!resendKey) return { success: false, error: 'Missing RESEND_API_KEY' };

            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${resendKey}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    from: options.from || env.EMAIL_FROM || 'Kumpun <notifications@kumpun.app>',
                    to: [options.to],
                    subject: options.subject,
                    html: options.html,
                }),
            });

            if (!response.ok) {
                const error = await response.text();
                return { success: false, error };
            }

            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

const BrevoProvider: EmailProvider = {
    name: 'brevo',
    dailyLimit: 300,
    monthlyLimit: 9000,
    send: async (options, env) => {
        try {
            if (!env.BREVO_API_KEY) return { success: false, error: 'Missing BREVO_API_KEY' };

            const response = await fetch('https://api.brevo.com/v3/smtp/email', {
                method: 'POST',
                headers: {
                    'api-key': env.BREVO_API_KEY,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    sender: { name: 'Kumpun', email: env.EMAIL_FROM || 'notifications@kumpun.app' },
                    to: [{ email: options.to }],
                    subject: options.subject,
                    htmlContent: options.html,
                }),
            });

            if (!response.ok) {
                const error = await response.text();
                return { success: false, error };
            }

            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

const SendGridProvider: EmailProvider = {
    name: 'sendgrid',
    dailyLimit: 100, // SendGrid Free Plan limit
    monthlyLimit: 3000,
    switchThreshold: 0.95,
    send: async (options, env) => {
        try {
            if (!env.SENDGRID_API_KEY) return { success: false, error: 'Missing SENDGRID_API_KEY' };

            const response = await fetch('https://api.sendgrid.com/v3/mail/send', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${env.SENDGRID_API_KEY}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    personalizations: [{ to: [{ email: options.to }] }],
                    from: { email: env.EMAIL_FROM || 'notifications@kumpun.app', name: 'Kumpun' },
                    subject: options.subject,
                    content: [{ type: 'text/html', value: options.html }],
                }),
            });

            if (!response.ok) {
                const error = await response.text();
                return { success: false, error };
            }

            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

const GmailProvider: EmailProvider = {
    name: 'gmail',
    dailyLimit: 500, // Gmail free limit
    monthlyLimit: 15000,
    send: async (options, env) => {
        try {
            if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) return { success: false, error: 'Missing Gmail credentials' };

            // Gmail SMTP via Web API (using a relay or direct if possible)
            // Since Workers can't do direct TCP/SMTP without extra help, 
            // we recommend using Gmail API but for simplicity here we'll 
            // assume a fetch-based relay or suggest the Gmail API approach.
            // For this implementation, we'll use a standard fetch to a mock/relay
            // or simply document that native Gmail requires the Gmail API.

            const response = await fetch('https://gmail-relay.volkstech.workers.dev/send', { // Placeholder for a relay or Gmail API
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Gmail-User': env.GMAIL_USER, 'X-Gmail-Pass': env.GMAIL_APP_PASSWORD },
                body: JSON.stringify(options),
            });

            if (!response.ok) return { success: false, error: await response.text() };
            return { success: true };
        } catch (e) {
            return { success: false, error: e instanceof Error ? e.message : 'Unknown error' };
        }
    },
};

/**
 * MAIN EMAIL SERVICE
 */
export async function sendEmail(options: EmailOptions, env: Env): Promise<{ success: boolean; provider?: string; error?: string }> {
    // Check if email sending is explicitly disabled
    if (env.ENABLE_EMAIL_SENDING === 'false') {
        return { success: false, error: 'Email sending is disabled' };
    }

    const providers: EmailProvider[] = [
        ResendProvider,
        BrevoProvider,
        SendGridProvider,
        GmailProvider,
    ];

    let lastError = 'No providers available';

    for (const provider of providers) {
        // 1. Check if configured
        if (provider.name === 'resend' && !env.RESEND_API_KEY) continue;
        if (provider.name === 'brevo' && !env.BREVO_API_KEY) continue;

        // 2. Check Quota
        const quota = await getQuota(provider.name, env);

        // Buffer logic: Switch if we reach the threshold (e.g., 90%)
        const threshold = provider.switchThreshold || 0.95; // Default 95%
        const dailyThresholdCount = provider.dailyLimit * threshold;
        const monthlyThresholdCount = provider.monthlyLimit * threshold;

        if (quota.dailyCount >= dailyThresholdCount || quota.monthlyCount >= monthlyThresholdCount) {
            console.warn(`Email provider ${provider.name} nearing limit (${quota.dailyCount}/${provider.dailyLimit}). Switching...`);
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

    return { success: false, error: `All providers failed. Last error: ${lastError}` };
}

/**
 * Check if the email service has any usable providers
 */
export async function hasAvailableEmailProviders(env: Env): Promise<boolean> {
    // Check if email authentication is explicitly disabled
    if (env.ENABLE_EMAIL_AUTH === 'false') {
        return false;
    }

    const providers: EmailProvider[] = [
        ResendProvider,
        BrevoProvider,
        SendGridProvider,
        GmailProvider,
    ];

    for (const provider of providers) {
        // 1. Check if configured
        const isConfigured =
            (provider.name === 'resend' && !!env.RESEND_API_KEY) ||
            (provider.name === 'brevo' && !!env.BREVO_API_KEY) ||
            (provider.name === 'sendgrid' && !!env.SENDGRID_API_KEY) ||
            (provider.name === 'gmail' && !!env.GMAIL_USER && !!env.GMAIL_APP_PASSWORD);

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
