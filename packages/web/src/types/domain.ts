/**
 * LedgerGuard Domain Types
 * Single source of truth for financial frontend models.
 */

export type TransactionStatus = 'succeeded' | 'pending' | 'failed' | 'refunded';

export interface LedgerEntry {
  account: string;
  type: 'debit' | 'credit';
  amount: number;
  currency: string;
}

export interface Transaction {
  id: string;
  tenantId: string;
  tenantName: string;
  amount: number;
  currency: string;
  status: TransactionStatus;
  createdAt: string;
  paymentMethod: string;
  idempotencyKey: string;
  customerEmail: string;
  description: string;
  failureReason?: string;
  processingTimeMs: number;
  ledgerEntries: LedgerEntry[];
  metadata: Record<string, string>;
}

export type InvoiceStatus = 'paid' | 'open' | 'past_due' | 'void';

export interface InvoiceItem {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface Invoice {
  id: string;
  tenantId: string;
  tenantName: string;
  number: string;
  amount: number;
  currency: string;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  paidAt?: string;
  customerName: string;
  customerEmail: string;
  items: InvoiceItem[];
}

export type TenantStatus = 'active' | 'suspended' | 'provisioning';
export type DbProvisioningStatus = 'provisioned' | 'migrating' | 'provisioning' | 'failed';

export interface Tenant {
  id: string;
  slug: string;
  name: string;
  status: TenantStatus;
  dbStatus: DbProvisioningStatus;
  databaseName: string;
  region: string;
  plan: 'enterprise' | 'scale' | 'starter';
  totalVolume: number;
  monthlyTransactions: number;
  activeUsers: number;
  createdAt: string;
  primaryContact: string;
}

export interface MetricSummary {
  totalProcessed: number;
  totalVolumeChange: number; // percentage
  successfulTransactions: number;
  successRate: number; // percentage
  activeTenants: number;
  newTenantsThisMonth: number;
  failedTransactions: number;
  failureRate: number; // percentage
}

export interface VolumeDataPoint {
  date: string;
  volume: number;
  count: number;
  succeeded: number;
  failed: number;
}

export interface SystemEvent {
  id: string;
  timestamp: string;
  type: 'security' | 'provisioning' | 'ledger' | 'system';
  message: string;
  status: 'info' | 'success' | 'warning' | 'error';
  tenantId?: string;
}

