/**
 * EMAIL TEMPLATE SERVICE
 * Handles rendering of HTML emails with dynamic placeholders.
 */

export interface EmailTemplate {
    subject: string;
    html: string;
}

export type TemplateName = 'verification' | 'welcome' | 'reset_password' | 'security_alert';

const TEMPLATES: Record<TemplateName, EmailTemplate> = {
    verification: {
        subject: '{{code}} is your Kumpun verification code',
        html: `
			<div style="font-family: sans-serif; max-width: 400px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
				<div style="text-align: center; margin-bottom: 20px;">
					<h1 style="color: #4338ca; margin: 0;">Kumpun</h1>
				</div>
				<h2 style="color: #1f2937; text-align: center;">Verify your email</h2>
				<p style="color: #4b5563; line-height: 1.5;">Hi {{name}},</p>
				<p style="color: #4b5563; line-height: 1.5;">Please use the following code to verify your email address. It will expire in 15 minutes.</p>
				<div style="background: #f3f4f6; padding: 20px; text-align: center; font-size: 32px; font-weight: bold; letter-spacing: 10px; color: #111827; border-radius: 12px; margin: 25px 0;">
					{{code}}
				</div>
				<p style="color: #6b7280; font-size: 12px; text-align: center;">If you didn't request this code, you can safely ignore this email.</p>
				<hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
				<p style="color: #9ca3af; font-size: 11px; text-align: center;">&copy; 2026 Kumpun Inc. All rights reserved.</p>
			</div>
		`
    },
    welcome: {
        subject: 'Welcome to Kumpun, {{name}}!',
        html: `
			<div style="font-family: sans-serif; max-width: 400px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
				<h2 style="color: #4338ca;">Welcome to the family!</h2>
				<p>Hi {{name}}, we're so excited to have you on board with Kumpun.</p>
				<p>You can now start tracking your expenses and syncing them across all your devices.</p>
				<div style="text-align: center; margin-top: 30px;">
					<a href="https://kumpun.app/dashboard" style="background: #4338ca; color: white; padding: 12px 25px; text-decoration: none; border-radius: 5px; font-weight: bold;">Go to Dashboard</a>
				</div>
			</div>
		`
    },
    reset_password: {
        subject: 'Reset your Kumpun password',
        html: `
			<div style="font-family: sans-serif; max-width: 400px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
				<h2 style="color: #1f2937;">Password Reset</h2>
				<p>We received a request to reset your password. Use the code below to proceed:</p>
				<div style="background: #fef2f2; padding: 15px; text-align: center; font-size: 24px; font-weight: bold; color: #dc2626; border-radius: 8px;">
					{{code}}
				</div>
				<p style="color: #6b7280; font-size: 12px; margin-top: 20px;">If you didn't request this, please change your password immediately.</p>
			</div>
		`
    },
    security_alert: {
        subject: 'New login detected on Kumpun',
        html: `
			<div style="font-family: sans-serif; max-width: 400px; margin: auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
				<h2 style="color: #dc2626;">Security Alert</h2>
				<p>A new device was linked to your account:</p>
				<ul style="color: #374151;">
					<li><strong>Device:</strong> {{deviceName}}</li>
					<li><strong>Time:</strong> {{time}}</li>
				</ul>
				<p>If this was you, you can ignore this email. If not, please secure your account.</p>
			</div>
		`
    }
};

/**
 * Render a template with data
 */
export function renderTemplate(name: TemplateName, data: Record<string, string>): EmailTemplate {
    const template = TEMPLATES[name];
    if (!template) throw new Error(`Template ${name} not found`);

    let renderedHtml = template.html;
    let renderedSubject = template.subject;

    for (const [key, value] of Object.entries(data)) {
        const placeholder = new RegExp(`{{${key}}}`, 'g');
        renderedHtml = renderedHtml.replace(placeholder, value);
        renderedSubject = renderedSubject.replace(placeholder, value);
    }

    return {
        subject: renderedSubject,
        html: renderedHtml
    };
}
