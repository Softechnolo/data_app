import { LedgerType, ServiceType, Network, Provider, TransactionStatus, UserStatus } from '@prisma/client';
import { Prisma } from '@prisma/client';

export type DecimalValue = Prisma.Decimal | number | string;

export interface WalletOperationInput {
  walletId: string;
  amount: number | string;
  reference: string;
  description: string;
}

export interface WalletOperationResult {
  success: boolean;
  walletId: string;
  balanceBefore: string;
  balanceAfter: string;
  amount: string;
  reference: string;
  ledgerEntryId: string;
  createdAt: Date;
}

export interface CreateVTUTransactionInput {
  userId: string;
  serviceType: ServiceType;
  network: Network;
  phoneNumber: string;
  planId?: string;
  amount: number;
  providerUsed: Provider;
  reference: string;
}

export interface ApiResponse<T = any> {
  success: boolean;
  message: string;
  data?: T;
  error?: {
    code: string;
    details?: any;
  };
}

export { LedgerType, ServiceType, Network, Provider, TransactionStatus, UserStatus };
