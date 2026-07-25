# Nigerian Data & Airtime VTU Platform - Wallet & Ledger Service

A high-concurrency Node.js (Express + TypeScript) backend application featuring Prisma ORM targeting PostgreSQL/MySQL. Designed for a Nigerian Virtual Top-Up (VTU) platform, it implements a double-entry ledger financial system with pessimistic database row-locking (`FOR UPDATE`) to eliminate double-spending and race conditions.

## Architecture Highlights

1. **Schema Design (`prisma/schema.prisma`)**:
   - `User`: Full name, email, phone, hashed password, transaction PIN hash, biometric flag, status (`ACTIVE`/`SUSPENDED`).
   - `Wallet`: High-precision `Decimal(12,2)` balance along with virtual bank account properties (`virtual_account_number`, `virtual_bank_name`, `virtual_account_name`).
   - `LedgerEntry`: Immutable audit trail for double-entry financial tracking (`CREDIT`/`DEBIT`, `balance_before`, `balance_after`, unique `reference`, `description`).
   - `Transaction`: Tracks VTU airtime and data purchases across networks (`MTN`, `AIRTEL`, `GLO`, `9MOBILE`) and providers (`INLOMAX`, `HUSMODATA`), retry tracking, and statuses (`PENDING`, `SUCCESS`, `FAILED`).

2. **Ledger Security & Row-Level Locking**:
   - Every credit or debit occurs within an atomic database transaction (`prisma.$transaction`).
   - Executes `SELECT ... FOR UPDATE` directly on the target `Wallet` row before balance checks to prevent race conditions during concurrent requests.
   - Enforces idempotency via unique ledger references and returns structured `InsufficientBalanceError` (HTTP 422) if balance is lower than the requested amount.

---

## Project Structure

```
├── prisma/
│   ├── schema.prisma              # Database models, enums, & relations
│   └── migrations/                # SQL DDL migration files
├── src/
│   ├── errors/
│   │   └── WalletErrors.ts        # Custom structured error classes
│   ├── services/
│   │   └── WalletService.ts       # Row-locking credit() & debit() implementation
│   ├── types/
│   │   └── index.ts               # TypeScript interfaces & DTOs
│   ├── app.ts                     # Express REST API & error handling middleware
│   └── demo.ts                    # Runnable integration & ledger security demo
├── package.json
└── tsconfig.json
```

---

## Getting Started

### Installation
```bash
npm install
```

### Database Client Generation
```bash
npx prisma generate
```

### Build Project
```bash
npm run build
```

### Run Demonstration
```bash
npm run demo
```

### Start Express API Server
```bash
npm run dev
```

---

## API Endpoints

### VTU Purchase
`POST /api/v1/vtu/purchase`

**Request Body**:
```json
{
  "userId": "user_uuid",
  "walletId": "wallet_uuid",
  "serviceType": "DATA",
  "network": "MTN",
  "phoneNumber": "08031234567",
  "planId": "MTN_10GB_30DAYS",
  "amount": 3500.00,
  "providerUsed": "INLOMAX",
  "reference": "REF_VTU_123456789"
}
```

**Response (Success)**:
```json
{
  "success": true,
  "message": "DATA purchase initiated successfully",
  "data": {
    "transactionId": "tx_uuid",
    "reference": "REF_VTU_123456789",
    "amount": "3500.00",
    "balanceAfter": "6500.00",
    "status": "PENDING"
  }
}
```

**Response (Insufficient Funds)**:
```json
{
  "success": false,
  "message": "Insufficient wallet balance. Available: ₦2000.00, Requested: ₦3500.00",
  "error": {
    "code": "INSUFFICIENT_BALANCE",
    "details": {
      "currentBalance": "2000.00",
      "requestedAmount": "3500.00"
    }
  }
}
```
