import { Network, Provider } from '@prisma/client';
import { IVtuProvider, VtuPurchaseRequest, VtuProviderResponse, ProviderBalanceResponse } from './IVtuProvider';

export class InlomaxProvider implements IVtuProvider {
  public readonly name: Provider = Provider.INLOMAX;
  private baseUrl: string;
  private apiKey: string;

  constructor() {
    this.baseUrl = process.env.INLOMAX_API_URL || 'https://inlomax.com/api/v1';
    this.apiKey = process.env.INLOMAX_API_KEY || 'test_inlomax_api_key';
  }

  public async purchaseData(input: VtuPurchaseRequest): Promise<VtuProviderResponse> {
    console.log(`[Inlomax Primary] Initiating DATA purchase for ${input.phoneNumber} (${input.network})...`);

    // Force mock behavior in test environment or dry-run
    if (process.env.NODE_ENV === 'test' || process.env.MOCK_VTU_PROVIDERS === 'true') {
      if (process.env.SIMULATE_INLOMAX_FAILURE === 'true') {
        console.warn('⚠️ [Inlomax Primary] Simulated Provider Failure / Timeout!');
        return {
          success: false,
          status: 'FAILED',
          errorMessage: 'Inlomax API Gateway Timeout (504 Service Unavailable)',
        };
      }

      return {
        success: true,
        status: 'SUCCESS',
        providerReference: `INL_DATA_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
        rawResponse: { code: '200', message: 'Data delivery successful' },
      };
    }

    try {
      const networkCode = this.mapNetworkCode(input.network);
      const payload = {
        network: networkCode,
        plan_id: input.planId,
        mobile_number: input.phoneNumber,
        Ported_number: true,
        request_id: input.reference,
      };

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000); // 8s timeout guard

      const response = await fetch(`${this.baseUrl}/data/`, {
        method: 'POST',
        headers: {
          'Authorization': `Token ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Inlomax Error HTTP ${response.status}]:`, errorText);
        return {
          success: false,
          status: 'FAILED',
          errorMessage: `Inlomax HTTP ${response.status}: ${errorText}`,
        };
      }

      const json = (await response.json()) as any;
      const isSuccess = json.status === 'success' || json.code === '200' || json.Status === 'successful';

      return {
        success: isSuccess,
        status: isSuccess ? 'SUCCESS' : json.status === 'processing' ? 'PENDING' : 'FAILED',
        providerReference: json.reference || json.id || json.trans_id,
        errorMessage: isSuccess ? undefined : json.msg || json.message || 'Inlomax transaction failed',
        rawResponse: json,
      };
    } catch (error: any) {
      console.error('[Inlomax Network/Timeout Exception]:', error.message);
      return {
        success: false,
        status: 'FAILED',
        errorMessage: `Inlomax connection failed: ${error.message}`,
      };
    }
  }

  public async purchaseAirtime(input: VtuPurchaseRequest): Promise<VtuProviderResponse> {
    console.log(`[Inlomax Primary] Initiating AIRTIME purchase ₦${input.amount} for ${input.phoneNumber}...`);

    if (process.env.NODE_ENV === 'test' || process.env.MOCK_VTU_PROVIDERS === 'true') {
      if (process.env.SIMULATE_INLOMAX_FAILURE === 'true') {
        return {
          success: false,
          status: 'FAILED',
          errorMessage: 'Inlomax Airtime Gateway Down',
        };
      }

      return {
        success: true,
        status: 'SUCCESS',
        providerReference: `INL_AIR_${Date.now()}`,
      };
    }

    try {
      const payload = {
        network: this.mapNetworkCode(input.network),
        amount: input.amount,
        mobile_number: input.phoneNumber,
        airtime_type: 'VTU',
        request_id: input.reference,
      };

      const response = await fetch(`${this.baseUrl}/topup/`, {
        method: 'POST',
        headers: {
          'Authorization': `Token ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const json = (await response.json()) as any;
      const isSuccess = json.status === 'success' || json.Status === 'successful';

      return {
        success: isSuccess,
        status: isSuccess ? 'SUCCESS' : json.status === 'processing' ? 'PENDING' : 'FAILED',
        providerReference: json.reference || json.id,
        errorMessage: isSuccess ? undefined : json.message,
        rawResponse: json,
      };
    } catch (error: any) {
      return {
        success: false,
        status: 'FAILED',
        errorMessage: `Inlomax Airtime connection failed: ${error.message}`,
      };
    }
  }

  public async checkBalance(): Promise<ProviderBalanceResponse> {
    return {
      success: true,
      provider: this.name,
      currency: 'NGN',
      balance: 150000.0,
    };
  }

  private mapNetworkCode(network: Network): number {
    switch (network) {
      case Network.MTN: return 1;
      case Network.AIRTEL: return 2;
      case Network.GLO: return 3;
      case Network.NINE_MOBILE: return 4;
      default: return 1;
    }
  }
}
