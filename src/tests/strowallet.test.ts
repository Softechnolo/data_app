import crypto from 'crypto';
import { StrowalletService } from '../services/StrowalletService';
import { StrowalletWebhookController } from '../controllers/WebhookController';
import { StrowalletSecurityMiddleware, AuthenticatedWebhookRequest } from '../middleware/strowalletWebhookSecurity';

/**
 * Senior Security Engineering Unit & Integration Test Suite for Strowallet Integration
 */
async function runStrowalletTests() {
  console.log('=====================================================');
  console.log('  STROWALLET AUTOMATED FUNDING & SECURITY TEST SUITE ');
  console.log('=====================================================\n');

  process.env.NODE_ENV = 'test';
  process.env.STROWALLET_MOCK_API = 'true';
  const WEBHOOK_SECRET = 'test_strowallet_webhook_secret_key_12345';
  process.env.STROWALLET_WEBHOOK_SECRET = WEBHOOK_SECRET;

  // Mock Database State
  const mockUser = {
    id: 'usr_sec_001',
    full_name: 'Amina Babangida',
    email: 'amina.b@example.ng',
    phone: '08021112233',
  };

  const mockWallet: any = {
    id: 'wal_sec_001',
    user_id: mockUser.id,
    balance: '0.00',
    virtual_account_number: null,
    virtual_bank_name: null,
    virtual_account_name: null,
  };

  const mockLedger: any[] = [];

  // Mock Prisma Client
  const mockPrisma: any = {
    wallet: {
      findUnique: async ({ where }: any) => {
        if (where.user_id === mockUser.id || where.id === mockWallet.id) return mockWallet;
        return null;
      },
      findFirst: async ({ where }: any) => {
        if (where.virtual_account_number === mockWallet.virtual_account_number) return mockWallet;
        return null;
      },
      create: async ({ data }: any) => {
        mockWallet.user_id = data.user_id;
        mockWallet.balance = '0.00';
        return mockWallet;
      },
      update: async ({ data }: any) => {
        if (data.virtual_account_number) {
          mockWallet.virtual_account_number = data.virtual_account_number;
          mockWallet.virtual_bank_name = data.virtual_bank_name;
          mockWallet.virtual_account_name = data.virtual_account_name;
        }
        if (data.balance !== undefined) {
          mockWallet.balance = data.balance.toFixed ? data.balance.toFixed(2) : String(data.balance);
        }
        return mockWallet;
      },
    },
    ledgerEntry: {
      findUnique: async ({ where }: any) => {
        return mockLedger.find((l) => l.reference === where.reference) || null;
      },
      create: async ({ data }: any) => {
        const entry = { id: `leg_${Date.now()}`, ...data, created_at: new Date() };
        mockLedger.push(entry);
        return entry;
      },
    },
    $transaction: async (cb: any) => {
      const tx = {
        $queryRaw: async () => [{ id: mockWallet.id, user_id: mockWallet.user_id, balance: mockWallet.balance }],
        ledgerEntry: mockPrisma.ledgerEntry,
        wallet: mockPrisma.wallet,
      };
      return cb(tx);
    },
  };

  const strowalletService = new StrowalletService(mockPrisma);
  const webhookController = new StrowalletWebhookController(mockPrisma);

  try {
    // --- Test 1: Virtual Account Generation on User Signup ---
    console.log('[Test 1] Testing Strowallet Virtual Account Generation for User Signup...');
    const accountDetails = await strowalletService.createVirtualAccount(mockUser);
    
    console.log('✅ Virtual Account Generated & Persisted Successfully!');
    console.log(`   Bank Name     : ${accountDetails.bank_name}`);
    console.log(`   Account Number: ${accountDetails.account_number}`);
    console.log(`   Account Name  : ${accountDetails.account_name}`);
    
    if (!mockWallet.virtual_account_number) {
      throw new Error('Failed: Virtual account number was not persisted to Wallet record!');
    }

    // --- Test 2: Webhook HMAC SHA-512 Security Middleware (Invalid Signature) ---
    console.log('\n[Test 2] Testing Webhook HMAC Signature Security Guard (Invalid Signature Reject)...');
    
    const fakePayload = {
      event: 'charge.success',
      reference: 'STR_TX_10001',
      account_number: mockWallet.virtual_account_number,
      amount: 5000.0,
      sender_name: 'FAROUK AHMAD',
    };
    const rawBodyBuffer = Buffer.from(JSON.stringify(fakePayload));

    let securityPassed = false;
    let statusCode = 200;

    const mockReqBad: any = {
      headers: { 'x-strowallet-signature': 'invalid_tampered_hmac_signature' },
      body: fakePayload,
      rawBody: rawBodyBuffer,
    };
    const mockResBad: any = {
      status: (code: number) => {
        statusCode = code;
        return {
          json: (data: any) => {
            console.log(`❌ Security Middleware Correctly Rejected Webhook (HTTP ${code}):`, data.message);
          },
        };
      },
    };

    StrowalletSecurityMiddleware.verifySignature(mockReqBad as AuthenticatedWebhookRequest, mockResBad, () => {
      securityPassed = true;
    });

    if (securityPassed || statusCode !== 401) {
      throw new Error('SECURITY FAILURE: Middleware permitted invalid HMAC signature!');
    }

    // --- Test 3: Webhook HMAC Signature Verification (Valid Signature Pass) ---
    console.log('\n[Test 3] Testing Webhook HMAC Signature Verification (Valid Signature Pass)...');
    const validHmac = crypto
      .createHmac('sha512', WEBHOOK_SECRET)
      .update(rawBodyBuffer)
      .digest('hex');

    const mockReqGood: any = {
      headers: { 'x-strowallet-signature': validHmac },
      body: fakePayload,
      rawBody: rawBodyBuffer,
    };

    let nextCalled = false;
    StrowalletSecurityMiddleware.verifySignature(mockReqGood as AuthenticatedWebhookRequest, mockResBad, () => {
      nextCalled = true;
    });

    if (!nextCalled) {
      throw new Error('SECURITY FAILURE: Middleware rejected valid HMAC signature!');
    }
    console.log('✅ HMAC Signature Verified Successfully with timingSafeEqual comparison!');

    // --- Test 4: Automated Wallet Funding via Webhook Controller ---
    console.log('\n[Test 4] Processing Automated Wallet Credit Webhook (Reference: STR_TX_10001)...');
    let resJson: any = null;
    const mockResController: any = {
      status: (code: number) => ({
        json: (data: any) => {
          resJson = data;
          return data;
        },
      }),
    };

    await webhookController.handleWebhook(mockReqGood, mockResController);
    console.log('✅ Webhook Processing Complete!');
    console.log(`   Credited Amount : ₦${resJson.data.amountCredited}`);
    console.log(`   Updated Balance : ₦${resJson.data.balanceAfter}`);
    console.log(`   Transaction Ref : ${resJson.data.reference}`);

    if (mockWallet.balance !== '5000.00') {
      throw new Error(`Wallet balance mismatch! Expected 5000.00, got ${mockWallet.balance}`);
    }

    // --- Test 5: Idempotency Verification (Prevent Double Funding) ---
    console.log('\n[Test 5] Testing Webhook Idempotency (Duplicate Webhook Payload Re-submission)...');
    let resDuplicateJson: any = null;
    const mockResDuplicate: any = {
      status: (code: number) => ({
        json: (data: any) => {
          resDuplicateJson = data;
          return data;
        },
      }),
    };

    await webhookController.handleWebhook(mockReqGood, mockResDuplicate);
    console.log('✅ Idempotency Test Passed! Duplicate webhook acknowledged without double funding.');
    console.log(`   Wallet Balance Remains: ₦${mockWallet.balance}`);
    console.log(`   Response Message      : ${resDuplicateJson.message}`);

    if (mockLedger.length !== 1) {
      throw new Error(`Ledger entry duplicate detected! Count: ${mockLedger.length}`);
    }

    console.log('\n=====================================================');
    console.log('  ALL STROWALLET SECURITY & FUNDING TESTS PASSED 🎉 ');
    console.log('=====================================================\n');
  } catch (err) {
    console.error('\n❌ STROWALLET TEST FAILURE:', err);
    process.exit(1);
  }
}

runStrowalletTests();
