export interface ApprovalRequest {
    userId: string;
    action: string;
    status: 'pending' | 'approved' | 'denied' | 'expired';
    payload?: any;
    timestamp: number;
    expires_at: number;
}

export interface ApprovalStatusResponse {
    id: string;
    status: 'pending' | 'approved' | 'denied' | 'expired';
    action: string;
    timestamp: number;
}

export interface TrustDeviceRequest {
    fcm_token: string;
    device_info: {
        model?: string;
        os_version?: string;
        app_version?: string;
        hardware_id?: string;
        [key: string]: any;
    };
}
