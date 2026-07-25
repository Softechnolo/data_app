export class WalletBaseError extends Error {
  public readonly code: string;
  public readonly statusCode: number;
  public readonly details?: any;

  constructor(message: string, code: string, statusCode: number = 400, details?: any) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class WalletNotFoundError extends WalletBaseError {
  constructor(walletId: string) {
    super(`Wallet not found with ID: ${walletId}`, 'WALLET_NOT_FOUND', 404, { walletId });
  }
}

export class WalletSuspendedError extends WalletBaseError {
  constructor(userId: string) {
    super(`Wallet or User account is suspended for user: ${userId}`, 'WALLET_SUSPENDED', 403, { userId });
  }
}

export class InsufficientBalanceError extends WalletBaseError {
  constructor(currentBalance: string, requestedAmount: string) {
    super(
      `Insufficient wallet balance. Available: ₦${currentBalance}, Requested: ₦${requestedAmount}`,
      'INSUFFICIENT_BALANCE',
      422,
      { currentBalance, requestedAmount }
    );
  }
}

export class InvalidAmountError extends WalletBaseError {
  constructor(amount: string | number) {
    super(`Invalid transaction amount: ${amount}. Amount must be greater than zero.`, 'INVALID_AMOUNT', 400, { amount });
  }
}

export class DuplicateReferenceError extends WalletBaseError {
  constructor(reference: string) {
    super(
      `Transaction reference '${reference}' has already been processed. Duplicate financial operation prevented.`,
      'DUPLICATE_REFERENCE',
      409,
      { reference }
    );
  }
}
