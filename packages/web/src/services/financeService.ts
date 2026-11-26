import type {
  Transaction,
  Invoice,
  Tenant,
  MetricSummary,
  VolumeDataPoint,
  SystemEvent,
  TransactionStatus,
  InvoiceStatus,
  TenantStatus,
} from '@/types/domain';
import {
  MOCK_METRICS,
  MOCK_TRANSACTIONS,
  MOCK_INVOICES,
  MOCK_TENANTS,
  MOCK_VOLUME_7D,
  MOCK_VOLUME_30D,
  MOCK_VOLUME_90D,
  MOCK_SYSTEM_EVENTS,
} from '@/mocks/financialData';

export interface TransactionFilterParams {
  search?: string;
  status?: TransactionStatus | 'all';
  tenantId?: string;
  page?: number;
  pageSize?: number;
  sortBy?: 'createdAt' | 'amount';
  sortOrder?: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface InvoiceFilterParams {
  search?: string;
  status?: InvoiceStatus | 'all';
  page?: number;
  pageSize?: number;
}

export interface TenantFilterParams {
  search?: string;
  status?: TenantStatus | 'all';
}

/**
 * Finance Service — abstraction layer for financial operations.
 * When real backend APIs become available in Phase 2, swap this
 * implementation without modifying UI consumers.
 */
export const financeService = {
  getMetrics(): MetricSummary {
    return MOCK_METRICS;
  },

  getTransactions(params: TransactionFilterParams = {}): PaginatedResult<Transaction> {
    const {
      search = '',
      status = 'all',
      tenantId = 'all',
      page = 1,
      pageSize = 10,
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = params;

    let filtered = [...MOCK_TRANSACTIONS];

    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (tx) =>
          tx.id.toLowerCase().includes(q) ||
          tx.tenantName.toLowerCase().includes(q) ||
          tx.description.toLowerCase().includes(q) ||
          tx.customerEmail.toLowerCase().includes(q) ||
          tx.amount.toString().includes(q)
      );
    }

    if (status !== 'all') {
      filtered = filtered.filter((tx) => tx.status === status);
    }

    if (tenantId !== 'all') {
      filtered = filtered.filter((tx) => tx.tenantId === tenantId);
    }

    filtered.sort((a, b) => {
      if (sortBy === 'amount') {
        return sortOrder === 'asc' ? a.amount - b.amount : b.amount - a.amount;
      }
      // default: createdAt
      const timeA = new Date(a.createdAt).getTime();
      const timeB = new Date(b.createdAt).getTime();
      return sortOrder === 'asc' ? timeA - timeB : timeB - timeA;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;
    const paginated = filtered.slice(start, start + pageSize);

    return {
      data: paginated,
      total,
      page: safePage,
      pageSize,
      totalPages,
    };
  },

  getTransactionById(id: string): Transaction | undefined {
    return MOCK_TRANSACTIONS.find((tx) => tx.id === id);
  },

  getInvoices(params: InvoiceFilterParams = {}): PaginatedResult<Invoice> {
    const { search = '', status = 'all', page = 1, pageSize = 10 } = params;

    let filtered = [...MOCK_INVOICES];

    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (inv) =>
          inv.number.toLowerCase().includes(q) ||
          inv.tenantName.toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q) ||
          inv.customerEmail.toLowerCase().includes(q)
      );
    }

    if (status !== 'all') {
      filtered = filtered.filter((inv) => inv.status === status);
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(Math.max(1, page), totalPages);
    const start = (safePage - 1) * pageSize;

    return {
      data: filtered.slice(start, start + pageSize),
      total,
      page: safePage,
      pageSize,
      totalPages,
    };
  },

  getInvoiceById(id: string): Invoice | undefined {
    return MOCK_INVOICES.find((inv) => inv.id === id);
  },

  getTenants(params: TenantFilterParams = {}): Tenant[] {
    const { search = '', status = 'all' } = params;
    let filtered = [...MOCK_TENANTS];

    if (search.trim()) {
      const q = search.toLowerCase();
      filtered = filtered.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.slug.toLowerCase().includes(q) ||
          t.primaryContact.toLowerCase().includes(q)
      );
    }

    if (status !== 'all') {
      filtered = filtered.filter((t) => t.status === status);
    }

    return filtered;
  },

  getTenantById(id: string): Tenant | undefined {
    return MOCK_TENANTS.find((t) => t.id === id || t.slug === id);
  },

  getVolumeHistory(range: '7D' | '30D' | '90D' = '7D'): VolumeDataPoint[] {
    switch (range) {
      case '7D':
        return MOCK_VOLUME_7D;
      case '30D':
        return MOCK_VOLUME_30D;
      case '90D':
        return MOCK_VOLUME_90D;
      default:
        return MOCK_VOLUME_7D;
    }
  },

  getSystemEvents(): SystemEvent[] {
    return MOCK_SYSTEM_EVENTS;
  },
};
