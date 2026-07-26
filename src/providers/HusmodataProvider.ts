import { Network, Provider } from '@prisma/client';
import { IVtuProvider, VtuPurchaseRequest, VtuProviderResponse, ProviderBalanceResponse } from './IVtuProvider';

export class HusmodataProvider implements IVtuProvider {
  public readonly name: Provider = Provider.HUSMODATA;
  private baseUrl: string;
  private apiKey: string;

  constructor() {
    this.baseUrl = process.env.HUSMODATA_API_URL || 'https://husmodata.com/api/v1';
    this.apiKey = process.env.HUSMODATA_API_KEY || 'test_husmodata_api_key';
  }

  public async purchaseData(input: VtuPurchaseRequest): Promise<VtuProviderResponse> {
    console.log(`⚡ [Husmodata Fallback] Initiating DATA purchase for ${input.phoneNumber} (${input.network})...`);

    if (process.env.NODE_ENV === 'test' || process.env.MOCK_VTU_PROVIDERS === 'true') {
      if (process.env.SIMULATE_HUSMODATA_FAILURE === 'true') {
        console.warn('❌ [Husmodata Fallback] Simulated Fallback Provider Failure!');
        return {
          success: false,
          status: 'FAILED',
          errorMessage: 'Husmodata Insufficient API Balance',
        };
      }

      return {
        success: true,
        status: 'SUCCESS',
        providerReference: `HUS_DATA_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`,
        rawResponse: { status: 'success', msg: 'Husmodata Data Delivered' },
      };
    }

    try {
      const payload = {
        network: this.mapNetworkCode(input.network),
        plan: input.planId,
        mobile_number: input.phoneNumber,
        Ported_number: true,
      };

      const response = await fetch(`${this.baseUrl}/data/`, {
        method: 'POST',
        headers: {
          'Authorization': `Token ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        return {
          success: false,
          status: 'FAILED',
          errorMessage: `Husmodata HTTP ${response.status}: ${errorText}`,
        };
      }

      const json = (await response.json()) as any;
      const isSuccess = json.Status === 'successful' || json.status === 'success';

      return {
        success: isSuccess,
        status: isSuccess ? 'SUCCESS' : json.status === 'processing' ? 'PENDING' : 'FAILED',
        providerReference: json.id || json.reference,
        errorMessage: isSuccess ? undefined : json.msg || 'Husmodata failure',
        rawResponse: json,
      };
    } catch (error: any) {
      return {
        success: false,
        status: 'FAILED',
        errorMessage: `Husmodata Network Error: ${error.message}`,
      };
    }
  }

  public async purchaseAirtime(input: VtuPurchaseRequest): Promise<VtuProviderResponse> {
    console.log(`⚡ [Husmodata Fallback] Initiating AIRTIME purchase ₦${input.amount} for ${input.phoneNumber}...`);

    if (process.env.NODE_ENV === 'test' || process.env.MOCK_VTU_PROVIDERS === 'true') {
      if (process.env.SIMULATE_HUSMODATA_FAILURE === 'true') {
        return {
          success: false,
          status: 'FAILED',
          errorMessage: 'Husmodata Airtime Service Offline',
        };
      }

      return {
        success: true,
        status: 'SUCCESS',
        providerReference: `HUS_AIR_${Date.now()}`,
      };
    }

    try {
      const payload = {
        network: this.mapNetworkCode(input.network),
        amount: input.amount,
        mobile_number: input.phoneNumber,
        airtime_type: 'VTU',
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
      const isSuccess = json.Status === 'successful' || json.status === 'success';

      return {
        success: isSuccess,
        status: isSuccess ? 'SUCCESS' : json.status === 'processing' ? 'PENDING' : 'FAILED',
        providerReference: json.id || json.reference,
        errorMessage: isSuccess ? undefined : json.msg,
        rawResponse: json,
      };
    } catch (error: any) {
      return {
        success: false,
        status: 'FAILED',
        errorMessage: `Husmodata Airtime Network Error: ${error.message}`,
      };
    }
  }

  public async checkBalance(): Promise<ProviderBalanceResponse> {
    return {
      success: true,
      provider: this.name,
      currency: 'NGN',
      balance: 85000.0,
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
