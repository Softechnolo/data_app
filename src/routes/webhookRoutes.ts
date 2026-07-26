import { Router } from 'express';
import { PrismaClient } from '@prisma/client';
import { StrowalletSecurityMiddleware } from '../middleware/strowalletWebhookSecurity';
import { StrowalletWebhookController } from '../controllers/WebhookController';

export function createWebhookRouter(prisma: PrismaClient): Router {
  const router = Router();
  const webhookController = new StrowalletWebhookController(prisma);

  /**
   * POST /api/v1/webhooks/strowallet
   * 
   * Secured by HMAC SHA-512 signature verification middleware.
   * Processes automated wallet funding for incoming Virtual Bank Account transfers.
   */
  router.post(
    '/strowallet',
    StrowalletSecurityMiddleware.verifySignature,
    webhookController.handleWebhook
  );

  return router;
}
