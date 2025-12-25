/**
 * Kumpun API - Cloudflare Worker
 * 
 * Multi-schema D1 database API for Volkstech and Kumpun apps
 * - Dashboard API: Admin notification management
 * - User API: FCM token registration and management
 * - Scheduled: Automatic token cleanup and notification processing
 */

import { Env } from './types/env';
import { handleUserRoutes } from './routes/user';
import { handleDashboardRoutes } from './routes/dashboard';
import { handleScheduled } from './scheduled/cleanup';
import {
	handleCors,
	getCorsHeaders,
	notFoundResponse,
	internalErrorResponse,
	methodNotAllowedResponse,
} from './utils/response';

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const path = url.pathname;

		// Handle CORS preflight
		const corsResponse = handleCors(request);
		if (corsResponse) {
			return corsResponse;
		}

		try {
			// Health check endpoint
			if (path === '/' || path === '/health') {
				return new Response(
					JSON.stringify({
						status: 'ok',
						service: 'kumpun-api',
						environment: env.ENVIRONMENT || 'development',
						timestamp: new Date().toISOString(),
					}),
					{
						headers: {
							'Content-Type': 'application/json',
							...getCorsHeaders(),
						},
					}
				);
			}

			// Route to appropriate handler
			let response: Response;

			if (path.startsWith('/api/user/')) {
				// User-facing API routes
				const userPath = path.replace('/api/user', '');
				response = await handleUserRoutes(request, env, userPath);
			} else if (path.startsWith('/api/dashboard/')) {
				// Admin dashboard API routes
				const dashboardPath = path.replace('/api/dashboard', '');
				response = await handleDashboardRoutes(request, env, dashboardPath);
			} else {
				response = notFoundResponse('Endpoint');
			}

			// Add CORS headers to response
			const origin = request.headers.get('Origin') || '*';
			const corsHeaders = getCorsHeaders(origin);

			const newHeaders = new Headers(response.headers);
			for (const [key, value] of Object.entries(corsHeaders)) {
				newHeaders.set(key, value);
			}

			return new Response(response.body, {
				status: response.status,
				statusText: response.statusText,
				headers: newHeaders,
			});
		} catch (error) {
			console.error('Unhandled error:', error);
			return internalErrorResponse(error instanceof Error ? error : new Error('Unknown error'));
		}
	},

	// Scheduled handler for cron triggers
	async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
		await handleScheduled(controller, env, ctx);
	},
} satisfies ExportedHandler<Env>;
