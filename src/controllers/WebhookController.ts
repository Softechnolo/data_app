import { Request, Response } from 'express';
import { PrismaClient } from '@prisma/client';
import { WalletService } from '../services/WalletService';
import { DuplicateReferenceError } from '../errors/WalletErrors';
import { ApiResponse } from '../types';

export class StrowalletWebhookController {
  private walletService: WalletService;

  constructor(private prisma: PrismaClient) {
    this.walletService = new WalletService(prisma);
  }

  /**
   * Processes incoming Strowallet payment notification webhooks.
   * 
   * Expected Payload Schema Example:
   * {
   *   "event": "charge.success",
   *   "reference": "STR_TX_9876543210",
   *   "session_id": "000013230911120000000000000000",
   *   "account_number": "9912345678",
   *   "amount": 5000.00,
   *   "settled_amount": 4950.00,
   *   "currency": "NGN",
   *   "sender_name": "JOHN DOE",
   *   "sender_bank": "GTBANK"
   * }
   */
  public handleWebhook = async (req: Request, res: Response): Promise<Response> => {
    const payload = req.body;
    console.log('[Strowallet Webhook Received]:', JSON.stringify(payload));

    try {
      // 1. Extract Webhook Parameters with safe fallbacks
      const eventType = payload.event || payload.event_type || 'charge.success';
      const reference = payload.reference || payload.transaction_reference || payload.session_id || payload.sessionId;
      const accountNumber = payload.account_number || payload.virtual_account_number || payload.customer_account;
      const rawAmount = payload.amount || payload.amount_credited || payload.settled_amount;

      if (!reference || !accountNumber || !rawAmount) {
        console.warn('[Strowallet Webhook Warning] Payload missing critical parameters:', payload);
        return res.status(400).json({
          success: false,
          message: 'Invalid payload: missing reference, account_number, or amount.',
          error: { code: 'INVALID_PAYLOAD' },
        } as ApiResponse);
      }

      const amount = parseFloat(rawAmount);
      if (isNaN(amount) || amount <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Invalid payload: amount must be a positive number.',
          error: { code: 'INVALID_AMOUNT' },
        } as ApiResponse);
      }

      // Ignore non-payment events
      if (eventType && !['charge.success', 'payment.success', 'TRANSFER_SUCCESSFUL', 'SUCCESS'].includes(eventType.toUpperCase()) && eventType !== 'charge.success') {
        console.log(`[Strowallet Webhook Ignored] Non-credit event type: ${eventType}`);
        return res.status(200).json({ success: true, message: 'Event type acknowledged.' });
      }

      // 2. Strict Idempotency Check: Verify reference in database
      const existingLedger = await this.prisma.ledgerEntry.findUnique({
        where: { reference },
        select: { id: true },
      });

      if (existingLedger) {
        console.log(`[Strowallet Webhook Idempotent] Reference ${reference} already processed.`);
        return res.status(200).json({
          success: true,
          message: 'Transaction already processed (Idempotent OK).',
          data: { reference, status: 'DUPLICATE_ACKNOWLEDGED' },
        } as ApiResponse);
      }

      // 3. Locate Target User Wallet by Virtual Account Number
      const wallet = await this.prisma.wallet.findFirst({
        where: { virtual_account_number: accountNumber },
        select: { id: true, user_id: true },
      });

      if (!wallet) {
        console.error(`[Strowallet Webhook Error] No user wallet found for virtual account: ${accountNumber}`);
        return res.status(404).json({
          success: false,
          message: `Wallet not found for virtual account: ${accountNumber}`,
          error: { code: 'WALLET_NOT_FOUND' },
        } as ApiResponse);
      }

      // 4. Perform Atomic Credit via WalletService with Row-Level Locking
      const senderInfo = payload.sender_name ? ` from ${payload.sender_name} (${payload.sender_bank || 'Bank'})` : '';
      const creditResult = await this.walletService.credit({
        walletId: wallet.id,
        amount: amount,
        reference: reference,
        description: `Automated Strowallet Deposit ${reference}${senderInfo}`,
      });

      console.log(`🎉 [Strowallet Webhook Success] Credited ₦${creditResult.amount} to Wallet ${wallet.id}. New Balance: ₦${creditResult.balanceAfter}`);

      // 5. Return HTTP 200 OK Immediately
      return res.status(200).json({
        success: true,
        message: 'Wallet funded successfully via Strowallet automated webhook.',
        data: {
          reference: creditResult.reference,
          walletId: creditResult.walletId,
          amountCredited: creditResult.amount,
          balanceAfter: creditResult.balanceAfter,
        },
      } as ApiResponse);
    } catch (error: any) {
      if (error instanceof DuplicateReferenceError) {
        return res.status(200).json({
          success: true,
          message: 'Duplicate transaction reference acknowledged.',
        } as ApiResponse);
      }

      console.error('[Strowallet Webhook Processing Error]:', error);
      return res.status(500).json({
        success: false,
        message: 'Internal server error processing Strowallet webhook.',
        error: { code: 'WEBHOOK_PROCESSING_FAILURE' },
      } as ApiResponse);
    }
  };
}
