import { VtuDispatcherService, InvalidPinError, VtuPurchaseFailedError } from '../services/VtuDispatcherService';
import { InsufficientBalanceError } from '../errors/WalletErrors';
import { ServiceType, Network, Provider, TransactionStatus, UserStatus } from '@prisma/client';

/**
 * VTU Dispatcher Multi-Provider & Resilient Failover Test Suite
 */
async function runVtuDispatcherTests() {
  console.log('=====================================================');
  console.log('  VTU DISPATCHER MULTI-PROVIDER & FAILOVER TEST SUITE ');
  console.log('=====================================================\n');

  process.env.NODE_ENV = 'test';
  process.env.MOCK_VTU_PROVIDERS = 'true';

  // Mock Database State
  const mockUser = {
    id: 'usr_vtu_001',
    full_name: 'Bello Nuhu',
    email: 'bello.nuhu@example.ng',
    phone: '08039990011',
    status: UserStatus.ACTIVE,
    transaction_pin_hash: '1234',
  };

  const mockWallet: any = {
    id: 'wal_vtu_001',
    user_id: mockUser.id,
    balance: '10000.00',
  };

  const mockLedger: any[] = [];
  const mockTransactions: any[] = [];

  // Mock Prisma Client
  const mockPrisma: any = {
    user: {
      findUnique: async ({ where }: any) => {
        if (where.id === mockUser.id) return mockUser;
        return null;
      },
    },
    wallet: {
      findUnique: async ({ where }: any) => {
        if (where.id === mockWallet.id) return { balance: mockWallet.balance };
        return null;
      },
      update: async ({ data }: any) => {
        mockWallet.balance = data.balance.toFixed ? data.balance.toFixed(2) : String(data.balance);
        return mockWallet;
      },
    },
    ledgerEntry: {
      findUnique: async ({ where }: any) => {
        return mockLedger.find((l) => l.reference === where.reference) || null;
      },
      create: async ({ data }: any) => {
        const entry = { id: `leg_${Date.now()}_${Math.random()}`, ...data, created_at: new Date() };
        mockLedger.push(entry);
        return entry;
      },
    },
    transaction: {
      create: async ({ data }: any) => {
        const tx = { id: `tx_${Date.now()}_${Math.random()}`, ...data, created_at: new Date() };
        mockTransactions.push(tx);
        return tx;
      },
      update: async ({ where, data }: any) => {
        const target = mockTransactions.find((t) => t.id === where.id);
        if (target) {
          Object.assign(target, data);
        }
        return target;
      },
      findUnique: async ({ where }: any) => {
        return mockTransactions.find((t) => t.id === where.id) || null;
      },
    },
    $transaction: async (cb: any) => {
      const tx = {
        $queryRaw: async () => [{ id: mockWallet.id, user_id: mockWallet.user_id, balance: mockWallet.balance }],
        ledgerEntry: mockPrisma.ledgerEntry,
        wallet: mockPrisma.wallet,
        transaction: mockPrisma.transaction,
      };
      return cb(tx);
    },
  };

  const dispatcher = new VtuDispatcherService(mockPrisma);

  try {
    // --- Test 1: Invalid PIN Rejection ---
    console.log('[Test 1] Testing Invalid Transaction PIN Rejection...');
    try {
      await dispatcher.processPurchase({
        userId: mockUser.id,
        walletId: mockWallet.id,
        pin: '9999', // Wrong PIN
        serviceType: ServiceType.DATA,
        network: Network.MTN,
        phoneNumber: '08031234567',
        amount: 1000,
        reference: 'REF_TEST_PIN_FAIL',
      });
    } catch (err: any) {
      if (err instanceof InvalidPinError) {
        console.log('✅ Correctly Rejected Invalid PIN (HTTP 401):', err.message);
      } else {
        throw err;
      }
    }

    // Check balance remains ₦10,000.00
    if (mockWallet.balance !== '10000.00') {
      throw new Error(`Balance altered on invalid PIN! Got: ${mockWallet.balance}`);
    }

    // --- Test 2: Primary Provider (Inlomax) Success ---
    console.log('\n[Test 2] Testing Primary Provider (Inlomax) Successful Dispatch...');
    process.env.SIMULATE_INLOMAX_FAILURE = 'false';
    process.env.SIMULATE_HUSMODATA_FAILURE = 'false';

    const res2 = await dispatcher.processPurchase({
      userId: mockUser.id,
      walletId: mockWallet.id,
      pin: '1234',
      serviceType: ServiceType.DATA,
      network: Network.MTN,
      phoneNumber: '08031234567',
      planId: 'MTN_1GB',
      amount: 1000,
      reference: 'VTU_PRIMARY_SUCCESS_001',
    });

    console.log('✅ Primary Dispatch Successful!');
    console.log(`   Provider Used     : ${res2.providerUsed}`);
    console.log(`   Provider Ref      : ${res2.providerReference}`);
    console.log(`   Remaining Balance : ₦${res2.balanceAfter}`);

    if (mockWallet.balance !== '9000.00' || res2.providerUsed !== Provider.INLOMAX) {
      throw new Error(`Test 2 Mismatch! Balance: ${mockWallet.balance}, Provider: ${res2.providerUsed}`);
    }

    // --- Test 3: Automatic Failover to Fallback (Husmodata) ---
    console.log('\n[Test 3] Testing Automatic Failover to Fallback Provider (Husmodata) when Inlomax Fails...');
    process.env.SIMULATE_INLOMAX_FAILURE = 'true';
    process.env.SIMULATE_HUSMODATA_FAILURE = 'false';

    const res3 = await dispatcher.processPurchase({
      userId: mockUser.id,
      walletId: mockWallet.id,
      pin: '1234',
      serviceType: ServiceType.AIRTIME,
      network: Network.AIRTEL,
      phoneNumber: '08029998877',
      amount: 2000,
      reference: 'VTU_FALLBACK_SUCCESS_002',
    });

    console.log('✅ Automatic Failover Successful!');
    console.log(`   Provider Used     : ${res3.providerUsed}`);
    console.log(`   Provider Ref      : ${res3.providerReference}`);
    console.log(`   Remaining Balance : ₦${res3.balanceAfter}`);

    if (mockWallet.balance !== '7000.00' || res3.providerUsed !== Provider.HUSMODATA) {
      throw new Error(`Test 3 Mismatch! Balance: ${mockWallet.balance}, Provider: ${res3.providerUsed}`);
    }

    // --- Test 4: Both Providers Fail -> Immediate Atomic Wallet Auto-Refund ---
    console.log('\n[Test 4] Testing Double Provider Failure & Immediate Atomic Wallet Auto-Refund...');
    process.env.SIMULATE_INLOMAX_FAILURE = 'true';
    process.env.SIMULATE_HUSMODATA_FAILURE = 'true';

    const balanceBeforeFail = mockWallet.balance; // ₦7,000.00

    try {
      await dispatcher.processPurchase({
        userId: mockUser.id,
        walletId: mockWallet.id,
        pin: '1234',
        serviceType: ServiceType.DATA,
        network: Network.GLO,
        phoneNumber: '08051112233',
        planId: 'GLO_5GB',
        amount: 3000,
        reference: 'VTU_DOUBLE_FAIL_003',
      });
    } catch (err: any) {
      if (err instanceof VtuPurchaseFailedError) {
        console.log('✅ Caught Expected Provider Failure Error:', err.message);
        console.log(`   Details:`, JSON.stringify(err.details));
      } else {
        throw err;
      }
    }

    console.log(`✅ Atomic Auto-Refund Verified! Balance Restored To: ₦${mockWallet.balance}`);
    if (mockWallet.balance !== balanceBeforeFail) {
      throw new Error(`Auto-refund failed! Expected ${balanceBeforeFail}, got ${mockWallet.balance}`);
    }

    // --- Test 5: Double-Entry Ledger Audit Check ---
    console.log('\n=====================================================');
    console.log('  DOUBLE-ENTRY LEDGER AUDIT FOR DISPATCHER TEST      ');
    console.log('=====================================================');
    console.table(
      mockLedger.map((l) => ({
        Ref: l.reference,
        Type: l.type,
        Amount: `₦${l.amount.toFixed ? l.amount.toFixed(2) : l.amount}`,
        Before: `₦${l.balance_before.toFixed ? l.balance_before.toFixed(2) : l.balance_before}`,
        After: `₦${l.balance_after.toFixed ? l.balance_after.toFixed(2) : l.balance_after}`,
        Description: l.description,
      }))
    );

    console.log('\n=====================================================');
    console.log('  ALL VTU DISPATCHER & FAILOVER TESTS PASSED 🎉     ');
    console.log('=====================================================\n');
  } catch (err) {
    console.error('\n❌ VTU DISPATCHER TEST FAILURE:', err);
    process.exit(1);
  }
}

runVtuDispatcherTests();
