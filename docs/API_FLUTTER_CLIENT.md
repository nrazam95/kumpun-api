# Kumpun API - Flutter Client Documentation

> **Base URL**: `https://kumpun-api.volkstech.org` (Production)  
> **Base URL**: `https://kumpun-api-staging.volkstech.org` (Staging)  

This document provides complete API reference for the **Flutter/Dart** mobile application. These endpoints handle FCM token registration for push notifications.

---

## Table of Contents

1. [Overview](#overview)
2. [Authentication Note](#authentication-note)
3. [Common Headers](#common-headers)
4. [Response Format](#response-format)
5. [Error Handling](#error-handling)
6. [Endpoints](#endpoints)
   - [Register FCM Token](#register-fcm-token)
   - [Unregister FCM Token](#unregister-fcm-token)
   - [Refresh FCM Token](#refresh-fcm-token)
   - [Check Token Status](#check-token-status)
7. [Complete Dart Implementation](#complete-dart-implementation)
8. [Keycloak User Authentication](#keycloak-user-authentication)
9. [Integration Guide](#integration-guide)

---

## Overview

The User API provides endpoints for Flutter apps to:
- Register FCM tokens for push notifications
- Refresh tokens when Firebase generates new ones
- Unregister tokens when user opts out
- Check token registration status

**Important Notes:**
- FCM tokens expire after **127 days** from registration
- Each registration/refresh resets the 127-day timer
- Tokens are **NOT linked to user accounts** (anonymous push)
- Failed push notifications automatically deactivate tokens

---

## Authentication Note

The FCM token endpoints do **NOT require authentication** - they are designed for anonymous push notification registration.

However, when **Keycloak SSO** is enabled on the server, user authentication is available for future features that require user identity (e.g., syncing user preferences, linked notifications, etc.). See the [Keycloak User Authentication](#keycloak-user-authentication) section for details.

---

## Common Headers

Include these headers in **all requests**:

```dart
final headers = {
  'Content-Type': 'application/json',
  'Accept': 'application/json',
};
```

| Header | Value | Required | Description |
|--------|-------|----------|-------------|
| `Content-Type` | `application/json` | Yes (POST/PUT) | Request body format |
| `Accept` | `application/json` | Optional | Expected response format |

**No authentication required** - these are anonymous endpoints.

---

## Response Format

### Success Response
```json
{
  "success": true,
  "data": { ... },
  "message": "Optional success message"
}
```

### Error Response
```json
{
  "success": false,
  "error": "Error description",
  "data": null
}
```

### Dart Model
```dart
class ApiResponse<T> {
  final bool success;
  final T? data;
  final String? error;
  final String? message;

  ApiResponse({
    required this.success,
    this.data,
    this.error,
    this.message,
  });

  factory ApiResponse.fromJson(
    Map<String, dynamic> json,
    T Function(Map<String, dynamic>)? fromJsonT,
  ) {
    return ApiResponse(
      success: json['success'] as bool,
      data: json['data'] != null && fromJsonT != null
          ? fromJsonT(json['data'] as Map<String, dynamic>)
          : json['data'] as T?,
      error: json['error'] as String?,
      message: json['message'] as String?,
    );
  }
}
```

---

## Error Handling

| HTTP Status | Meaning | Action |
|-------------|---------|--------|
| `200` | Success | Process response |
| `201` | Created | Token registered |
| `400` | Bad Request | Check request body |
| `404` | Not Found | Token not registered |
| `500` | Server Error | Retry with backoff |

### Dart Error Handling
```dart
try {
  final response = await http.post(uri, headers: headers, body: body);
  final json = jsonDecode(response.body) as Map<String, dynamic>;
  
  if (response.statusCode >= 200 && response.statusCode < 300) {
    return ApiResponse.fromJson(json, parseData);
  } else if (response.statusCode == 400) {
    throw BadRequestException(json['error'] ?? 'Invalid request');
  } else if (response.statusCode == 404) {
    throw NotFoundException(json['error'] ?? 'Not found');
  } else {
    throw ServerException('Server error: ${response.statusCode}');
  }
} on SocketException {
  throw NetworkException('No internet connection');
} on TimeoutException {
  throw NetworkException('Request timed out');
}
```

---

## Endpoints

---

### Register FCM Token

`POST /api/user/fcm-token`

Register a new FCM token or update an existing one. Call this when:
- App starts for the first time
- Firebase generates a new token
- User grants notification permission

**Authentication Required**: ❌ No

#### Request

```http
POST /api/user/fcm-token
Content-Type: application/json
```

**Body:**
```json
{
  "fcm_token": "dK9x...your_firebase_token...Yz",
  "device_type": "android",
  "device_info": {
    "model": "Pixel 7",
    "os_version": "14",
    "manufacturer": "Google"
  },
  "app_version": "1.2.3"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `fcm_token` | string | **Yes** | Firebase Cloud Messaging token from `FirebaseMessaging.instance.getToken()` |
| `device_type` | string | **Yes** | One of: `ios`, `android`, `web` |
| `device_info` | object | No | Device metadata for analytics |
| `app_version` | string | No | Your app version (e.g., `1.2.3`) |

**Device Info Suggestions:**
```dart
final deviceInfo = {
  'model': deviceData.model,           // e.g., "Pixel 7"
  'os_version': deviceData.version,    // e.g., "14"
  'manufacturer': deviceData.brand,    // e.g., "Google"
  'sdk_int': deviceData.sdkInt,        // e.g., 34  (Android only)
  'device_id': deviceData.id,          // Anonymous device ID
};
```

#### Response

**Success (201):**
```json
{
  "success": true,
  "data": {
    "id": "fcm_abc123def456",
    "expires_at": "2026-04-30T12:00:00Z"
  },
  "message": "FCM token registered successfully"
}
```

| Field | Type | Description |
|-------|------|-------------|
| `id` | string | Server-side token ID (store locally for reference) |
| `expires_at` | string | ISO8601 expiration date (127 days from now) |

**Error (400):**
```json
{
  "success": false,
  "error": "fcm_token is required and must be a string"
}
```

```json
{
  "success": false,
  "error": "device_type must be \"ios\", \"android\", or \"web\""
}
```

#### Dart Example
```dart
Future<FcmTokenResponse> registerFcmToken({
  required String fcmToken,
  required String deviceType,
  Map<String, dynamic>? deviceInfo,
  String? appVersion,
}) async {
  final uri = Uri.parse('$baseUrl/api/user/fcm-token');
  
  final body = jsonEncode({
    'fcm_token': fcmToken,
    'device_type': deviceType,
    if (deviceInfo != null) 'device_info': deviceInfo,
    if (appVersion != null) 'app_version': appVersion,
  });

  final response = await http.post(
    uri,
    headers: {'Content-Type': 'application/json'},
    body: body,
  );

  final json = jsonDecode(response.body) as Map<String, dynamic>;

  if (response.statusCode == 201 && json['success'] == true) {
    return FcmTokenResponse.fromJson(json['data']);
  }

  throw Exception(json['error'] ?? 'Failed to register FCM token');
}

class FcmTokenResponse {
  final String id;
  final DateTime expiresAt;

  FcmTokenResponse({required this.id, required this.expiresAt});

  factory FcmTokenResponse.fromJson(Map<String, dynamic> json) {
    return FcmTokenResponse(
      id: json['id'] as String,
      expiresAt: DateTime.parse(json['expires_at'] as String),
    );
  }
}
```

---

### Unregister FCM Token

`DELETE /api/user/fcm-token`

Remove FCM token when user opts out of notifications.

**Authentication Required**: ❌ No

#### Request

```http
DELETE /api/user/fcm-token
Content-Type: application/json
```

**Body:**
```json
{
  "fcm_token": "dK9x...your_firebase_token...Yz"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `fcm_token` | string | **Yes** | The FCM token to unregister |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": null,
  "message": "FCM token unregistered successfully"
}
```

**Error (404):**
```json
{
  "success": false,
  "error": "FCM token not found"
}
```

#### Dart Example
```dart
Future<void> unregisterFcmToken(String fcmToken) async {
  final uri = Uri.parse('$baseUrl/api/user/fcm-token');
  
  final response = await http.delete(
    uri,
    headers: {'Content-Type': 'application/json'},
    body: jsonEncode({'fcm_token': fcmToken}),
  );

  final json = jsonDecode(response.body) as Map<String, dynamic>;

  if (response.statusCode != 200 || json['success'] != true) {
    throw Exception(json['error'] ?? 'Failed to unregister FCM token');
  }
}
```

---

### Refresh FCM Token

`PUT /api/user/fcm-token/refresh`

Update to a new FCM token when Firebase rotates the token. This:
1. Deactivates the old token
2. Registers the new token
3. Resets the 127-day expiry

**Authentication Required**: ❌ No

#### Request

```http
PUT /api/user/fcm-token/refresh
Content-Type: application/json
```

**Body:**
```json
{
  "old_fcm_token": "old_token_abc123...",
  "new_fcm_token": "new_token_xyz789...",
  "device_type": "android",
  "device_info": {
    "model": "Pixel 7",
    "os_version": "14"
  },
  "app_version": "1.2.4"
}
```

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `old_fcm_token` | string | **Yes** | Previous FCM token |
| `new_fcm_token` | string | **Yes** | New FCM token from Firebase |
| `device_type` | string | No | `ios`, `android`, or `web` (default: `android`) |
| `device_info` | object | No | Updated device metadata |
| `app_version` | string | No | Current app version |

#### Response

**Success (200):**
```json
{
  "success": true,
  "data": {
    "id": "fcm_new789xyz",
    "expires_at": "2026-04-30T12:00:00Z"
  },
  "message": "FCM token refreshed successfully"
}
```

**Error (400):**
```json
{
  "success": false,
  "error": "old_fcm_token and new_fcm_token are required"
}
```

#### Dart Example
```dart
Future<FcmTokenResponse> refreshFcmToken({
  required String oldToken,
  required String newToken,
  required String deviceType,
  Map<String, dynamic>? deviceInfo,
  String? appVersion,
}) async {
  final uri = Uri.parse('$baseUrl/api/user/fcm-token/refresh');
  
  final body = jsonEncode({
    'old_fcm_token': oldToken,
    'new_fcm_token': newToken,
    'device_type': deviceType,
    if (deviceInfo != null) 'device_info': deviceInfo,
    if (appVersion != null) 'app_version': appVersion,
  });

  final response = await http.put(
    uri,
    headers: {'Content-Type': 'application/json'},
    body: body,
  );

  final json = jsonDecode(response.body) as Map<String, dynamic>;

  if (response.statusCode == 200 && json['success'] == true) {
    return FcmTokenResponse.fromJson(json['data']);
  }

  throw Exception(json['error'] ?? 'Failed to refresh FCM token');
}
```

---

### Check Token Status

`GET /api/user/fcm-token/status`

Check if a token is registered and active. Use this to:
- Verify token state on app launch
- Check if re-registration is needed
- Display notification status to user

**Authentication Required**: ❌ No

#### Request

```http
GET /api/user/fcm-token/status?token=dK9x...your_token...Yz
```

**Query Parameters:**

| Parameter | Type | Required | Description |
|-----------|------|----------|-------------|
| `token` | string | **Yes** | FCM token to check |

#### Response

**Registered and Active (200):**
```json
{
  "success": true,
  "data": {
    "registered": true,
    "active": true,
    "expires_at": "2026-04-30T12:00:00Z",
    "days_until_expiry": 120
  }
}
```

**Registered but Expired/Inactive (200):**
```json
{
  "success": true,
  "data": {
    "registered": true,
    "active": false,
    "expires_at": "2025-01-01T12:00:00Z",
    "days_until_expiry": -30
  }
}
```

**Not Registered (200):**
```json
{
  "success": true,
  "data": {
    "registered": false,
    "active": false
  }
}
```

| Field | Type | Description |
|-------|------|-------------|
| `registered` | boolean | Whether token exists in database |
| `active` | boolean | Whether token is active and not expired |
| `expires_at` | string? | ISO8601 expiration date (only if registered) |
| `days_until_expiry` | integer? | Days until expiry (negative if expired) |

**Error (400):**
```json
{
  "success": false,
  "error": "token query parameter is required"
}
```

#### Dart Example
```dart
Future<FcmTokenStatus> checkTokenStatus(String fcmToken) async {
  final uri = Uri.parse('$baseUrl/api/user/fcm-token/status')
      .replace(queryParameters: {'token': fcmToken});

  final response = await http.get(uri);

  final json = jsonDecode(response.body) as Map<String, dynamic>;

  if (response.statusCode == 200 && json['success'] == true) {
    return FcmTokenStatus.fromJson(json['data']);
  }

  throw Exception(json['error'] ?? 'Failed to check token status');
}

class FcmTokenStatus {
  final bool registered;
  final bool active;
  final DateTime? expiresAt;
  final int? daysUntilExpiry;

  FcmTokenStatus({
    required this.registered,
    required this.active,
    this.expiresAt,
    this.daysUntilExpiry,
  });

  factory FcmTokenStatus.fromJson(Map<String, dynamic> json) {
    return FcmTokenStatus(
      registered: json['registered'] as bool,
      active: json['active'] as bool,
      expiresAt: json['expires_at'] != null
          ? DateTime.parse(json['expires_at'] as String)
          : null,
      daysUntilExpiry: json['days_until_expiry'] as int?,
    );
  }

  bool get needsRefresh => daysUntilExpiry != null && daysUntilExpiry! < 7;
}
```

---

## Flutter Package Architecture

> **Important for AI Developers**: Follow the code conventions and architecture patterns described below exactly. All HTTP-related code must be isolated in the `http_repository` package with fail-safe error handling.

### Package Structure

The API client should be implemented as a separate package under the `packages` folder:

```
kumpun/
├── libs/
├     ├──bloc/
│     │     ├── notification_bloc.dart
│     │     ├── notification_event.dart
│     │     └── notification_state.dart
│     ├── main.dart
│     ├── app.dart
│     └── screens/
│         └── notification_settings_screen.dart (create indipendent screen, the button to open it is in notification screen)
│
├── packages/
│   └── http_repository/
│       ├── lib/
│       │   ├── http_repository.dart           # Barrel export
│       │   └── src/
│       │       ├── dao/                        # HTTP request handlers
│       │       │   ├── base_dao.dart
│       │       │   └── fcm_token_dao.dart
│       │       ├── model/                      # Data models
│       │       │   ├── api_response.dart
│       │       │   ├── fcm_token.dart
│       │       │   └── fcm_token_status.dart
│       │       └── repository/                 # Stream controllers
│       │           ├── base_repository.dart
│       │           └── fcm_token_repository.dart
│       ├── pubspec.yaml
│       └── test/
│
└── pubspec.yaml
```

---

### Code Conventions for AI Developers

#### ⚠️ CRITICAL: Fail-Safe Error Handling

**All HTTP errors must be handled silently. The user must NEVER see API errors.**

```dart
// ❌ NEVER DO THIS - Shows error to user
try {
  await registerToken();
} catch (e) {
  showError(context, 'Failed to register: $e');  // ❌ WRONG
}

// ✅ ALWAYS DO THIS - Silent failure, app continues working
try {
  await registerToken();
} catch (e) {
  debugPrint('FCM registration failed (non-critical): $e');  // ✅ Log only
  // App continues working normally
}
```

#### Core Principles

1. **Silent Failures**: API errors are logged but never shown to users
2. **Graceful Degradation**: App must work without network connectivity
3. **Non-Blocking**: API calls must not block the UI
4. **Retry Logic**: Use exponential backoff for transient failures
5. **Caching**: Cache responses locally where possible

---

### Package: `http_repository`

#### `pubspec.yaml`

```yaml
# packages/http_repository/pubspec.yaml
name: http_repository
description: HTTP repository for Kumpun API communication
version: 1.0.0
publish_to: none

environment:
  sdk: '>=3.0.0 <4.0.0'

dependencies:
  http: ^1.2.0
  rxdart: ^0.28.0
  shared_preferences: ^2.2.0
  device_info_plus: ^10.0.0
  package_info_plus: ^8.0.0
  firebase_messaging: ^15.0.0

dev_dependencies:
  flutter_test:
    sdk: flutter
  mocktail: ^1.0.0
```

#### Barrel Export

```dart
// packages/http_repository/lib/http_repository.dart

library http_repository;

// Models
export 'src/model/api_response.dart';
export 'src/model/fcm_token.dart';
export 'src/model/fcm_token_status.dart';

// Repository
export 'src/repository/fcm_token_repository.dart';
```

---

### DAO Layer (Data Access Objects)

DAOs handle raw HTTP requests. They should NOT be accessed directly from the app.

#### Base DAO

```dart
// packages/http_repository/lib/src/dao/base_dao.dart

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

/// Base DAO with fail-safe HTTP handling
/// 
/// AI DEVELOPER NOTE:
/// - All methods return null on failure (never throw to caller)
/// - Errors are logged via debugPrint (never shown to user)
/// - Timeouts are enforced to prevent hanging
abstract class BaseDao {
  static const Duration _timeout = Duration(seconds: 10);
  
  final http.Client _client;
  final String baseUrl;
  
  BaseDao({
    required this.baseUrl,
    http.Client? client,
  }) : _client = client ?? http.Client();

  /// Safe GET request - returns null on any failure
  @protected
  Future<Map<String, dynamic>?> safeGet(String path) async {
    try {
      final response = await _client
          .get(Uri.parse('$baseUrl$path'))
          .timeout(_timeout);
      
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return jsonDecode(response.body) as Map<String, dynamic>;
      }
      
      debugPrint('[DAO] GET $path failed: ${response.statusCode}');
      return null;
    } on SocketException catch (e) {
      debugPrint('[DAO] Network error on GET $path: $e');
      return null;
    } on TimeoutException catch (e) {
      debugPrint('[DAO] Timeout on GET $path: $e');
      return null;
    } catch (e) {
      debugPrint('[DAO] Unexpected error on GET $path: $e');
      return null;
    }
  }

  /// Safe POST request - returns null on any failure
  @protected
  Future<Map<String, dynamic>?> safePost(
    String path, 
    Map<String, dynamic> body,
  ) async {
    try {
      final response = await _client
          .post(
            Uri.parse('$baseUrl$path'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(_timeout);
      
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return jsonDecode(response.body) as Map<String, dynamic>;
      }
      
      debugPrint('[DAO] POST $path failed: ${response.statusCode}');
      return null;
    } on SocketException catch (e) {
      debugPrint('[DAO] Network error on POST $path: $e');
      return null;
    } on TimeoutException catch (e) {
      debugPrint('[DAO] Timeout on POST $path: $e');
      return null;
    } catch (e) {
      debugPrint('[DAO] Unexpected error on POST $path: $e');
      return null;
    }
  }

  /// Safe PUT request - returns null on any failure
  @protected
  Future<Map<String, dynamic>?> safePut(
    String path, 
    Map<String, dynamic> body,
  ) async {
    try {
      final response = await _client
          .put(
            Uri.parse('$baseUrl$path'),
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode(body),
          )
          .timeout(_timeout);
      
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return jsonDecode(response.body) as Map<String, dynamic>;
      }
      
      debugPrint('[DAO] PUT $path failed: ${response.statusCode}');
      return null;
    } catch (e) {
      debugPrint('[DAO] Error on PUT $path: $e');
      return null;
    }
  }

  /// Safe DELETE request - returns true on success, false on failure
  @protected
  Future<bool> safeDelete(String path, Map<String, dynamic>? body) async {
    try {
      final request = http.Request('DELETE', Uri.parse('$baseUrl$path'));
      request.headers['Content-Type'] = 'application/json';
      if (body != null) {
        request.body = jsonEncode(body);
      }
      
      final streamedResponse = await _client.send(request).timeout(_timeout);
      return streamedResponse.statusCode >= 200 && streamedResponse.statusCode < 300;
    } catch (e) {
      debugPrint('[DAO] Error on DELETE $path: $e');
      return false;
    }
  }
}
```

#### FCM Token DAO

```dart
// packages/http_repository/lib/src/dao/fcm_token_dao.dart

import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../model/fcm_token.dart';
import '../model/fcm_token_status.dart';
import 'base_dao.dart';

/// DAO for FCM token API calls
/// 
/// AI DEVELOPER NOTE:
/// - All methods return null/false on failure
/// - Never throws exceptions to caller
/// - Failures are silent - user continues using app normally
class FcmTokenDao extends BaseDao {
  FcmTokenDao({required super.baseUrl, super.client});

  /// Register FCM token with server
  /// Returns FcmToken on success, null on failure
  Future<FcmToken?> registerToken({
    required String fcmToken,
    required String deviceType,
    Map<String, dynamic>? deviceInfo,
    String? appVersion,
  }) async {
    final response = await safePost('/api/user/fcm-token', {
      'fcm_token': fcmToken,
      'device_type': deviceType,
      if (deviceInfo != null) 'device_info': deviceInfo,
      if (appVersion != null) 'app_version': appVersion,
    });
    
    if (response == null || response['success'] != true) {
      return null;
    }
    
    return FcmToken.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Refresh FCM token (old -> new)
  /// Returns FcmToken on success, null on failure
  Future<FcmToken?> refreshToken({
    required String oldToken,
    required String newToken,
    required String deviceType,
    Map<String, dynamic>? deviceInfo,
    String? appVersion,
  }) async {
    final response = await safePut('/api/user/fcm-token/refresh', {
      'old_fcm_token': oldToken,
      'new_fcm_token': newToken,
      'device_type': deviceType,
      if (deviceInfo != null) 'device_info': deviceInfo,
      if (appVersion != null) 'app_version': appVersion,
    });
    
    if (response == null || response['success'] != true) {
      return null;
    }
    
    return FcmToken.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Unregister FCM token
  /// Returns true on success, false on failure
  Future<bool> unregisterToken(String fcmToken) async {
    return safeDelete('/api/user/fcm-token', {'fcm_token': fcmToken});
  }

  /// Check token status
  /// Returns FcmTokenStatus on success, null on failure
  Future<FcmTokenStatus?> checkStatus(String fcmToken) async {
    final response = await safeGet(
      '/api/user/fcm-token/status?token=${Uri.encodeComponent(fcmToken)}',
    );
    
    if (response == null || response['success'] != true) {
      return null;
    }
    
    return FcmTokenStatus.fromJson(response['data'] as Map<String, dynamic>);
  }

  /// Helper: Get device type string
  static String getDeviceType() {
    if (Platform.isAndroid) return 'android';
    if (Platform.isIOS) return 'ios';
    return 'web';
  }

  /// Helper: Get device info for analytics
  static Future<Map<String, dynamic>> getDeviceInfo() async {
    try {
      final deviceInfo = DeviceInfoPlugin();
      
      if (Platform.isAndroid) {
        final android = await deviceInfo.androidInfo;
        return {
          'model': android.model,
          'manufacturer': android.manufacturer,
          'os_version': android.version.release,
          'sdk_int': android.version.sdkInt,
        };
      } else if (Platform.isIOS) {
        final ios = await deviceInfo.iosInfo;
        return {
          'model': ios.model,
          'name': ios.name,
          'os_version': ios.systemVersion,
        };
      }
    } catch (e) {
      // Fail silently - device info is optional
    }
    return {};
  }

  /// Helper: Get app version
  static Future<String?> getAppVersion() async {
    try {
      final packageInfo = await PackageInfo.fromPlatform();
      return packageInfo.version;
    } catch (e) {
      return null;
    }
  }
}
```

---

### Model Layer

#### API Response

```dart
// packages/http_repository/lib/src/model/api_response.dart

/// Generic API response wrapper
class ApiResponse<T> {
  final bool success;
  final T? data;
  final String? error;
  final String? message;

  const ApiResponse({
    required this.success,
    this.data,
    this.error,
    this.message,
  });

  factory ApiResponse.fromJson(
    Map<String, dynamic> json,
    T Function(Map<String, dynamic>)? fromJsonT,
  ) {
    return ApiResponse(
      success: json['success'] as bool? ?? false,
      data: json['data'] != null && fromJsonT != null
          ? fromJsonT(json['data'] as Map<String, dynamic>)
          : null,
      error: json['error'] as String?,
      message: json['message'] as String?,
    );
  }
}
```

#### FCM Token Model

```dart
// packages/http_repository/lib/src/model/fcm_token.dart

/// FCM Token registration response
class FcmToken {
  final String id;
  final DateTime expiresAt;

  const FcmToken({
    required this.id,
    required this.expiresAt,
  });

  factory FcmToken.fromJson(Map<String, dynamic> json) {
    return FcmToken(
      id: json['id'] as String,
      expiresAt: DateTime.parse(json['expires_at'] as String),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'expires_at': expiresAt.toIso8601String(),
  };

  /// Days until expiry
  int get daysUntilExpiry => expiresAt.difference(DateTime.now()).inDays;

  /// Whether token needs refresh (< 7 days remaining)
  bool get needsRefresh => daysUntilExpiry < 7;
}
```

#### FCM Token Status Model

```dart
// packages/http_repository/lib/src/model/fcm_token_status.dart

/// FCM Token status response
class FcmTokenStatus {
  final bool registered;
  final bool active;
  final DateTime? expiresAt;
  final int? daysUntilExpiry;

  const FcmTokenStatus({
    required this.registered,
    required this.active,
    this.expiresAt,
    this.daysUntilExpiry,
  });

  factory FcmTokenStatus.fromJson(Map<String, dynamic> json) {
    return FcmTokenStatus(
      registered: json['registered'] as bool? ?? false,
      active: json['active'] as bool? ?? false,
      expiresAt: json['expires_at'] != null
          ? DateTime.tryParse(json['expires_at'] as String)
          : null,
      daysUntilExpiry: json['days_until_expiry'] as int?,
    );
  }

  /// Whether token needs refresh
  bool get needsRefresh {
    if (!registered || !active) return true;
    if (daysUntilExpiry != null && daysUntilExpiry! < 7) return true;
    return false;
  }
}
```

---

### Repository Layer (Stream Controllers)

Repositories provide reactive streams that BLoCs subscribe to.

#### Base Repository

```dart
// packages/http_repository/lib/src/repository/base_repository.dart

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:rxdart/rxdart.dart';

/// Base repository with stream management
/// 
/// AI DEVELOPER NOTE:
/// - Repositories expose streams, not futures
/// - BLoCs subscribe to these streams
/// - All errors are handled internally, streams emit null/empty on failure
abstract class BaseRepository {
  @protected
  final List<StreamSubscription> subscriptions = [];

  /// Dispose all subscriptions
  @mustCallSuper
  void dispose() {
    for (final sub in subscriptions) {
      sub.cancel();
    }
    subscriptions.clear();
  }
}
```

#### FCM Token Repository

```dart
// packages/http_repository/lib/src/repository/fcm_token_repository.dart

import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:rxdart/rxdart.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../dao/fcm_token_dao.dart';
import '../model/fcm_token.dart';
import '../model/fcm_token_status.dart';
import 'base_repository.dart';

/// Repository for FCM token management
/// 
/// AI DEVELOPER NOTE:
/// - Provides reactive streams for BLoC consumption
/// - Handles all errors internally (never throws)
/// - Caches token locally to prevent redundant API calls
/// - All operations are fail-safe (app works even if API fails)
class FcmTokenRepository extends BaseRepository {
  static const String _cachedTokenKey = 'fcm_cached_token';
  static const String _tokenIdKey = 'fcm_token_id';
  static const String _tokenExpiryKey = 'fcm_token_expiry';
  static const String _lastCheckKey = 'fcm_last_status_check';

  final FcmTokenDao _dao;
  final SharedPreferences _prefs;

  // Stream controllers
  final _registrationController = BehaviorSubject<FcmToken?>();
  final _statusController = BehaviorSubject<FcmTokenStatus?>();
  final _isRegisteredController = BehaviorSubject<bool>.seeded(false);

  FcmTokenRepository({
    required FcmTokenDao dao,
    required SharedPreferences prefs,
  })  : _dao = dao,
        _prefs = prefs {
    _init();
  }

  /// Factory constructor for convenience
  static Future<FcmTokenRepository> create({
    required String baseUrl,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    final dao = FcmTokenDao(baseUrl: baseUrl);
    return FcmTokenRepository(dao: dao, prefs: prefs);
  }

  // ============================================
  // PUBLIC STREAMS (BLoC subscribes to these)
  // ============================================

  /// Stream of registration state
  Stream<FcmToken?> get registrationStream => _registrationController.stream;

  /// Stream of token status
  Stream<FcmTokenStatus?> get statusStream => _statusController.stream;

  /// Stream indicating if token is registered
  Stream<bool> get isRegisteredStream => _isRegisteredController.stream;

  /// Current registration state
  FcmToken? get currentRegistration => _registrationController.valueOrNull;

  /// Whether currently registered
  bool get isRegistered => _isRegisteredController.value;

  // ============================================
  // PUBLIC METHODS (Called by BLoC)
  // ============================================

  /// Initialize and register token if needed
  /// 
  /// AI DEVELOPER NOTE:
  /// - This is safe to call on every app start
  /// - It checks cache first to avoid redundant API calls
  /// - Failures are silent (logged but not shown to user)
  Future<void> initialize() async {
    // Check if we need to register
    final needsRegistration = await _shouldRegister();
    
    if (needsRegistration) {
      await registerToken();
    } else {
      // Load cached registration
      _loadCachedRegistration();
      _isRegisteredController.add(true);
    }

    // Listen for token refresh from Firebase
    _setupTokenRefreshListener();
  }

  /// Register FCM token with server
  /// 
  /// AI DEVELOPER NOTE:
  /// - Silent on failure - user is not notified
  /// - Caches result locally on success
  Future<void> registerToken() async {
    try {
      final fcmToken = await FirebaseMessaging.instance.getToken();
      if (fcmToken == null) {
        debugPrint('[FCM] No FCM token available');
        return;
      }

      final deviceInfo = await FcmTokenDao.getDeviceInfo();
      final appVersion = await FcmTokenDao.getAppVersion();

      final result = await _dao.registerToken(
        fcmToken: fcmToken,
        deviceType: FcmTokenDao.getDeviceType(),
        deviceInfo: deviceInfo,
        appVersion: appVersion,
      );

      if (result != null) {
        await _cacheRegistration(fcmToken, result);
        _registrationController.add(result);
        _isRegisteredController.add(true);
        debugPrint('[FCM] Token registered successfully');
      } else {
        debugPrint('[FCM] Token registration failed (non-critical)');
        // App continues working - notifications may not work
      }
    } catch (e) {
      debugPrint('[FCM] Registration error (non-critical): $e');
      // Fail silently - user is not affected
    }
  }

  /// Unregister FCM token (user opted out)
  Future<void> unregisterToken() async {
    try {
      final fcmToken = await FirebaseMessaging.instance.getToken();
      if (fcmToken != null) {
        await _dao.unregisterToken(fcmToken);
      }
      
      await _clearCache();
      _registrationController.add(null);
      _isRegisteredController.add(false);
    } catch (e) {
      debugPrint('[FCM] Unregister error (non-critical): $e');
    }
  }

  /// Check token status (rate-limited to once per day)
  Future<void> checkStatus() async {
    // Rate limit: only check once per day
    final lastCheck = _prefs.getString(_lastCheckKey);
    if (lastCheck != null) {
      final lastCheckDate = DateTime.tryParse(lastCheck);
      if (lastCheckDate != null && 
          DateTime.now().difference(lastCheckDate).inHours < 24) {
        debugPrint('[FCM] Status check rate-limited');
        return;
      }
    }

    try {
      final fcmToken = await FirebaseMessaging.instance.getToken();
      if (fcmToken == null) return;

      final status = await _dao.checkStatus(fcmToken);
      
      if (status != null) {
        _statusController.add(status);
        await _prefs.setString(_lastCheckKey, DateTime.now().toIso8601String());

        // Re-register if needed
        if (status.needsRefresh) {
          await registerToken();
        }
      }
    } catch (e) {
      debugPrint('[FCM] Status check error (non-critical): $e');
    }
  }

  // ============================================
  // PRIVATE METHODS
  // ============================================

  void _init() {
    _loadCachedRegistration();
  }

  void _loadCachedRegistration() {
    final tokenId = _prefs.getString(_tokenIdKey);
    final expiryStr = _prefs.getString(_tokenExpiryKey);

    if (tokenId != null && expiryStr != null) {
      final expiry = DateTime.tryParse(expiryStr);
      if (expiry != null && expiry.isAfter(DateTime.now())) {
        _registrationController.add(FcmToken(id: tokenId, expiresAt: expiry));
        _isRegisteredController.add(true);
      }
    }
  }

  Future<bool> _shouldRegister() async {
    final cachedToken = _prefs.getString(_cachedTokenKey);
    final currentToken = await FirebaseMessaging.instance.getToken();
    
    // Register if no cached token or token changed
    if (cachedToken == null || cachedToken != currentToken) {
      return true;
    }

    // Check if expired
    final expiryStr = _prefs.getString(_tokenExpiryKey);
    if (expiryStr != null) {
      final expiry = DateTime.tryParse(expiryStr);
      if (expiry != null) {
        final daysUntilExpiry = expiry.difference(DateTime.now()).inDays;
        if (daysUntilExpiry < 7) return true;
      }
    }

    return false;
  }

  Future<void> _cacheRegistration(String fcmToken, FcmToken result) async {
    await _prefs.setString(_cachedTokenKey, fcmToken);
    await _prefs.setString(_tokenIdKey, result.id);
    await _prefs.setString(_tokenExpiryKey, result.expiresAt.toIso8601String());
  }

  Future<void> _clearCache() async {
    await _prefs.remove(_cachedTokenKey);
    await _prefs.remove(_tokenIdKey);
    await _prefs.remove(_tokenExpiryKey);
  }

  void _setupTokenRefreshListener() {
    final sub = FirebaseMessaging.instance.onTokenRefresh.listen((newToken) async {
      final oldToken = _prefs.getString(_cachedTokenKey);
      
      if (oldToken != null && oldToken != newToken) {
        // Refresh via API
        final deviceInfo = await FcmTokenDao.getDeviceInfo();
        final appVersion = await FcmTokenDao.getAppVersion();
        
        final result = await _dao.refreshToken(
          oldToken: oldToken,
          newToken: newToken,
          deviceType: FcmTokenDao.getDeviceType(),
          deviceInfo: deviceInfo,
          appVersion: appVersion,
        );

        if (result != null) {
          await _cacheRegistration(newToken, result);
          _registrationController.add(result);
        }
      } else {
        // No old token, just register
        await registerToken();
      }
    });

    subscriptions.add(sub);
  }

  @override
  void dispose() {
    _registrationController.close();
    _statusController.close();
    _isRegisteredController.close();
    super.dispose();
  }
}
```

---

### BLoC Integration

#### Notification BLoC

```dart
// lib/features/notifications/bloc/notification_bloc.dart

import 'dart:async';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:http_repository/http_repository.dart';

import 'notification_event.dart';
import 'notification_state.dart';

/// BLoC for notification management
/// 
/// AI DEVELOPER NOTE:
/// - Subscribe to repository streams
/// - Never throw errors to UI - emit error states instead
/// - Use fail-safe patterns - app works even if BLoC fails
class NotificationBloc extends Bloc<NotificationEvent, NotificationState> {
  final FcmTokenRepository _repository;
  StreamSubscription? _registrationSub;

  NotificationBloc({required FcmTokenRepository repository})
      : _repository = repository,
        super(NotificationState.initial()) {
    
    on<NotificationInitialized>(_onInitialized);
    on<NotificationToggled>(_onToggled);
    on<NotificationStatusChanged>(_onStatusChanged);
    
    // Subscribe to repository stream
    _registrationSub = _repository.isRegisteredStream.listen((isRegistered) {
      add(NotificationStatusChanged(isEnabled: isRegistered));
    });
  }

  Future<void> _onInitialized(
    NotificationInitialized event,
    Emitter<NotificationState> emit,
  ) async {
    emit(state.copyWith(isLoading: true));
    
    // Initialize repository (fail-safe)
    await _repository.initialize();
    
    emit(state.copyWith(
      isLoading: false,
      isEnabled: _repository.isRegistered,
    ));
  }

  Future<void> _onToggled(
    NotificationToggled event,
    Emitter<NotificationState> emit,
  ) async {
    emit(state.copyWith(isLoading: true));
    
    if (event.enabled) {
      await _repository.registerToken();
    } else {
      await _repository.unregisterToken();
    }
    
    emit(state.copyWith(
      isLoading: false,
      isEnabled: _repository.isRegistered,
    ));
  }

  void _onStatusChanged(
    NotificationStatusChanged event,
    Emitter<NotificationState> emit,
  ) {
    emit(state.copyWith(isEnabled: event.isEnabled));
  }

  @override
  Future<void> close() {
    _registrationSub?.cancel();
    return super.close();
  }
}
```

#### Notification Events

```dart
// lib/features/notifications/bloc/notification_event.dart

abstract class NotificationEvent {}

class NotificationInitialized extends NotificationEvent {}

class NotificationToggled extends NotificationEvent {
  final bool enabled;
  NotificationToggled({required this.enabled});
}

class NotificationStatusChanged extends NotificationEvent {
  final bool isEnabled;
  NotificationStatusChanged({required this.isEnabled});
}
```

#### Notification State

```dart
// lib/features/notifications/bloc/notification_state.dart

class NotificationState {
  final bool isLoading;
  final bool isEnabled;
  
  // Note: No error state - errors are handled silently
  
  const NotificationState({
    required this.isLoading,
    required this.isEnabled,
  });
  
  factory NotificationState.initial() => const NotificationState(
    isLoading: false,
    isEnabled: false,
  );
  
  NotificationState copyWith({
    bool? isLoading,
    bool? isEnabled,
  }) {
    return NotificationState(
      isLoading: isLoading ?? this.isLoading,
      isEnabled: isEnabled ?? this.isEnabled,
    );
  }
}
```

---

### UI Integration

#### Notification Settings Screen

```dart
// lib/features/notifications/presentation/notification_settings_screen.dart

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';

import '../bloc/notification_bloc.dart';
import '../bloc/notification_event.dart';
import '../bloc/notification_state.dart';

/// Notification settings UI
/// 
/// AI DEVELOPER NOTE:
/// - No error dialogs or snackbars for API errors
/// - Toggle should work instantly (optimistic UI)
/// - Loading state is optional (for visual feedback only)
class NotificationSettingsScreen extends StatelessWidget {
  const NotificationSettingsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Notification Settings'),
      ),
      body: BlocBuilder<NotificationBloc, NotificationState>(
        builder: (context, state) {
          return ListView(
            children: [
              SwitchListTile(
                title: const Text('Push Notifications'),
                subtitle: const Text('Receive updates and reminders'),
                value: state.isEnabled,
                onChanged: state.isLoading
                    ? null
                    : (value) {
                        context.read<NotificationBloc>().add(
                          NotificationToggled(enabled: value),
                        );
                      },
              ),
              if (state.isLoading)
                const Padding(
                  padding: EdgeInsets.all(16.0),
                  child: Center(child: CircularProgressIndicator()),
                ),
            ],
          );
        },
      ),
    );
  }
}
```

---

### Main App Setup

```dart
// lib/main.dart

import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:http_repository/http_repository.dart';

import 'features/notifications/bloc/notification_bloc.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Firebase.initializeApp();
  
  // Create repository (fail-safe - app works even if this fails)
  FcmTokenRepository? fcmRepository;
  try {
    fcmRepository = await FcmTokenRepository.create(
      baseUrl: const String.fromEnvironment('API_URL', 
        defaultValue: 'https://kumpun-api.your-subdomain.workers.dev'),
    );
  } catch (e) {
    debugPrint('Failed to create FCM repository (non-critical): $e');
  }
  
  runApp(MyApp(fcmRepository: fcmRepository));
}

class MyApp extends StatelessWidget {
  final FcmTokenRepository? fcmRepository;
  
  const MyApp({super.key, this.fcmRepository});

  @override
  Widget build(BuildContext context) {
    return MultiRepositoryProvider(
      providers: [
        if (fcmRepository != null)
          RepositoryProvider.value(value: fcmRepository!),
      ],
      child: MultiBlocProvider(
        providers: [
          if (fcmRepository != null)
            BlocProvider(
              create: (_) => NotificationBloc(repository: fcmRepository!)
                ..add(NotificationInitialized()),
            ),
        ],
        child: MaterialApp(
          title: 'Kumpun',
          home: const HomeScreen(),
        ),
      ),
    );
  }
}
```

---

### Adding Package to Root Project

Update root `pubspec.yaml`:

```yaml
# pubspec.yaml
dependencies:
  flutter:
    sdk: flutter
  # ... other dependencies
  
  # Local package
  http_repository:
    path: packages/http_repository
```

---

### API Client Service

```dart
// lib/services/kumpun_api_service.dart

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Kumpun API Service for FCM Token Management
class KumpunApiService {
  static const String _baseUrlProd = 'https://kumpun-api.your-subdomain.workers.dev';
  static const String _baseUrlDev = 'http://10.0.2.2:8787'; // Android emulator
  
  static const String _tokenIdKey = 'kumpun_fcm_token_id';
  static const String _tokenExpiryKey = 'kumpun_fcm_token_expiry';
  static const String _lastTokenKey = 'kumpun_last_fcm_token';
  
  final bool isProduction;
  final http.Client _client;
  
  String get baseUrl => isProduction ? _baseUrlProd : _baseUrlDev;
  
  KumpunApiService({
    this.isProduction = true,
    http.Client? client,
  }) : _client = client ?? http.Client();

  /// Get device type string
  String get _deviceType {
    if (Platform.isAndroid) return 'android';
    if (Platform.isIOS) return 'ios';
    return 'web';
  }

  /// Get device info for analytics
  Future<Map<String, dynamic>> _getDeviceInfo() async {
    final deviceInfo = DeviceInfoPlugin();
    
    if (Platform.isAndroid) {
      final android = await deviceInfo.androidInfo;
      return {
        'model': android.model,
        'manufacturer': android.manufacturer,
        'os_version': android.version.release,
        'sdk_int': android.version.sdkInt,
        'device_id': android.id,
      };
    } else if (Platform.isIOS) {
      final ios = await deviceInfo.iosInfo;
      return {
        'model': ios.model,
        'name': ios.name,
        'os_version': ios.systemVersion,
        'device_id': ios.identifierForVendor,
      };
    }
    
    return {};
  }

  /// Get app version
  Future<String> _getAppVersion() async {
    final packageInfo = await PackageInfo.fromPlatform();
    return packageInfo.version;
  }

  /// Register or update FCM token
  /// 
  /// Call this on app startup and when Firebase generates new tokens.
  /// 
  /// Example:
  /// ```dart
  /// final api = KumpunApiService();
  /// await api.registerToken();
  /// ```
  Future<FcmTokenResponse> registerToken() async {
    final fcmToken = await FirebaseMessaging.instance.getToken();
    if (fcmToken == null) {
      throw Exception('Failed to get FCM token from Firebase');
    }

    final prefs = await SharedPreferences.getInstance();
    final lastToken = prefs.getString(_lastTokenKey);

    // If token changed, use refresh endpoint
    if (lastToken != null && lastToken != fcmToken) {
      return refreshToken(oldToken: lastToken, newToken: fcmToken);
    }

    // Register/update token
    final deviceInfo = await _getDeviceInfo();
    final appVersion = await _getAppVersion();

    final uri = Uri.parse('$baseUrl/api/user/fcm-token');
    final body = jsonEncode({
      'fcm_token': fcmToken,
      'device_type': _deviceType,
      'device_info': deviceInfo,
      'app_version': appVersion,
    });

    final response = await _client.post(
      uri,
      headers: {'Content-Type': 'application/json'},
      body: body,
    ).timeout(const Duration(seconds: 10));

    final json = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode == 201 && json['success'] == true) {
      final result = FcmTokenResponse.fromJson(json['data']);
      
      // Store locally
      await prefs.setString(_tokenIdKey, result.id);
      await prefs.setString(_tokenExpiryKey, result.expiresAt.toIso8601String());
      await prefs.setString(_lastTokenKey, fcmToken);
      
      return result;
    }

    throw Exception(json['error'] ?? 'Failed to register FCM token');
  }

  /// Refresh FCM token when Firebase generates a new one
  Future<FcmTokenResponse> refreshToken({
    required String oldToken,
    required String newToken,
  }) async {
    final deviceInfo = await _getDeviceInfo();
    final appVersion = await _getAppVersion();

    final uri = Uri.parse('$baseUrl/api/user/fcm-token/refresh');
    final body = jsonEncode({
      'old_fcm_token': oldToken,
      'new_fcm_token': newToken,
      'device_type': _deviceType,
      'device_info': deviceInfo,
      'app_version': appVersion,
    });

    final response = await _client.put(
      uri,
      headers: {'Content-Type': 'application/json'},
      body: body,
    ).timeout(const Duration(seconds: 10));

    final json = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode == 200 && json['success'] == true) {
      final result = FcmTokenResponse.fromJson(json['data']);
      
      // Update local storage
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_tokenIdKey, result.id);
      await prefs.setString(_tokenExpiryKey, result.expiresAt.toIso8601String());
      await prefs.setString(_lastTokenKey, newToken);
      
      return result;
    }

    throw Exception(json['error'] ?? 'Failed to refresh FCM token');
  }

  /// Unregister FCM token when user opts out
  Future<void> unregisterToken() async {
    final fcmToken = await FirebaseMessaging.instance.getToken();
    if (fcmToken == null) return;

    final uri = Uri.parse('$baseUrl/api/user/fcm-token');
    final response = await _client.delete(
      uri,
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'fcm_token': fcmToken}),
    ).timeout(const Duration(seconds: 10));

    // Clear local storage regardless of response
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_tokenIdKey);
    await prefs.remove(_tokenExpiryKey);
    await prefs.remove(_lastTokenKey);

    final json = jsonDecode(response.body) as Map<String, dynamic>;
    if (response.statusCode != 200 && response.statusCode != 404) {
      throw Exception(json['error'] ?? 'Failed to unregister FCM token');
    }
  }

  /// Check token status
  Future<FcmTokenStatus> checkStatus() async {
    final fcmToken = await FirebaseMessaging.instance.getToken();
    if (fcmToken == null) {
      return FcmTokenStatus(registered: false, active: false);
    }

    final uri = Uri.parse('$baseUrl/api/user/fcm-token/status')
        .replace(queryParameters: {'token': fcmToken});

    final response = await _client.get(uri).timeout(const Duration(seconds: 10));
    final json = jsonDecode(response.body) as Map<String, dynamic>;

    if (response.statusCode == 200 && json['success'] == true) {
      return FcmTokenStatus.fromJson(json['data']);
    }

    throw Exception(json['error'] ?? 'Failed to check token status');
  }

  /// Check if token needs refresh (within 7 days of expiry)
  Future<bool> needsRefresh() async {
    try {
      final status = await checkStatus();
      return status.needsRefresh;
    } catch (_) {
      return true; // Assume needs refresh on error
    }
  }

  /// Initialize and set up token refresh listener
  /// 
  /// Call this in your app's main() or on first launch.
  /// 
  /// Example:
  /// ```dart
  /// void main() async {
  ///   WidgetsFlutterBinding.ensureInitialized();
  ///   await Firebase.initializeApp();
  ///   
  ///   final api = KumpunApiService();
  ///   await api.initialize();
  ///   
  ///   runApp(MyApp());
  /// }
  /// ```
  Future<void> initialize() async {
    // Request permission
    final messaging = FirebaseMessaging.instance;
    final settings = await messaging.requestPermission();
    
    if (settings.authorizationStatus == AuthorizationStatus.authorized ||
        settings.authorizationStatus == AuthorizationStatus.provisional) {
      // Register token
      await registerToken();
      
      // Listen for token refresh
      messaging.onTokenRefresh.listen((newToken) async {
        final prefs = await SharedPreferences.getInstance();
        final oldToken = prefs.getString(_lastTokenKey);
        
        if (oldToken != null && oldToken != newToken) {
          await refreshToken(oldToken: oldToken, newToken: newToken);
        } else {
          // First registration or same token
          await registerToken();
        }
      });
    }
  }
}

/// Response from token registration/refresh
class FcmTokenResponse {
  final String id;
  final DateTime expiresAt;

  FcmTokenResponse({required this.id, required this.expiresAt});

  factory FcmTokenResponse.fromJson(Map<String, dynamic> json) {
    return FcmTokenResponse(
      id: json['id'] as String,
      expiresAt: DateTime.parse(json['expires_at'] as String),
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'expires_at': expiresAt.toIso8601String(),
  };
}

/// Token status response
class FcmTokenStatus {
  final bool registered;
  final bool active;
  final DateTime? expiresAt;
  final int? daysUntilExpiry;

  FcmTokenStatus({
    required this.registered,
    required this.active,
    this.expiresAt,
    this.daysUntilExpiry,
  });

  factory FcmTokenStatus.fromJson(Map<String, dynamic> json) {
    return FcmTokenStatus(
      registered: json['registered'] as bool,
      active: json['active'] as bool,
      expiresAt: json['expires_at'] != null
          ? DateTime.parse(json['expires_at'] as String)
          : null,
      daysUntilExpiry: json['days_until_expiry'] as int?,
    );
  }

  /// Whether token needs refresh (within 7 days of expiry or not active)
  bool get needsRefresh {
    if (!registered) return true;
    if (!active) return true;
    if (daysUntilExpiry != null && daysUntilExpiry! < 7) return true;
    return false;
  }
}
```

---

## Integration Guide

### 1. Set Up Notification Icons

The **app logo/icon** that appears in push notifications is configured in your Flutter app, not sent from the server.

#### Android Notification Icon

Create notification icons for all densities:

```
android/app/src/main/res/
├── drawable/
│   └── ic_notification.png        (24x24dp, white silhouette)
├── drawable-hdpi/
│   └── ic_notification.png        (36x36px)
├── drawable-mdpi/
│   └── ic_notification.png        (24x24px)
├── drawable-xhdpi/
│   └── ic_notification.png        (48x48px)
├── drawable-xxhdpi/
│   └── ic_notification.png        (72x72px)
└── drawable-xxxhdpi/
    └── ic_notification.png        (96x96px)
```

**Icon Requirements:**
- Must be a **white silhouette** on transparent background
- System applies color tint automatically
- PNG format, no alpha channel issues

Add notification color in `android/app/src/main/res/values/colors.xml`:
```xml
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="notification_color">#4CAF50</color>
</resources>
```

Configure in `android/app/src/main/AndroidManifest.xml`:
```xml
<application ...>
    <!-- Default notification icon -->
    <meta-data
        android:name="com.google.firebase.messaging.default_notification_icon"
        android:resource="@drawable/ic_notification" />
    
    <!-- Default notification color -->
    <meta-data
        android:name="com.google.firebase.messaging.default_notification_color"
        android:resource="@color/notification_color" />
    
    <!-- Notification channel (Android 8+) -->
    <meta-data
        android:name="com.google.firebase.messaging.default_notification_channel_id"
        android:value="kumpun_notifications" />
</application>
```

Create the notification channel in your Flutter code:
```dart
import 'package:firebase_messaging/firebase_messaging.dart';

Future<void> setupNotificationChannel() async {
  if (Platform.isAndroid) {
    const AndroidNotificationChannel channel = AndroidNotificationChannel(
      'kumpun_notifications',
      'Kumpun Notifications',
      description: 'Notifications from Kumpun app',
      importance: Importance.high,
    );
    
    final FlutterLocalNotificationsPlugin flutterLocalNotificationsPlugin =
        FlutterLocalNotificationsPlugin();
    
    await flutterLocalNotificationsPlugin
        .resolvePlatformSpecificImplementation<
            AndroidFlutterLocalNotificationsPlugin>()
        ?.createNotificationChannel(channel);
  }
}
```

#### iOS Configuration

iOS automatically uses your app icon for notifications - **no separate icon needed**. However, you must configure the following:

**1. Enable Push Notification Capability (Required)**

In Xcode:
1. Open `ios/Runner.xcworkspace` in Xcode
2. Select the **Runner** target
3. Go to **Signing & Capabilities** tab
4. Click **+ Capability**
5. Add **Push Notifications**
6. Add **Background Modes** → Check **Remote notifications**

Or add to `ios/Runner/Runner.entitlements`:
```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>aps-environment</key>
    <string>development</string>
</dict>
</plist>
```

**2. Update Info.plist**

Add to `ios/Runner/Info.plist`:
```xml
<key>UIBackgroundModes</key>
<array>
    <string>fetch</string>
    <string>remote-notification</string>
</array>
```

**3. APNs Key (Required for Firebase)**

In Apple Developer Console:
1. Go to **Certificates, Identifiers & Profiles**
2. Go to **Keys** → Create a new key
3. Enable **Apple Push Notifications service (APNs)**
4. Download the `.p8` key file
5. Upload to **Firebase Console** → Project Settings → Cloud Messaging → APNs Authentication Key

**4. App Icons**

Ensure your app icons are set up (iOS uses these for notifications):

```
ios/Runner/Assets.xcassets/AppIcon.appiconset/
├── Icon-App-20x20@1x.png
├── Icon-App-20x20@2x.png
├── Icon-App-20x20@3x.png
├── Icon-App-29x29@1x.png
├── Icon-App-29x29@2x.png
├── Icon-App-29x29@3x.png
├── Icon-App-40x40@1x.png
├── Icon-App-40x40@2x.png
├── Icon-App-40x40@3x.png
├── Icon-App-60x60@2x.png
├── Icon-App-60x60@3x.png
├── Icon-App-76x76@1x.png
├── Icon-App-76x76@2x.png
├── Icon-App-83.5x83.5@2x.png
└── Icon-App-1024x1024@1x.png
```

**5. Request Permission in Flutter**

```dart
import 'package:firebase_messaging/firebase_messaging.dart';

Future<void> requestIOSPermission() async {
  final messaging = FirebaseMessaging.instance;
  
  // Request permission (iOS only - Android grants automatically)
  NotificationSettings settings = await messaging.requestPermission(
    alert: true,
    badge: true,
    sound: true,
    provisional: false,
  );
  
  if (settings.authorizationStatus == AuthorizationStatus.authorized) {
    print('User granted permission');
  } else if (settings.authorizationStatus == AuthorizationStatus.provisional) {
    print('User granted provisional permission');
  } else {
    print('User declined permission');
  }
}
```

#### About `image_url` in Notifications

The `image_url` field sent from the API is for **large promotional images**, not the app icon:

```
┌─────────────────────────────────────────┐
│ 🔔 Kumpun           [app_icon]          │  ← Your app icon (from above)
│ New Feature Available!                  │
│ Check out the latest updates...         │
│ ┌─────────────────────────────────────┐ │
│ │                                     │ │
│ │   [Large promotional image here]   │ │  ← image_url (optional, from API)
│ │                                     │ │
│ └─────────────────────────────────────┘ │
└─────────────────────────────────────────┘
```

| Content | Source | Required |
|---------|--------|----------|
| Small icon (Android) | `@drawable/ic_notification` | ✅ Yes |
| App icon (iOS) | `AppIcon.appiconset` | ✅ Yes |
| Large image | `image_url` from API | ❌ Optional |

---

### 2. Add Dependencies

```yaml
# pubspec.yaml
dependencies:
  firebase_core: ^3.0.0
  firebase_messaging: ^15.0.0
  http: ^1.2.0
  shared_preferences: ^2.2.0
  device_info_plus: ^10.0.0
  package_info_plus: ^8.0.0
```

### 3. Initialize in Main

```dart
// lib/main.dart
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'services/kumpun_api_service.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  
  // Initialize Firebase
  await Firebase.initializeApp();
  
  // Initialize Kumpun API (registers FCM token)
  final kumpunApi = KumpunApiService(
    isProduction: const bool.fromEnvironment('dart.vm.product'),
  );
  await kumpunApi.initialize();
  
  runApp(MyApp(kumpunApi: kumpunApi));
}
```

### 4. Handle Notification Permission

```dart
// lib/screens/settings_screen.dart
class NotificationSettingsWidget extends StatefulWidget {
  final KumpunApiService api;

  const NotificationSettingsWidget({required this.api});

  @override
  State<NotificationSettingsWidget> createState() => _NotificationSettingsWidgetState();
}

class _NotificationSettingsWidgetState extends State<NotificationSettingsWidget> {
  bool _notificationsEnabled = true;
  bool _loading = false;

  @override
  void initState() {
    super.initState();
    _checkStatus();
  }

  Future<void> _checkStatus() async {
    try {
      final status = await widget.api.checkStatus();
      setState(() => _notificationsEnabled = status.active);
    } catch (_) {
      // Handle error
    }
  }

  Future<void> _toggleNotifications(bool value) async {
    setState(() => _loading = true);
    
    try {
      if (value) {
        await widget.api.registerToken();
      } else {
        await widget.api.unregisterToken();
      }
      setState(() => _notificationsEnabled = value);
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to update notification settings')),
      );
    } finally {
      setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return SwitchListTile(
      title: const Text('Push Notifications'),
      subtitle: Text(_notificationsEnabled ? 'Enabled' : 'Disabled'),
      value: _notificationsEnabled,
      onChanged: _loading ? null : _toggleNotifications,
    );
  }
}
```

### 4. Handle Token Refresh on App Resume

```dart
// lib/app.dart
class MyApp extends StatefulWidget {
  final KumpunApiService kumpunApi;

  const MyApp({required this.kumpunApi});

  @override
  State<MyApp> createState() => _MyAppState();
}

class _MyAppState extends State<MyApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Check if token needs refresh when app resumes
      widget.kumpunApi.needsRefresh().then((needsRefresh) {
        if (needsRefresh) {
          widget.kumpunApi.registerToken();
        }
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      // ...
    );
  }
}
```

### 5. Handle Background Messages (Optional)

```dart
// lib/main.dart

// This must be a top-level function
@pragma('vm:entry-point')
Future<void> _firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  await Firebase.initializeApp();
  
  // Handle background notification
  print('Background message: ${message.notification?.title}');
  
  // You can update local storage, show local notification, etc.
}

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Firebase.initializeApp();
  
  // Set up background handler
  FirebaseMessaging.onBackgroundMessage(_firebaseMessagingBackgroundHandler);
  
  // ... rest of initialization
}
```

---

## Sequence Diagrams

### Token Registration Flow

```
┌─────────┐          ┌─────────────┐          ┌──────────┐
│  App    │          │  Firebase   │          │ Kumpun   │
│         │          │  Messaging  │          │   API    │
└────┬────┘          └──────┬──────┘          └────┬─────┘
     │                      │                      │
     │  getToken()          │                      │
     │─────────────────────>│                      │
     │                      │                      │
     │  fcmToken            │                      │
     │<─────────────────────│                      │
     │                      │                      │
     │  POST /api/user/fcm-token                   │
     │─────────────────────────────────────────────>
     │                      │                      │
     │  { id, expires_at }                         │
     │<─────────────────────────────────────────────
     │                      │                      │
     │  Store locally       │                      │
     │                      │                      │
```

### Token Refresh Flow

```
┌─────────┐          ┌─────────────┐          ┌──────────┐
│  App    │          │  Firebase   │          │ Kumpun   │
│         │          │  Messaging  │          │   API    │
└────┬────┘          └──────┬──────┘          └────┬─────┘
     │                      │                      │
     │  onTokenRefresh      │                      │
     │<─────────────────────│                      │
     │  (newToken)          │                      │
     │                      │                      │
     │  Load oldToken from storage                 │
     │                      │                      │
     │  PUT /api/user/fcm-token/refresh            │
     │─────────────────────────────────────────────>
     │  { old_fcm_token, new_fcm_token }           │
     │                      │                      │
     │  { id, expires_at }                         │
     │<─────────────────────────────────────────────
     │                      │                      │
     │  Update local storage                       │
     │                      │                      │
```

---

## Best Practices (Free Tier Optimization)

To keep the Kumpun API within Cloudflare's free tier limits, follow these guidelines:

### 1. Minimize Token Status Checks

**❌ Bad: Check status on every app launch**
```dart
// Don't do this - wastes API calls
@override
void initState() {
  super.initState();
  api.checkStatus(); // Called every time widget rebuilds
}
```

**✅ Good: Check status once per day maximum**
```dart
Future<void> _smartStatusCheck() async {
  final prefs = await SharedPreferences.getInstance();
  final lastCheck = prefs.getString('last_status_check');
  
  // Only check if never checked OR more than 1 day ago
  if (lastCheck == null || 
      DateTime.parse(lastCheck).isBefore(DateTime.now().subtract(Duration(days: 1)))) {
    try {
      final status = await api.checkStatus();
      await prefs.setString('last_status_check', DateTime.now().toIso8601String());
      // Handle status...
    } catch (_) {}
  }
}
```

### 2. Only Register When Necessary

**Token registration should happen:**
- ✅ First app launch after install
- ✅ When Firebase reports token change (`onTokenRefresh`)
- ✅ When user re-enables notifications after disabling

**Token registration should NOT happen:**
- ❌ Every app launch (Firebase caches tokens)
- ❌ On every screen navigation
- ❌ On network reconnection (unless token changed)

**Optimized Registration Logic:**
```dart
class OptimizedKumpunApi {
  Future<void> registerIfNeeded() async {
    final prefs = await SharedPreferences.getInstance();
    final currentToken = await FirebaseMessaging.instance.getToken();
    final cachedToken = prefs.getString('cached_fcm_token');
    
    // Only register if token is new or different
    if (currentToken != null && currentToken != cachedToken) {
      await registerToken();
      await prefs.setString('cached_fcm_token', currentToken);
    }
  }
}
```

### 3. Use Local Storage

Cache API responses to avoid redundant calls:

```dart
// Store expiry date locally instead of checking API
Future<bool> isTokenValid() async {
  final prefs = await SharedPreferences.getInstance();
  final expiryStr = prefs.getString('token_expiry');
  
  if (expiryStr == null) return false;
  
  final expiry = DateTime.parse(expiryStr);
  final daysUntilExpiry = expiry.difference(DateTime.now()).inDays;
  
  // Re-register if expiring within 7 days
  if (daysUntilExpiry < 7) {
    await registerToken(); // This also updates local cache
    return true;
  }
  
  return daysUntilExpiry > 0;
}
```

### 4. Handle Token Refresh Efficiently

Firebase calls `onTokenRefresh` when token changes. Use it properly:

```dart
void _setupTokenRefreshListener() {
  FirebaseMessaging.instance.onTokenRefresh.listen((newToken) async {
    final prefs = await SharedPreferences.getInstance();
    final oldToken = prefs.getString('cached_fcm_token');
    
    if (oldToken != null && oldToken != newToken) {
      // Use refresh endpoint to handle old→new transition
      await api.refreshToken(oldToken: oldToken, newToken: newToken);
    } else {
      // No old token, just register
      await api.registerToken();
    }
    
    await prefs.setString('cached_fcm_token', newToken);
  });
}
```

### 5. Batch Operations

If making multiple API calls, consider:

```dart
// Good: Single initialization call
await api.registerIfNeeded();

// Avoid: Multiple status checks in quick succession
// Don't poll the status endpoint
```

### Summary Table

| Action | Frequency | API Calls/Day |
|--------|-----------|---------------|
| Token registration | Once per install + on token change | ~1-2 |
| Status check | Once per day (cached) | ~1 |
| Token refresh | When Firebase rotates token | ~0-1 |
| **Total per user** | | **~2-4** |

With 10,000 users, this means ~20,000-40,000 API calls/day, well under the 100,000 limit.

---

## Troubleshooting

| Issue | Cause | Solution |
|-------|-------|----------|
| `Failed to get FCM token` | Firebase not initialized | Call `Firebase.initializeApp()` first |
| `SocketException` | No internet | Check connectivity, retry |
| `401 Unauthorized` | N/A (no auth required) | Check if using correct endpoint |
| `400 Bad Request` | Invalid body | Verify all required fields |
| Token expired | >127 days since registration | Call `registerToken()` again |

---

## Keycloak User Authentication

When the Kumpun API has Keycloak SSO enabled, Flutter apps can authenticate users for features requiring identity. This is **optional** and separate from FCM token registration.

### When to Use Keycloak

- User-specific notifications (future feature)
- Syncing preferences across devices
- Accessing user-linked data
- Multi-app SSO across Volkstech products

### Dependencies

```yaml
# pubspec.yaml
dependencies:
  flutter_appauth: ^6.0.0
  flutter_secure_storage: ^9.0.0
```

### Android Configuration

```xml
<!-- android/app/src/main/AndroidManifest.xml -->
<manifest ...>
    <application ...>
        <activity ...>
            <!-- Add intent filter for deep link -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW"/>
                <category android:name="android.intent.category.DEFAULT"/>
                <category android:name="android.intent.category.BROWSABLE"/>
                <data android:scheme="com.volkstech.kumpun"/>
            </intent-filter>
        </activity>
    </application>
</manifest>
```

### iOS Configuration

```xml
<!-- ios/Runner/Info.plist -->
<key>CFBundleURLTypes</key>
<array>
    <dict>
        <key>CFBundleTypeRole</key>
        <string>Editor</string>
        <key>CFBundleURLSchemes</key>
        <array>
            <string>com.volkstech.kumpun</string>
        </array>
    </dict>
</array>
```

### Keycloak Service Implementation

```dart
// lib/services/keycloak_service.dart

import 'package:flutter_appauth/flutter_appauth.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class KeycloakService {
  // Get these values from /api/dashboard/auth/info or configure directly
  static const String _keycloakUrl = 'https://auth.volkstech.com';
  static const String _realm = 'volkstech';
  static const String _clientId = 'kumpun-app';
  static const String _redirectUri = 'com.volkstech.kumpun://callback';

  final FlutterAppAuth _appAuth = const FlutterAppAuth();
  final FlutterSecureStorage _storage = const FlutterSecureStorage();

  String get _discoveryUrl => 
    '$_keycloakUrl/realms/$_realm/.well-known/openid-configuration';

  /// Login with Keycloak
  Future<AuthorizationTokenResponse?> login() async {
    try {
      final result = await _appAuth.authorizeAndExchangeCode(
        AuthorizationTokenRequest(
          _clientId,
          _redirectUri,
          discoveryUrl: _discoveryUrl,
          scopes: ['openid', 'profile', 'email', 'offline_access'],
          promptValues: ['login'],
        ),
      );

      if (result != null) {
        await _saveTokens(result);
      }

      return result;
    } catch (e) {
      print('Login error: $e');
      return null;
    }
  }

  /// Refresh access token
  Future<TokenResponse?> refreshToken() async {
    final refreshToken = await _storage.read(key: 'refresh_token');
    if (refreshToken == null) return null;

    try {
      final result = await _appAuth.token(
        TokenRequest(
          _clientId,
          _redirectUri,
          discoveryUrl: _discoveryUrl,
          refreshToken: refreshToken,
        ),
      );

      if (result != null) {
        await _saveTokens(result);
      }

      return result;
    } catch (e) {
      print('Token refresh error: $e');
      await logout(); // Clear invalid tokens
      return null;
    }
  }

  /// Get current access token (refreshes if needed)
  Future<String?> getAccessToken() async {
    final accessToken = await _storage.read(key: 'access_token');
    final expiresAt = await _storage.read(key: 'token_expires_at');

    if (accessToken == null || expiresAt == null) {
      return null;
    }

    final expiryDate = DateTime.parse(expiresAt);
    
    // Refresh if expires in next 60 seconds
    if (expiryDate.isBefore(DateTime.now().add(const Duration(seconds: 60)))) {
      final refreshed = await refreshToken();
      return refreshed?.accessToken;
    }

    return accessToken;
  }

  /// Logout and clear tokens
  Future<void> logout() async {
    await _storage.deleteAll();
  }

  /// Save tokens to secure storage
  Future<void> _saveTokens(TokenResponse result) async {
    await _storage.write(key: 'access_token', value: result.accessToken);
    await _storage.write(key: 'refresh_token', value: result.refreshToken);
    if (result.accessTokenExpirationDateTime != null) {
      await _storage.write(
        key: 'token_expires_at',
        value: result.accessTokenExpirationDateTime!.toIso8601String(),
      );
    }
  }

  /// Check if user is logged in
  Future<bool> isLoggedIn() async {
    final token = await getAccessToken();
    return token != null;
  }
}
```

### Using Keycloak with API Requests

```dart
// lib/services/authenticated_api_service.dart

import 'dart:convert';
import 'package:http/http.dart' as http;
import 'keycloak_service.dart';

class AuthenticatedApiService {
  final KeycloakService _keycloak = KeycloakService();
  final String baseUrl;

  AuthenticatedApiService({required this.baseUrl});

  Future<Map<String, dynamic>> authenticatedRequest(
    String method,
    String path, {
    Map<String, dynamic>? body,
  }) async {
    final token = await _keycloak.getAccessToken();
    
    if (token == null) {
      throw Exception('Not authenticated. Please login first.');
    }

    final uri = Uri.parse('$baseUrl$path');
    final headers = {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer $token',
    };

    http.Response response;
    
    switch (method.toUpperCase()) {
      case 'GET':
        response = await http.get(uri, headers: headers);
        break;
      case 'POST':
        response = await http.post(uri, headers: headers, body: jsonEncode(body));
        break;
      case 'PUT':
        response = await http.put(uri, headers: headers, body: jsonEncode(body));
        break;
      case 'DELETE':
        response = await http.delete(uri, headers: headers);
        break;
      default:
        throw Exception('Unsupported HTTP method: $method');
    }

    if (response.statusCode == 401) {
      // Token expired, try to refresh
      final refreshed = await _keycloak.refreshToken();
      if (refreshed == null) {
        throw Exception('Session expired. Please login again.');
      }
      // Retry request
      return authenticatedRequest(method, path, body: body);
    }

    return jsonDecode(response.body) as Map<String, dynamic>;
  }

  // Example: Get current user info (future endpoint)
  Future<Map<String, dynamic>> getCurrentUser() async {
    return authenticatedRequest('GET', '/api/user/me');
  }
}
```

### Login Flow in UI

```dart
// lib/screens/login_screen.dart

import 'package:flutter/material.dart';
import '../services/keycloak_service.dart';

class LoginScreen extends StatefulWidget {
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final KeycloakService _keycloak = KeycloakService();
  bool _loading = false;

  Future<void> _login() async {
    setState(() => _loading = true);
    
    try {
      final result = await _keycloak.login();
      
      if (result != null) {
        // Login successful, navigate to home
        Navigator.of(context).pushReplacementNamed('/home');
      } else {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Login cancelled or failed')),
        );
      }
    } catch (e) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Login error: $e')),
      );
    } finally {
      setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Image.asset('assets/logo.png', height: 100),
            const SizedBox(height: 32),
            const Text(
              'Welcome to Kumpun',
              style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 16),
            const Text('Sign in with your Volkstech account'),
            const SizedBox(height: 32),
            ElevatedButton(
              onPressed: _loading ? null : _login,
              child: _loading
                  ? const CircularProgressIndicator()
                  : const Text('Sign In with Volkstech'),
            ),
          ],
        ),
      ),
    );
  }
}
```

---

## Changelog

| Version | Date | Changes |
|---------|------|---------|
| 1.1.0 | 2025-12-25 | Added Keycloak user authentication section |
| 1.0.0 | 2025-12-25 | Initial API release |
