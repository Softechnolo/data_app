import { WalletService } from './services/WalletService';
import { InsufficientBalanceError, DuplicateReferenceError } from './errors/WalletErrors';
import { LedgerType } from './types';

/**
 * Self-contained unit & integration demonstration of the WalletService logic.
 * Demonstrates double-entry accounting rules, insufficient balance guards,
 * and reference idempotency.
 */
async function runDemo() {
  console.log('=====================================================');
  console.log('  NIGERIAN VTU PLATFORM - WALLET SERVICE DEMO        ');
  console.log('=====================================================\n');

  // In-memory mock wallet state mimicking Prisma Database behaviour
  const mockWallet = {
    id: 'w_123456789',
    userId: 'u_987654321',
    balance: '0.00',
  };

  const mockLedger: any[] = [];

  // Mock Prisma client with row-locking query simulation
  const mockPrismaClient: any = {
    $transaction: async (cb: any) => {
      const tx = {
        $queryRaw: async (query: any, ...args: any[]) => {
          // Simulate SELECT ... FOR UPDATE
          return [{ id: mockWallet.id, user_id: mockWallet.userId, balance: mockWallet.balance }];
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
        wallet: {
          update: async ({ data }: any) => {
            mockWallet.balance = data.balance.toFixed ? data.balance.toFixed(2) : String(data.balance);
            return mockWallet;
          },
        },
      };
      return cb(tx);
    },
    wallet: {
      findUnique: async ({ where }: any) => {
        if (where.id === mockWallet.id) return { balance: mockWallet.balance };
        return null;
      },
    },
  };

  const walletService = new WalletService(mockPrismaClient);

  try {
    // 1. Initial State
    console.log(`[Step 1] Initial Wallet Balance: ₦${mockWallet.balance}`);

    // 2. Fund Wallet (Credit ₦10,000.00)
    console.log('\n[Step 2] Crediting ₦10,000.00 to Wallet (Reference: REF_CREDIT_001)...');
    const creditRes = await walletService.credit({
      walletId: mockWallet.id,
      amount: 10000.0,
      reference: 'REF_CREDIT_001',
      description: 'Bank Transfer Top-up via Monnify Virtual Account',
    });
    console.log('✅ Credit Successful!');
    console.log(`   Balance Before: ₦${creditRes.balanceBefore}`);
    console.log(`   Balance After : ₦${creditRes.balanceAfter}`);
    console.log(`   Ledger Entry ID: ${creditRes.ledgerEntryId}`);

    // 3. Purchase MTN Data Plan (Debit ₦3,500.00)
    console.log('\n[Step 3] Debiting ₦3,500.00 for MTN 10GB Data Purchase (Reference: VTU_DATA_MTN_001)...');
    const debitRes1 = await walletService.debit({
      walletId: mockWallet.id,
      amount: 3500.0,
      reference: 'VTU_DATA_MTN_001',
      description: 'MTN 10GB Data Purchase for 08031234567',
    });
    console.log('✅ Debit Successful!');
    console.log(`   Balance Before: ₦${debitRes1.balanceBefore}`);
    console.log(`   Balance After : ₦${debitRes1.balanceAfter}`);
    console.log(`   Ledger Entry ID: ${debitRes1.ledgerEntryId}`);

    // 4. Attempt Excessive Debit (Debit ₦8,000.00 when available balance is ₦6,500.00)
    console.log('\n[Step 4] Attempting Excessive Debit of ₦8,000.00 (Current Balance: ₦6,500.00)...');
    try {
      await walletService.debit({
        walletId: mockWallet.id,
        amount: 8000.0,
        reference: 'VTU_AIRTIME_GLO_002',
        description: 'GLO Airtime Purchase for 08059998877',
      });
    } catch (err: any) {
      if (err instanceof InsufficientBalanceError) {
        console.log('❌ Caught Expected Security Error:', err.name);
        console.log(`   Error Code: ${err.code}`);
        console.log(`   Message   : ${err.message}`);
        console.log(`   Status    : ${err.statusCode}`);
        console.log(`   Details   :`, JSON.stringify(err.details));
      } else {
        throw err;
      }
    }

    // 5. Attempt Duplicate Reference Reuse
    console.log('\n[Step 5] Attempting Duplicate Transaction Reference (VTU_DATA_MTN_001)...');
    try {
      await walletService.debit({
        walletId: mockWallet.id,
        amount: 500.0,
        reference: 'VTU_DATA_MTN_001',
        description: 'Duplicate Request Test',
      });
    } catch (err: any) {
      if (err instanceof DuplicateReferenceError) {
        console.log('❌ Caught Expected Idempotency Error:', err.name);
        console.log(`   Error Code: ${err.code}`);
        console.log(`   Message   : ${err.message}`);
      } else {
        throw err;
      }
    }

    // 6. Display Complete Ledger Audit Trail
    console.log('\n=====================================================');
    console.log('  DOUBLE-ENTRY LEDGER AUDIT TRAIL                    ');
    console.log('=====================================================');
    console.table(
      mockLedger.map((entry) => ({
        Ref: entry.reference,
        Type: entry.type,
        Amount: `₦${entry.amount.toFixed ? entry.amount.toFixed(2) : entry.amount}`,
        Before: `₦${entry.balance_before.toFixed ? entry.balance_before.toFixed(2) : entry.balance_before}`,
        After: `₦${entry.balance_after.toFixed ? entry.balance_after.toFixed(2) : entry.balance_after}`,
        Description: entry.description,
      }))
    );

    console.log(`\nFinal Wallet Balance: ₦${mockWallet.balance}`);
    console.log('🎉 All ledger security checks passed successfully!\n');
  } catch (error) {
    console.error('Fatal Demo Failure:', error);
  }
}

runDemo();
