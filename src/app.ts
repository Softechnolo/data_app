import express, { Request, Response, NextFunction } from 'express';
import { PrismaClient, ServiceType, Network, Provider, TransactionStatus, UserStatus } from '@prisma/client';
import { WalletService } from './services/WalletService';
import { StrowalletService } from './services/StrowalletService';
import { createWebhookRouter } from './routes/webhookRoutes';
import { WalletBaseError } from './errors/WalletErrors';
import { ApiResponse } from './types';
import { AuthenticatedWebhookRequest } from './middleware/strowalletWebhookSecurity';

const app = express();

// Parse JSON request body while preserving raw body buffer for HMAC cryptographic verification
app.use(
  express.json({
    verify: (req: AuthenticatedWebhookRequest, res: Response, buf: Buffer) => {
      req.rawBody = buf;
    },
  })
);

const prisma = new PrismaClient();
const walletService = new WalletService(prisma);
const strowalletService = new StrowalletService(prisma);

// --- Health Check Route ---
app.get('/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'VTU Wallet & Strowallet API' });
});

// --- Mount Strowallet Webhook Router ---
app.use('/api/v1/webhooks', createWebhookRouter(prisma));

// --- User Registration with Virtual Account Creation ---
app.post('/api/v1/users/register', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { fullName, email, phone, passwordHash, pinHash, bvn } = req.body;

    if (!fullName || !email || !phone || !passwordHash || !pinHash) {
      return res.status(400).json({
        success: false,
        message: 'Missing required registration parameters.',
        error: { code: 'BAD_REQUEST' },
      } as ApiResponse);
    }

    const user = await prisma.user.create({
      data: {
        full_name: fullName,
        email,
        phone,
        password_hash: passwordHash,
        transaction_pin_hash: pinHash,
        wallet: {
          create: { balance: 0.0 },
        },
      },
    });

    // Provision Strowallet Virtual Bank Account
    const virtualAccount = await strowalletService.createVirtualAccount({
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      bvn,
    });

    return res.status(201).json({
      success: true,
      message: 'User registered successfully with dedicated Strowallet Virtual Account.',
      data: {
        userId: user.id,
        fullName: user.full_name,
        email: user.email,
        virtualAccount,
      },
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

// --- Purchase Data or Airtime Route ---
app.post('/api/v1/vtu/purchase', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      userId,
      walletId,
      serviceType,
      network,
      phoneNumber,
      planId,
      amount,
      providerUsed,
      reference,
    } = req.body;

    if (!userId || !walletId || !serviceType || !network || !phoneNumber || !amount || !reference) {
      return res.status(400).json({
        success: false,
        message: 'Missing required parameters for VTU purchase.',
        error: { code: 'BAD_REQUEST' },
      } as ApiResponse);
    }

    const result = await prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { status: true },
      });

      if (!user) {
        throw new Error('User not found');
      }

      if (user.status === UserStatus.SUSPENDED) {
        throw new Error('Account suspended');
      }

      const debitResult = await walletService.debit(
        {
          walletId,
          amount,
          reference,
          description: `VTU ${serviceType} purchase for ${phoneNumber} (${network})`,
        },
        tx
      );

      const vtuTx = await tx.transaction.create({
        data: {
          user_id: userId,
          reference,
          service_type: serviceType as ServiceType,
          network: network as Network,
          phone_number: phoneNumber,
          plan_id: planId,
          amount: amount,
          provider_used: (providerUsed as Provider) || Provider.INLOMAX,
          status: TransactionStatus.PENDING,
        },
      });

      return { debitResult, vtuTx };
    });

    return res.status(201).json({
      success: true,
      message: `${serviceType} purchase initiated successfully`,
      data: {
        transactionId: result.vtuTx.id,
        reference: result.vtuTx.reference,
        amount: result.debitResult.amount,
        balanceAfter: result.debitResult.balanceAfter,
        status: result.vtuTx.status,
      },
    } as ApiResponse);
  } catch (error) {
    next(error);
  }
});

// --- Centralized Error Handling Middleware ---
app.use((err: any, req: Request, res: Response, next: NextFunction) => {
  if (err instanceof WalletBaseError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      error: {
        code: err.code,
        details: err.details,
      },
    } as ApiResponse);
  }

  console.error('[Unhandled Internal Error]:', err);
  return res.status(500).json({
    success: false,
    message: err.message || 'An unexpected internal server error occurred.',
    error: { code: 'INTERNAL_SERVER_ERROR' },
  } as ApiResponse);
});

export default app;

if (process.env.NODE_ENV !== 'test') {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`🚀 Nigerian VTU Wallet & Strowallet API server listening on port ${PORT}`);
  });
}
