import { PrismaClient } from '@prisma/client';

export interface UserOnboardingInput {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  bvn?: string;
  nin?: string;
}

export interface StrowalletAccountResponse {
  success: boolean;
  message: string;
  data?: {
    account_number: string;
    bank_name: string;
    account_name: string;
    account_id?: string;
    customer_id?: string;
  };
}

export class StrowalletService {
  private baseUrl: string;
  private publicKey: string;
  private secretKey: string;

  constructor(private prisma: PrismaClient) {
    this.baseUrl = process.env.STROWALLET_BASE_URL || 'https://strowallet.com/api/v1';
    this.publicKey = process.env.STROWALLET_PUBLIC_KEY || 'test_strowallet_public_key';
    this.secretKey = process.env.STROWALLET_SECRET_KEY || 'test_strowallet_secret_key';
  }

  /**
   * Generates a dedicated NGN Virtual Bank Account via Strowallet API for a newly registered user
   * and persists the generated account details to their Wallet.
   * 
   * @param user UserOnboardingInput - Minimal user profile data required for KYC/Virtual Account creation
   */
  public async createVirtualAccount(user: UserOnboardingInput): Promise<{
    account_number: string;
    bank_name: string;
    account_name: string;
  }> {
    console.log(`[Strowallet Onboarding] Requesting virtual bank account for user ${user.id} (${user.email})...`);

    // 1. Check if user already has a wallet
    let wallet = await this.prisma.wallet.findUnique({
      where: { user_id: user.id },
    });

    if (!wallet) {
      wallet = await this.prisma.wallet.create({
        data: {
          user_id: user.id,
          balance: 0.0,
        },
      });
    }

    // If virtual account already exists, return existing details
    if (wallet.virtual_account_number && wallet.virtual_bank_name) {
      return {
        account_number: wallet.virtual_account_number,
        bank_name: wallet.virtual_bank_name,
        account_name: wallet.virtual_account_name || user.full_name,
      };
    }

    // 2. Call Strowallet API
    const responseData = await this.callStrowalletApi(user);

    if (!responseData.success || !responseData.data) {
      throw new Error(`Strowallet API Error: ${responseData.message || 'Failed to provision virtual bank account'}`);
    }

    const { account_number, bank_name, account_name } = responseData.data;

    // 3. Persist Virtual Account Details in Wallet table
    await this.prisma.wallet.update({
      where: { id: wallet.id },
      data: {
        virtual_account_number: account_number,
        virtual_bank_name: bank_name,
        virtual_account_name: account_name,
      },
    });

    console.log(`✅ [Strowallet Onboarding Success] User ${user.id} assigned ${bank_name} - ${account_number}`);

    return {
      account_number,
      bank_name,
      account_name,
    };
  }

  /**
   * Internal method to dispatch HTTP POST request to Strowallet API.
   * Fallbacks to mock response in test environment or when dry-running without network keys.
   */
  private async callStrowalletApi(user: UserOnboardingInput): Promise<StrowalletAccountResponse> {
    if (process.env.NODE_ENV === 'test' || process.env.STROWALLET_MOCK_API === 'true') {
      // Mock partner bank assignment (Wema Bank / Sterling Bank)
      const mockAccountNumber = '99' + Math.floor(10000000 + Math.random() * 90000000);
      return {
        success: true,
        message: 'Virtual account generated successfully (Mock)',
        data: {
          account_number: mockAccountNumber,
          bank_name: 'Wema Bank (Strowallet)',
          account_name: `VTU-${user.full_name.toUpperCase()}`,
        },
      };
    }

    try {
      const payload = {
        public_key: this.publicKey,
        email: user.email,
        phone: user.phone,
        name: user.full_name,
        bvn: user.bvn || '22222222222',
        customer_id: user.id,
      };

      const response = await fetch(`${this.baseUrl}/virtual-account/create/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${this.secretKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Strowallet API Error HTTP ${response.status}]:`, errorText);
        throw new Error(`Strowallet HTTP ${response.status}`);
      }

      const json = (await response.json()) as any;
      return {
        success: json.status === 'success' || json.success === true,
        message: json.message || 'Operation complete',
        data: json.data || json.result,
      };
    } catch (err: any) {
      console.error('[Strowallet Network Error]:', err.message);
      throw new Error(`Failed to communicate with Strowallet API: ${err.message}`);
    }
  }
}
