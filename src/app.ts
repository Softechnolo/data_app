import express, { Request, Response, NextFunction } from 'express';
import { PrismaClient, ServiceType, Network } from '@prisma/client';
import { WalletService } from './services/WalletService';
import { StrowalletService } from './services/StrowalletService';
import { VtuDispatcherService } from './services/VtuDispatcherService';
import { createWebhookRouter } from './routes/webhookRoutes';
import { WalletBaseError } from './errors/WalletErrors';
import { ApiResponse } from './types';
import { AuthenticatedWebhookRequest } from './middleware/strowalletWebhookSecurity';

const app = express();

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
const vtuDispatcherService = new VtuDispatcherService(prisma);

// --- Health Check Route ---
app.get('/health', (req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'VTU Multi-Provider Dispatcher API' });
});

// --- Mount Strowallet Webhook Router ---
app.use('/api/v1/webhooks', createWebhookRouter(prisma));

// --- User Registration Route ---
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

// --- Resilient VTU Purchase Endpoint (Inlomax Primary + Husmodata Fallback + Auto-Refund) ---
app.post('/api/v1/vtu/purchase', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const {
      userId,
      walletId,
      pin,
      serviceType,
      network,
      phoneNumber,
      planId,
      amount,
      reference,
    } = req.body;

    if (!userId || !walletId || !pin || !serviceType || !network || !phoneNumber || !amount || !reference) {
      return res.status(400).json({
        success: false,
        message: 'Missing required parameters: userId, walletId, pin, serviceType, network, phoneNumber, amount, reference.',
        error: { code: 'BAD_REQUEST' },
      } as ApiResponse);
    }

    const result = await vtuDispatcherService.processPurchase({
      userId,
      walletId,
      pin,
      serviceType: serviceType as ServiceType,
      network: network as Network,
      phoneNumber,
      planId,
      amount: parseFloat(amount),
      reference,
    });

    return res.status(200).json({
      success: true,
      message: result.message,
      data: result,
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
    console.log(`🚀 Nigerian VTU Dispatcher API server listening on port ${PORT}`);
  });
}
