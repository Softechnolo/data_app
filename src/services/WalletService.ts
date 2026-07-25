import { PrismaClient, Prisma } from '@prisma/client';
import { WalletOperationInput, WalletOperationResult, LedgerType } from '../types';
import {
  WalletNotFoundError,
  InsufficientBalanceError,
  InvalidAmountError,
  DuplicateReferenceError,
} from '../errors/WalletErrors';

export type TxClient = Omit<
  PrismaClient,
  '$connect' | '$disconnect' | '$on' | '$transaction' | '$use' | '$extends'
>;

export class WalletService {
  constructor(private prisma: PrismaClient) {}

  /**
   * Performs an atomic debit operation on a user's wallet with pessimistic row locking (FOR UPDATE).
   * Generates an immutable LedgerEntry for double-entry financial compliance.
   *
   * @param input WalletOperationInput - Contains walletId, amount, reference, and description.
   * @param externalTx Optional existing transaction client to compose with outer transactions.
   */
  public async debit(
    input: WalletOperationInput,
    externalTx?: TxClient
  ): Promise<WalletOperationResult> {
    const amountDecimal = new Prisma.Decimal(input.amount);

    if (amountDecimal.lessThanOrEqualTo(0)) {
      throw new InvalidAmountError(input.amount);
    }

    const executeDebit = async (tx: TxClient): Promise<WalletOperationResult> => {
      // 1. Check idempotency: Ensure reference has not been processed previously
      const existingLedger = await tx.ledgerEntry.findUnique({
        where: { reference: input.reference },
        select: { id: true },
      });

      if (existingLedger) {
        throw new DuplicateReferenceError(input.reference);
      }

      // 2. Lock target Wallet row using pessimistic locking (FOR UPDATE)
      // Standard Prisma findUnique does not issue FOR UPDATE queries, so raw query is executed inside transaction.
      const lockedWallets: Array<{ id: string; user_id: string; balance: Prisma.Decimal }> =
        await tx.$queryRaw`SELECT id, user_id, balance FROM "wallets" WHERE id = ${input.walletId} FOR UPDATE`;

      if (!lockedWallets || lockedWallets.length === 0) {
        throw new WalletNotFoundError(input.walletId);
      }

      const lockedWallet = lockedWallets[0];
      const balanceBefore = new Prisma.Decimal(lockedWallet.balance);

      // 3. Balance verification guard clause
      if (balanceBefore.lessThan(amountDecimal)) {
        throw new InsufficientBalanceError(
          balanceBefore.toFixed(2),
          amountDecimal.toFixed(2)
        );
      }

      // 4. Calculate new balance
      const balanceAfter = balanceBefore.minus(amountDecimal);

      // 5. Update wallet balance atomically
      await tx.wallet.update({
        where: { id: input.walletId },
        data: {
          balance: balanceAfter,
        },
      });

      // 6. Create immutable double-entry LedgerEntry
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          wallet_id: input.walletId,
          type: LedgerType.DEBIT,
          amount: amountDecimal,
          balance_before: balanceBefore,
          balance_after: balanceAfter,
          reference: input.reference,
          description: input.description,
        },
      });

      return {
        success: true,
        walletId: input.walletId,
        amount: amountDecimal.toFixed(2),
        balanceBefore: balanceBefore.toFixed(2),
        balanceAfter: balanceAfter.toFixed(2),
        reference: input.reference,
        ledgerEntryId: ledgerEntry.id,
        createdAt: ledgerEntry.created_at,
      };
    };

    if (externalTx) {
      return executeDebit(externalTx);
    }

    return this.prisma.$transaction(async (tx) => executeDebit(tx), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000, // 5s wait time to acquire transaction slot
      timeout: 10000, // 10s execution timeout
    });
  }

  /**
   * Performs an atomic credit operation on a user's wallet with pessimistic row locking (FOR UPDATE).
   * Generates an immutable LedgerEntry for double-entry financial compliance.
   *
   * @param input WalletOperationInput - Contains walletId, amount, reference, and description.
   * @param externalTx Optional existing transaction client to compose with outer transactions.
   */
  public async credit(
    input: WalletOperationInput,
    externalTx?: TxClient
  ): Promise<WalletOperationResult> {
    const amountDecimal = new Prisma.Decimal(input.amount);

    if (amountDecimal.lessThanOrEqualTo(0)) {
      throw new InvalidAmountError(input.amount);
    }

    const executeCredit = async (tx: TxClient): Promise<WalletOperationResult> => {
      // 1. Check idempotency: Ensure reference has not been processed previously
      const existingLedger = await tx.ledgerEntry.findUnique({
        where: { reference: input.reference },
        select: { id: true },
      });

      if (existingLedger) {
        throw new DuplicateReferenceError(input.reference);
      }

      // 2. Lock target Wallet row using pessimistic locking (FOR UPDATE)
      const lockedWallets: Array<{ id: string; user_id: string; balance: Prisma.Decimal }> =
        await tx.$queryRaw`SELECT id, user_id, balance FROM "wallets" WHERE id = ${input.walletId} FOR UPDATE`;

      if (!lockedWallets || lockedWallets.length === 0) {
        throw new WalletNotFoundError(input.walletId);
      }

      const lockedWallet = lockedWallets[0];
      const balanceBefore = new Prisma.Decimal(lockedWallet.balance);

      // 3. Calculate new balance
      const balanceAfter = balanceBefore.plus(amountDecimal);

      // 4. Update wallet balance
      await tx.wallet.update({
        where: { id: input.walletId },
        data: {
          balance: balanceAfter,
        },
      });

      // 5. Create immutable double-entry LedgerEntry
      const ledgerEntry = await tx.ledgerEntry.create({
        data: {
          wallet_id: input.walletId,
          type: LedgerType.CREDIT,
          amount: amountDecimal,
          balance_before: balanceBefore,
          balance_after: balanceAfter,
          reference: input.reference,
          description: input.description,
        },
      });

      return {
        success: true,
        walletId: input.walletId,
        amount: amountDecimal.toFixed(2),
        balanceBefore: balanceBefore.toFixed(2),
        balanceAfter: balanceAfter.toFixed(2),
        reference: input.reference,
        ledgerEntryId: ledgerEntry.id,
        createdAt: ledgerEntry.created_at,
      };
    };

    if (externalTx) {
      return executeCredit(externalTx);
    }

    return this.prisma.$transaction(async (tx) => executeCredit(tx), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5000,
      timeout: 10000,
    });
  }

  /**
   * Retrieves current wallet balance
   */
  public async getBalance(walletId: string): Promise<string> {
    const wallet = await this.prisma.wallet.findUnique({
      where: { id: walletId },
      select: { balance: true },
    });

    if (!wallet) {
      throw new WalletNotFoundError(walletId);
    }

    return new Prisma.Decimal(wallet.balance).toFixed(2);
  }
}
