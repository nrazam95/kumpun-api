export interface CreateNotificationRequest {
    title: string;
    body: string;
    image_url?: string;
    data?: any;
    target_type: 'single' | 'multiple' | 'all';
    scheduled_at?: string;
    fcm_token_ids?: string[];
}
