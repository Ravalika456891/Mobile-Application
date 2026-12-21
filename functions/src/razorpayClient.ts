import { RazorpayServerConfig } from './security';

export interface RazorpayOrderCreateParams {
  amountInPaise: number;
  currency: 'INR';
  receipt: string;
  notes: Record<string, string>;
}

export interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  receipt: string;
  status: string;
}

export interface RazorpayPaymentEntity {
  id: string;
  order_id: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  method?: string;
  captured?: boolean;
  error_code?: string | null;
  error_description?: string | null;
}

export interface RazorpayRefundResponse {
  id: string;
  payment_id: string;
  amount: number;
  currency: string;
  status: 'pending' | 'processed' | 'failed';
}

export interface IRazorpayGateway {
  createOrder(params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse>;
  fetchPayment(razorpayPaymentId: string): Promise<RazorpayPaymentEntity>;
  createRefund(params: {
    razorpayPaymentId: string;
    amountInPaise?: number;
    notes?: Record<string, string>;
  }): Promise<RazorpayRefundResponse>;
}

/**
 * Production-grade server-side Razorpay REST API client (Basic Auth using server env secrets only).
 */
export class RazorpayRestClient implements IRazorpayGateway {
  private readonly authHeader: string;
  private readonly baseUrl = 'https://api.razorpay.com/v1';

  constructor(config: RazorpayServerConfig) {
    const token = Buffer.from(`${config.keyId}:${config.keySecret}`, 'utf8').toString('base64');
    this.authHeader = `Basic ${token}`;
  }

  private async request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: this.authHeader,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    const json = (await res.json().catch(() => ({}))) as any;
    if (!res.ok) {
      const desc = json?.error?.description || `Razorpay API error (${res.status})`;
      throw new Error(`RAZORPAY_API_ERROR: ${desc}`);
    }
    return json as T;
  }

  async createOrder(params: RazorpayOrderCreateParams): Promise<RazorpayOrderResponse> {
    return this.request<RazorpayOrderResponse>('POST', '/orders', {
      amount: params.amountInPaise,
      currency: params.currency,
      receipt: params.receipt,
      notes: params.notes,
      payment_capture: 1,
    });
  }

  async fetchPayment(razorpayPaymentId: string): Promise<RazorpayPaymentEntity> {
    return this.request<RazorpayPaymentEntity>('GET', `/payments/${encodeURIComponent(razorpayPaymentId)}`);
  }

  async createRefund(params: {
    razorpayPaymentId: string;
    amountInPaise?: number;
    notes?: Record<string, string>;
  }): Promise<RazorpayRefundResponse> {
    const payload: Record<string, unknown> = {
      speed: 'normal',
      notes: params.notes || {},
    };
    if (typeof params.amountInPaise === 'number' && params.amountInPaise > 0) {
      payload.amount = Math.round(params.amountInPaise);
    }
    return this.request<RazorpayRefundResponse>(
      'POST',
      `/payments/${encodeURIComponent(params.razorpayPaymentId)}/refund`,
      payload
    );
  }
}
