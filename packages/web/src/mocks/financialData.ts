import type {
  Transaction,
  Invoice,
  Tenant,
  MetricSummary,
  VolumeDataPoint,
  SystemEvent,
} from '@/types/domain';

export const MOCK_METRICS: MetricSummary = {
  totalProcessed: 2849150.0,
  totalVolumeChange: 14.2,
  successfulTransactions: 24819,
  successRate: 99.43,
  activeTenants: 18,
  newTenantsThisMonth: 3,
  failedTransactions: 142,
  failureRate: 0.57,
};

export const MOCK_TENANTS: Tenant[] = [
  {
    id: 'ten_01HGBX84K7F81',
    slug: 'acme-corp',
    name: 'Acme Corporation',
    status: 'active',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_acme_corp',
    region: 'us-east-1',
    plan: 'enterprise',
    totalVolume: 1240500.0,
    monthlyTransactions: 11200,
    activeUsers: 84,
    createdAt: '2025-08-14T09:30:00Z',
    primaryContact: 'finance@acme.com',
  },
  {
    id: 'ten_01HGBX92M4P19',
    slug: 'hyperion-saas',
    name: 'Hyperion Analytics',
    status: 'active',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_hyperion',
    region: 'us-east-1',
    plan: 'scale',
    totalVolume: 684200.0,
    monthlyTransactions: 6420,
    activeUsers: 42,
    createdAt: '2025-09-02T14:15:00Z',
    primaryContact: 'billing@hyperion.io',
  },
  {
    id: 'ten_01HGC011Q8R33',
    slug: 'lumina-health',
    name: 'Lumina Health Systems',
    status: 'active',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_lumina',
    region: 'eu-west-1',
    plan: 'enterprise',
    totalVolume: 412800.0,
    monthlyTransactions: 3100,
    activeUsers: 128,
    createdAt: '2025-10-10T11:00:00Z',
    primaryContact: 'ops@luminahealth.com',
  },
  {
    id: 'ten_01HGC155T2W90',
    slug: 'synthex-ai',
    name: 'Synthex AI Research',
    status: 'active',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_synthex',
    region: 'us-west-2',
    plan: 'scale',
    totalVolume: 295400.0,
    monthlyTransactions: 2840,
    activeUsers: 19,
    createdAt: '2025-11-20T16:45:00Z',
    primaryContact: 'accounts@synthex.ai',
  },
  {
    id: 'ten_01HGC288X9Y14',
    slug: 'nexus-logistics',
    name: 'Nexus Freight & Logistics',
    status: 'active',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_nexus',
    region: 'us-east-2',
    plan: 'scale',
    totalVolume: 148900.0,
    monthlyTransactions: 980,
    activeUsers: 34,
    createdAt: '2026-01-05T08:20:00Z',
    primaryContact: 'admin@nexusfreight.com',
  },
  {
    id: 'ten_01HGC344Z1A22',
    slug: 'orbit-media',
    name: 'Orbit Digital Media',
    status: 'provisioning',
    dbStatus: 'provisioning',
    databaseName: 'lg_tenant_orbit',
    region: 'eu-central-1',
    plan: 'starter',
    totalVolume: 0.0,
    monthlyTransactions: 0,
    activeUsers: 4,
    createdAt: '2026-02-14T10:00:00Z',
    primaryContact: 'dev@orbitmedia.co',
  },
  {
    id: 'ten_01HGC499B7C38',
    slug: 'strata-fin',
    name: 'Strata Financial Tech',
    status: 'suspended',
    dbStatus: 'provisioned',
    databaseName: 'lg_tenant_strata',
    region: 'us-east-1',
    plan: 'enterprise',
    totalVolume: 67350.0,
    monthlyTransactions: 279,
    activeUsers: 12,
    createdAt: '2025-11-11T13:30:00Z',
    primaryContact: 'compliance@stratafin.io',
  },
];

export const MOCK_TRANSACTIONS: Transaction[] = [
  {
    id: 'tx_01HGN78P2Q8Z0A1M4',
    tenantId: 'ten_01HGBX84K7F81',
    tenantName: 'Acme Corporation',
    amount: 14250.0,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-17T05:42:19Z',
    paymentMethod: 'ACH Direct Debit',
    idempotencyKey: 'idem_acme_20260217_001',
    customerEmail: 'treasury@clientcorp.com',
    description: 'Enterprise API Tier - Q1 2026 Platform Fee',
    processingTimeMs: 142,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 14250.0, currency: 'USD' },
      { account: '4010-SaaS-Revenue', type: 'credit', amount: 14250.0, currency: 'USD' },
    ],
    metadata: {
      contractId: 'cnt_88412',
      salesRep: 'alex.m',
      riskScore: '0.01',
    },
  },
  {
    id: 'tx_01HGN75N1P7Y9Z0L3',
    tenantId: 'ten_01HGBX92M4P19',
    tenantName: 'Hyperion Analytics',
    amount: 3200.0,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-17T05:38:04Z',
    paymentMethod: 'Credit Card (Visa •••• 4242)',
    idempotencyKey: 'idem_hyp_94812_q8',
    customerEmail: 'billing@fintechlabs.io',
    description: 'Monthly Query Volume (2.4M compute units)',
    processingTimeMs: 89,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 3200.0, currency: 'USD' },
      { account: '4020-Usage-Revenue', type: 'credit', amount: 3200.0, currency: 'USD' },
    ],
    metadata: {
      gateway: 'Stripe Connect',
      riskScore: '0.04',
    },
  },
  {
    id: 'tx_01HGN72M0O6X8Y9K2',
    tenantId: 'ten_01HGC011Q8R33',
    tenantName: 'Lumina Health Systems',
    amount: 8750.5,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-17T05:14:55Z',
    paymentMethod: 'Wire Transfer',
    idempotencyKey: 'idem_lum_20260217_11',
    customerEmail: 'ap@regionalhospital.org',
    description: 'HIPAA Cloud Dedicated Enclave - Node Allocation',
    processingTimeMs: 210,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 8750.5, currency: 'USD' },
      { account: '4030-Infrastructure-Revenue', type: 'credit', amount: 8750.5, currency: 'USD' },
    ],
    metadata: {
      baAttached: 'true',
      riskScore: '0.00',
    },
  },
  {
    id: 'tx_01HGN69L9N5W7X8J1',
    tenantId: 'ten_01HGC155T2W90',
    tenantName: 'Synthex AI Research',
    amount: 1950.0,
    currency: 'USD',
    status: 'failed',
    failureReason: 'Card issuer declined: insufficient_funds',
    createdAt: '2026-02-17T04:58:22Z',
    paymentMethod: 'Credit Card (Mastercard •••• 8821)',
    idempotencyKey: 'idem_syn_retry_1',
    customerEmail: 'billing@vectorlab.ai',
    description: 'Inference Engine Overage (January Tier 3)',
    processingTimeMs: 64,
    ledgerEntries: [],
    metadata: {
      declineCode: '51',
      retryCount: '2',
    },
  },
  {
    id: 'tx_01HGN64K8M4V6W7I0',
    tenantId: 'ten_01HGBX84K7F81',
    tenantName: 'Acme Corporation',
    amount: 450.0,
    currency: 'USD',
    status: 'refunded',
    createdAt: '2026-02-17T04:22:11Z',
    paymentMethod: 'ACH Direct Debit',
    idempotencyKey: 'idem_acme_refund_09',
    customerEmail: 'accounts@subtenant.co',
    description: 'Seat Adjustment Credit (5 seats deactivated)',
    processingTimeMs: 130,
    ledgerEntries: [
      { account: '4010-SaaS-Revenue', type: 'debit', amount: 450.0, currency: 'USD' },
      { account: '1010-Cash', type: 'credit', amount: 450.0, currency: 'USD' },
    ],
    metadata: {
      originalTx: 'tx_01HGM98P111AA22BB',
      authorizedBy: 'finance_lead',
    },
  },
  {
    id: 'tx_01HGN59J7L3U5V6H9',
    tenantId: 'ten_01HGC288X9Y14',
    tenantName: 'Nexus Freight & Logistics',
    amount: 6200.0,
    currency: 'USD',
    status: 'pending',
    createdAt: '2026-02-17T03:45:00Z',
    paymentMethod: 'ACH Direct Debit',
    idempotencyKey: 'idem_nex_ach_batch_4',
    customerEmail: 'settlements@freightline.com',
    description: 'Fleet Telemetry Ingestion Pool (Feb 2026)',
    processingTimeMs: 95,
    ledgerEntries: [
      { account: '1020-ACH-In-Transit', type: 'debit', amount: 6200.0, currency: 'USD' },
      { account: '4020-Usage-Revenue', type: 'credit', amount: 6200.0, currency: 'USD' },
    ],
    metadata: {
      settlementEta: '2026-02-19T18:00:00Z',
      achBatch: 'batch_99214',
    },
  },
  {
    id: 'tx_01HGN51H6K2T4U5G8',
    tenantId: 'ten_01HGBX92M4P19',
    tenantName: 'Hyperion Analytics',
    amount: 11500.0,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-16T22:18:41Z',
    paymentMethod: 'Wire Transfer',
    idempotencyKey: 'idem_hyp_wire_2026_02',
    customerEmail: 'treasury@capitalquant.com',
    description: 'Custom Warehouse Integration & Dedicated Cluster',
    processingTimeMs: 178,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 11500.0, currency: 'USD' },
      { account: '4030-Infrastructure-Revenue', type: 'credit', amount: 11500.0, currency: 'USD' },
    ],
    metadata: {
      clusterId: 'cls_hyp_dedicated_1',
      slaLevel: '99.99%',
    },
  },
  {
    id: 'tx_01HGN47G5J1S3T4F7',
    tenantId: 'ten_01HGC011Q8R33',
    tenantName: 'Lumina Health Systems',
    amount: 750.0,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-16T19:30:15Z',
    paymentMethod: 'Credit Card (Visa •••• 1184)',
    idempotencyKey: 'idem_lum_addon_storage',
    customerEmail: 'billing@telemedclinics.net',
    description: 'Encrypted DICOM Storage Allocation (+5 TB)',
    processingTimeMs: 82,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 750.0, currency: 'USD' },
      { account: '4020-Usage-Revenue', type: 'credit', amount: 750.0, currency: 'USD' },
    ],
    metadata: {
      vaultType: 'cold_encrypted',
    },
  },
  {
    id: 'tx_01HGN39F4I0R2S3E6',
    tenantId: 'ten_01HGC155T2W90',
    tenantName: 'Synthex AI Research',
    amount: 4800.0,
    currency: 'USD',
    status: 'succeeded',
    createdAt: '2026-02-16T16:10:09Z',
    paymentMethod: 'ACH Direct Debit',
    idempotencyKey: 'idem_syn_feb_renew',
    customerEmail: 'finance@neurogen.org',
    description: 'Synthex Model Orchestrator Annual License',
    processingTimeMs: 125,
    ledgerEntries: [
      { account: '1010-Cash', type: 'debit', amount: 4800.0, currency: 'USD' },
      { account: '4010-SaaS-Revenue', type: 'credit', amount: 4800.0, currency: 'USD' },
    ],
    metadata: {
      licenseKey: 'lic_syn_8819',
    },
  },
  {
    id: 'tx_01HGN25E3H9Q1R2D5',
    tenantId: 'ten_01HGBX84K7F81',
    tenantName: 'Acme Corporation',
    amount: 850.0,
    currency: 'USD',
    status: 'failed',
    failureReason: 'Transaction expired: 3D Secure verification timed out',
    createdAt: '2026-02-16T12:05:33Z',
    paymentMethod: 'Credit Card (Mastercard •••• 5519)',
    idempotencyKey: 'idem_acme_3ds_timeout',
    customerEmail: 'purchasing@nordicretail.eu',
    description: 'On-demand Batch Sync Compute Hours',
    processingTimeMs: 300000,
    ledgerEntries: [],
    metadata: {
      authFlow: '3ds_v2',
      timeoutSec: '300',
    },
  },
];

export const MOCK_INVOICES: Invoice[] = [
  {
    id: 'inv_01HGM91B2C3D4E5',
    tenantId: 'ten_01HGBX84K7F81',
    tenantName: 'Acme Corporation',
    number: 'INV-2026-0041',
    amount: 14250.0,
    currency: 'USD',
    status: 'paid',
    issueDate: '2026-02-01',
    dueDate: '2026-02-15',
    paidAt: '2026-02-14T09:12:00Z',
    customerName: 'Enterprise Client Holdings',
    customerEmail: 'ap@clientholdings.com',
    items: [
      { description: 'Core Platform Base Tier (Enterprise)', quantity: 1, unitPrice: 10000.0, amount: 10000.0 },
      { description: 'Dedicated Tenant Partition & Isolation', quantity: 1, unitPrice: 2500.0, amount: 2500.0 },
      { description: 'High Availability Replica Stream (us-east-1)', quantity: 1, unitPrice: 1750.0, amount: 1750.0 },
    ],
  },
  {
    id: 'inv_01HGM84A1B2C3D4',
    tenantId: 'ten_01HGBX92M4P19',
    tenantName: 'Hyperion Analytics',
    number: 'INV-2026-0040',
    amount: 3200.0,
    currency: 'USD',
    status: 'paid',
    issueDate: '2026-02-01',
    dueDate: '2026-02-15',
    paidAt: '2026-02-11T14:40:00Z',
    customerName: 'Fintech Labs International',
    customerEmail: 'billing@fintechlabs.io',
    items: [
      { description: 'Analytics Engine Base Fee', quantity: 1, unitPrice: 2000.0, amount: 2000.0 },
      { description: 'Compute Overage (600k ops @ $0.002)', quantity: 600000, unitPrice: 0.002, amount: 1200.0 },
    ],
  },
  {
    id: 'inv_01HGM77Z0A1B2C3',
    tenantId: 'ten_01HGC011Q8R33',
    tenantName: 'Lumina Health Systems',
    number: 'INV-2026-0039',
    amount: 8750.5,
    currency: 'USD',
    status: 'open',
    issueDate: '2026-02-10',
    dueDate: '2026-02-24',
    customerName: 'Regional Healthcare Network',
    customerEmail: 'ap@regionalhospital.org',
    items: [
      { description: 'HIPAA Compliant Ingestion Endpoint', quantity: 1, unitPrice: 5000.0, amount: 5000.0 },
      { description: 'Audit Log Immutable Retention (1 yr)', quantity: 1, unitPrice: 3750.5, amount: 3750.5 },
    ],
  },
  {
    id: 'inv_01HGM66Y9Z0A1B2',
    tenantId: 'ten_01HGC288X9Y14',
    tenantName: 'Nexus Freight & Logistics',
    number: 'INV-2026-0038',
    amount: 6200.0,
    currency: 'USD',
    status: 'open',
    issueDate: '2026-02-12',
    dueDate: '2026-02-26',
    customerName: 'Freightline Logistics LLC',
    customerEmail: 'settlements@freightline.com',
    items: [
      { description: 'Logistics Fleet Telemetry Engine', quantity: 1, unitPrice: 4500.0, amount: 4500.0 },
      { description: 'Real-time GPS Edge Sink Connectors', quantity: 17, unitPrice: 100.0, amount: 1700.0 },
    ],
  },
  {
    id: 'inv_01HGM55X8Y9Z0A1',
    tenantId: 'ten_01HGC499B7C38',
    tenantName: 'Strata Financial Tech',
    number: 'INV-2026-0037',
    amount: 4100.0,
    currency: 'USD',
    status: 'past_due',
    issueDate: '2026-01-15',
    dueDate: '2026-01-29',
    customerName: 'Strata Custody Group',
    customerEmail: 'compliance@stratafin.io',
    items: [
      { description: 'Multi-Tenant Custody Sync', quantity: 1, unitPrice: 4100.0, amount: 4100.0 },
    ],
  },
];

export const MOCK_VOLUME_7D: VolumeDataPoint[] = [
  {
    "date": "Feb 11",
    "volume": 94500,
    "count": 740,
    "succeeded": 736,
    "failed": 4
  },
  {
    "date": "Feb 12",
    "volume": 118200,
    "count": 890,
    "succeeded": 885,
    "failed": 5
  },
  {
    "date": "Feb 13",
    "volume": 104000,
    "count": 820,
    "succeeded": 814,
    "failed": 6
  },
  {
    "date": "Feb 14",
    "volume": 76000,
    "count": 610,
    "succeeded": 608,
    "failed": 2
  },
  {
    "date": "Feb 15",
    "volume": 69500,
    "count": 540,
    "succeeded": 538,
    "failed": 2
  },
  {
    "date": "Feb 16",
    "volume": 132400,
    "count": 1040,
    "succeeded": 1032,
    "failed": 8
  },
  {
    "date": "Feb 17",
    "volume": 148900,
    "count": 1150,
    "succeeded": 1143,
    "failed": 7
  }
];

export const MOCK_VOLUME_30D: VolumeDataPoint[] = [
  {
    "date": "Jan 19",
    "volume": 73200,
    "count": 637,
    "succeeded": 633,
    "failed": 4
  },
  {
    "date": "Jan 20",
    "volume": 96800,
    "count": 842,
    "succeeded": 837,
    "failed": 5
  },
  {
    "date": "Jan 21",
    "volume": 109300,
    "count": 950,
    "succeeded": 945,
    "failed": 5
  },
  {
    "date": "Jan 22",
    "volume": 104900,
    "count": 912,
    "succeeded": 907,
    "failed": 5
  },
  {
    "date": "Jan 23",
    "volume": 85500,
    "count": 743,
    "succeeded": 739,
    "failed": 4
  },
  {
    "date": "Jan 24",
    "volume": 60400,
    "count": 525,
    "succeeded": 522,
    "failed": 3
  },
  {
    "date": "Jan 25",
    "volume": 41300,
    "count": 359,
    "succeeded": 357,
    "failed": 2
  },
  {
    "date": "Jan 26",
    "volume": 37300,
    "count": 324,
    "succeeded": 322,
    "failed": 2
  },
  {
    "date": "Jan 27",
    "volume": 50100,
    "count": 436,
    "succeeded": 434,
    "failed": 2
  },
  {
    "date": "Jan 28",
    "volume": 73900,
    "count": 643,
    "succeeded": 639,
    "failed": 4
  },
  {
    "date": "Jan 29",
    "volume": 97300,
    "count": 846,
    "succeeded": 841,
    "failed": 5
  },
  {
    "date": "Jan 30",
    "volume": 109400,
    "count": 951,
    "succeeded": 946,
    "failed": 5
  },
  {
    "date": "Jan 31",
    "volume": 104500,
    "count": 909,
    "succeeded": 904,
    "failed": 5
  },
  {
    "date": "Feb 01",
    "volume": 84900,
    "count": 738,
    "succeeded": 734,
    "failed": 4
  },
  {
    "date": "Feb 02",
    "volume": 59800,
    "count": 520,
    "succeeded": 517,
    "failed": 3
  },
  {
    "date": "Feb 03",
    "volume": 41000,
    "count": 357,
    "succeeded": 355,
    "failed": 2
  },
  {
    "date": "Feb 04",
    "volume": 37400,
    "count": 325,
    "succeeded": 323,
    "failed": 2
  },
  {
    "date": "Feb 05",
    "volume": 50600,
    "count": 440,
    "succeeded": 438,
    "failed": 2
  },
  {
    "date": "Feb 06",
    "volume": 74500,
    "count": 648,
    "succeeded": 644,
    "failed": 4
  },
  {
    "date": "Feb 07",
    "volume": 97800,
    "count": 850,
    "succeeded": 845,
    "failed": 5
  },
  {
    "date": "Feb 08",
    "volume": 109500,
    "count": 952,
    "succeeded": 947,
    "failed": 5
  },
  {
    "date": "Feb 09",
    "volume": 104200,
    "count": 906,
    "succeeded": 901,
    "failed": 5
  },
  {
    "date": "Feb 10",
    "volume": 402050,
    "count": 4358,
    "succeeded": 4333,
    "failed": 25
  },
  {
    "date": "Feb 11",
    "volume": 94500,
    "count": 740,
    "succeeded": 736,
    "failed": 4
  },
  {
    "date": "Feb 12",
    "volume": 118200,
    "count": 890,
    "succeeded": 885,
    "failed": 5
  },
  {
    "date": "Feb 13",
    "volume": 104000,
    "count": 820,
    "succeeded": 814,
    "failed": 6
  },
  {
    "date": "Feb 14",
    "volume": 76000,
    "count": 610,
    "succeeded": 608,
    "failed": 2
  },
  {
    "date": "Feb 15",
    "volume": 69500,
    "count": 540,
    "succeeded": 538,
    "failed": 2
  },
  {
    "date": "Feb 16",
    "volume": 132400,
    "count": 1040,
    "succeeded": 1032,
    "failed": 8
  },
  {
    "date": "Feb 17",
    "volume": 148900,
    "count": 1150,
    "succeeded": 1143,
    "failed": 7
  }
];

export const MOCK_VOLUME_90D: VolumeDataPoint[] = [
  {
    "date": "Nov 24",
    "volume": 540200,
    "count": 4720,
    "succeeded": 4693,
    "failed": 27
  },
  {
    "date": "Dec 01",
    "volume": 582100,
    "count": 5080,
    "succeeded": 5051,
    "failed": 29
  },
  {
    "date": "Dec 08",
    "volume": 615400,
    "count": 5370,
    "succeeded": 5340,
    "failed": 30
  },
  {
    "date": "Dec 15",
    "volume": 648000,
    "count": 5660,
    "succeeded": 5628,
    "failed": 32
  },
  {
    "date": "Dec 22",
    "volume": 490500,
    "count": 4280,
    "succeeded": 4256,
    "failed": 24
  },
  {
    "date": "Dec 29",
    "volume": 432000,
    "count": 3770,
    "succeeded": 3749,
    "failed": 21
  },
  {
    "date": "Jan 05",
    "volume": 620400,
    "count": 5410,
    "succeeded": 5380,
    "failed": 30
  },
  {
    "date": "Jan 12",
    "volume": 685300,
    "count": 5980,
    "succeeded": 5946,
    "failed": 34
  },
  {
    "date": "Jan 19",
    "volume": 712000,
    "count": 6210,
    "succeeded": 6175,
    "failed": 35
  },
  {
    "date": "Jan 26",
    "volume": 735200,
    "count": 6420,
    "succeeded": 6384,
    "failed": 36
  },
  {
    "date": "Feb 02",
    "volume": 768000,
    "count": 6700,
    "succeeded": 6662,
    "failed": 38
  },
  {
    "date": "Feb 09",
    "volume": 790000,
    "count": 6900,
    "succeeded": 6861,
    "failed": 39
  },
  {
    "date": "Feb 16",
    "volume": 793500,
    "count": 6930,
    "succeeded": 6891,
    "failed": 39
  }
];

export const MOCK_VOLUME_HISTORY: VolumeDataPoint[] = MOCK_VOLUME_7D;

export const MOCK_SYSTEM_EVENTS: SystemEvent[] = [
  {
    id: 'evt_01',
    timestamp: '2026-02-17T05:30:00Z',
    type: 'provisioning',
    message: '[Demo Simulation] Simulated replica set sync event for tenant lumina-health',
    status: 'success',
    tenantId: 'ten_01HGC011Q8R33',
  },
  {
    id: 'evt_02',
    timestamp: '2026-02-17T04:58:22Z',
    type: 'ledger',
    message: '[Demo Simulation] Simulated failure (insufficient_funds): tx_01HGN69L9N5W7X8J1',
    status: 'warning',
    tenantId: 'ten_01HGC155T2W90',
  },
  {
    id: 'evt_03',
    timestamp: '2026-02-17T03:15:10Z',
    type: 'security',
    message: '[Architecture Target] JWT RS256 verification specification (Pending backend workstream)',
    status: 'info',
  },
  {
    id: 'evt_04',
    timestamp: '2026-02-17T01:00:00Z',
    type: 'system',
    message: '[Demo Model] Invariant balance check passed on mock dataset ($0.00 variance)',
    status: 'success',
  },
];

