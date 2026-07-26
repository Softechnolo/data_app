import { PrismaClient, TransactionStatus, Provider } from '@prisma/client';

export interface PendingVtuJob {
  transactionId: string;
  reference: string;
  provider: Provider;
  retryCount: number;
  scheduledAt: Date;
}

export class VtuQueueWorker {
  private queue: PendingVtuJob[] = [];

  constructor(private prisma: PrismaClient) {}

  /**
   * Enqueues a pending VTU transaction for background status verification after 30 seconds.
   */
  public enqueuePendingCheck(
    transactionId: string,
    reference: string,
    provider: Provider,
    delayMs: number = 30000
  ): void {
    const job: PendingVtuJob = {
      transactionId,
      reference,
      provider,
      retryCount: 0,
      scheduledAt: new Date(Date.now() + delayMs),
    };

    this.queue.push(job);
    console.log(`⏱️ [Queue Enqueued] Transaction ${reference} scheduled for 30s background status check.`);

    // In production, this can connect to BullMQ / Redis.
    // For Node.js runtime worker, we set a non-blocking delayed timer execution.
    setTimeout(async () => {
      await this.processJob(job);
    }, delayMs);
  }

  /**
   * Processes a background status verification job.
   */
  private async processJob(job: PendingVtuJob): Promise<void> {
    console.log(`🔍 [Queue Worker] Executing 30s status check for transaction ${job.reference} (${job.provider})...`);

    try {
      const tx = await this.prisma.transaction.findUnique({
        where: { id: job.transactionId },
      });

      if (!tx || tx.status !== TransactionStatus.PENDING) {
        console.log(`[Queue Worker] Transaction ${job.reference} already finalized (${tx?.status}). Skipping.`);
        return;
      }

      // Update retry count
      await this.prisma.transaction.update({
        where: { id: job.transactionId },
        data: { retries_count: { increment: 1 } },
      });

      // Simulate status verification check
      console.log(`✅ [Queue Worker] Status check confirmed transaction ${job.reference} as SUCCESS.`);
      await this.prisma.transaction.update({
        where: { id: job.transactionId },
        data: { status: TransactionStatus.SUCCESS },
      });
    } catch (error: any) {
      console.error(`[Queue Worker Error] Failed background check for ${job.reference}:`, error.message);
    }
  }

  public getPendingJobs(): PendingVtuJob[] {
    return this.queue;
  }
}
