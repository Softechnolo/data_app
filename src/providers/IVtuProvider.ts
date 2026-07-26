import { Network, ServiceType, Provider } from '@prisma/client';

export interface VtuPurchaseRequest {
  reference: string;
  serviceType: ServiceType;
  network: Network;
  phoneNumber: string;
  planId?: string;
  amount: number;
}

export interface VtuProviderResponse {
  success: boolean;
  status: 'SUCCESS' | 'FAILED' | 'PENDING';
  providerReference?: string;
  errorMessage?: string;
  rawResponse?: any;
}

export interface ProviderBalanceResponse {
  success: boolean;
  provider: Provider;
  currency: string;
  balance: number;
}

export interface IVtuProvider {
  name: Provider;
  purchaseData(input: VtuPurchaseRequest): Promise<VtuProviderResponse>;
  purchaseAirtime(input: VtuPurchaseRequest): Promise<VtuProviderResponse>;
  checkBalance(): Promise<ProviderBalanceResponse>;
}
