import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';

// Extend Express Request interface to hold raw body for HMAC verification
export interface AuthenticatedWebhookRequest extends Request {
  rawBody?: Buffer;
}

/**
 * Senior Backend Security Middleware for Strowallet Webhook Verification
 * 
 * Implements:
 * 1. Cryptographic HMAC SHA-512 signature verification over raw request body
 * 2. Constant-time string comparison (timingSafeEqual) against timing attacks
 * 3. Optional IP Whitelisting check
 * 4. Fallback API secret key header check
 */
export class StrowalletSecurityMiddleware {
  // Strowallet official webhook IP whitelist ranges (configurable via ENV)
  private static allowedIps: string[] = (
    process.env.STROWALLET_ALLOWED_IPS || '102.215.56.0/24,197.210.0.0/16,127.0.0.1,::1'
  ).split(',');

  /**
   * Middleware to verify webhook authenticity and integrity.
   */
  public static verifySignature(req: AuthenticatedWebhookRequest, res: Response, next: NextFunction) {
    try {
      const webhookSecret = process.env.STROWALLET_WEBHOOK_SECRET || 'test_strowallet_webhook_secret_key_12345';
      
      // 1. IP Whitelist Verification (if enabled in production)
      if (process.env.NODE_ENV === 'production' && process.env.ENABLE_IP_WHITELIST === 'true') {
        const clientIp = (req.headers['x-forwarded-for'] as string || req.socket.remoteAddress || '').split(',')[0].trim();
        if (!StrowalletSecurityMiddleware.isIpAllowed(clientIp)) {
          console.warn(`[Security Alert] Rejected Strowallet Webhook from unauthorized IP: ${clientIp}`);
          return res.status(403).json({
            success: false,
            message: 'Forbidden: IP address not authorized.',
            error: { code: 'UNAUTHORIZED_IP' },
          });
        }
      }

      // 2. Extract Signature Header
      const signatureHeader =
        (req.headers['x-strowallet-signature'] as string) ||
        (req.headers['x-signature'] as string) ||
        (req.headers['strowallet-signature'] as string);

      const secretHeader = (req.headers['x-api-key'] as string) || (req.headers['strowallet-public-key'] as string);

      // 3. Fallback Secret Header Check (if signature header is not provided)
      if (!signatureHeader && secretHeader) {
        const expectedSecret = process.env.STROWALLET_SECRET_KEY || 'test_secret_key';
        if (secretHeader === expectedSecret) {
          return next();
        }
      }

      if (!signatureHeader) {
        console.warn('[Security Warning] Strowallet Webhook request missing signature header.');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized: Missing webhook signature header.',
          error: { code: 'MISSING_SIGNATURE' },
        });
      }

      // 4. Retrieve Raw Body Buffer
      const payload = req.rawBody ? req.rawBody : Buffer.from(JSON.stringify(req.body || {}));

      // 5. Calculate Expected HMAC SHA-512 Signature
      const computedHmac = crypto
        .createHmac('sha512', webhookSecret)
        .update(payload)
        .digest('hex');

      const expectedBuffer = Buffer.from(computedHmac, 'utf8');
      const receivedBuffer = Buffer.from(signatureHeader, 'utf8');

      // 6. Timing-Safe Comparison to prevent side-channel timing attacks
      if (expectedBuffer.length !== receivedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, receivedBuffer)) {
        console.warn('[Security Alert] Strowallet Webhook invalid signature detected!');
        return res.status(401).json({
          success: false,
          message: 'Unauthorized: Invalid cryptographic webhook signature.',
          error: { code: 'INVALID_SIGNATURE' },
        });
      }

      // Signature validated successfully
      return next();
    } catch (error: any) {
      console.error('[Security Middleware Error]:', error.message);
      return res.status(500).json({
        success: false,
        message: 'Security validation error.',
        error: { code: 'SECURITY_VALIDATION_ERROR' },
      });
    }
  }

  private static isIpAllowed(ip: string): boolean {
    return StrowalletSecurityMiddleware.allowedIps.some((allowed) => allowed.trim() === ip.trim());
  }
}
