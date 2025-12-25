import { ApiResponse } from '../types/env';

// Standard JSON response helper
export function jsonResponse<T>(
    data: ApiResponse<T>,
    status = 200,
    headers: Record<string, string> = {}
): Response {
    return new Response(JSON.stringify(data), {
        status,
        headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            ...headers,
        },
    });
}

// Success response
export function successResponse<T>(
    data: T,
    message?: string,
    meta?: ApiResponse<T>['meta']
): Response {
    return jsonResponse<T>(
        {
            success: true,
            data,
            message,
            meta,
        },
        200
    );
}

// Created response (201)
export function createdResponse<T>(data: T, message?: string): Response {
    return jsonResponse<T>(
        {
            success: true,
            data,
            message: message || 'Resource created successfully',
        },
        201
    );
}

// Error response
export function errorResponse(
    error: string,
    status = 400,
    details?: unknown
): Response {
    return jsonResponse(
        {
            success: false,
            error,
            data: details,
        },
        status
    );
}

// Not found response
export function notFoundResponse(resource = 'Resource'): Response {
    return errorResponse(`${resource} not found`, 404);
}

// Unauthorized response
export function unauthorizedResponse(message = 'Unauthorized'): Response {
    return errorResponse(message, 401);
}

// Forbidden response
export function forbiddenResponse(message = 'Forbidden'): Response {
    return errorResponse(message, 403);
}

// Method not allowed response
export function methodNotAllowedResponse(
    allowedMethods: string[]
): Response {
    return new Response(
        JSON.stringify({
            success: false,
            error: 'Method not allowed',
        }),
        {
            status: 405,
            headers: {
                'Content-Type': 'application/json',
                Allow: allowedMethods.join(', '),
            },
        }
    );
}

// Internal server error response
export function internalErrorResponse(
    error: Error | string,
    includeStack = false
): Response {
    const message =
        error instanceof Error ? error.message : error;
    const stack =
        includeStack && error instanceof Error
            ? error.stack
            : undefined;

    console.error('Internal error:', message, stack);

    return jsonResponse(
        {
            success: false,
            error: 'Internal server error',
        },
        500
    );
}

// CORS headers helper
export function getCorsHeaders(
    origin = '*'
): Record<string, string> {
    return {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Methods':
            'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
            'Content-Type, Authorization',
        'Access-Control-Max-Age': '86400',
    };
}

// Handle CORS preflight
export function handleCors(
    request: Request,
    allowedOrigins?: string[]
): Response | null {
    const origin = request.headers.get('Origin') || '*';

    // Check if origin is allowed
    const isAllowed =
        !allowedOrigins ||
        allowedOrigins.includes('*') ||
        allowedOrigins.includes(origin);

    if (!isAllowed) {
        return forbiddenResponse('Origin not allowed');
    }

    if (request.method === 'OPTIONS') {
        return new Response(null, {
            status: 204,
            headers: getCorsHeaders(origin),
        });
    }

    return null;
}
