import { z } from 'zod'
import xss from 'xss'

/** Wrap xss so Zod transform only receives the string value. */
const sanitize = (value: string) => xss(value)

/** Optional NIK: empty → null; otherwise exactly 16 digits. */
const nikField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v == null) return null;
    const digits = String(v).replace(/\D/g, "");
    return digits.length === 0 ? null : digits;
  })
  .refine((v) => v === null || /^\d{16}$/.test(v), {
    message: "NIK harus 16 digit angka",
  });

/**
 * Optional phone: empty → null.
 * Allows leading +, spaces/dashes stripped; keeps digits (and single leading +).
 * Length: 8–15 digits (common mobile range, incl. country code without +).
 */
const phoneField = z
  .union([z.string(), z.null(), z.undefined()])
  .transform((v) => {
    if (v == null) return null;
    let s = String(v).trim();
    if (!s) return null;
    const hasPlus = s.startsWith("+");
    const digits = s.replace(/\D/g, "");
    if (!digits) return null;
    return hasPlus ? `+${digits}` : digits;
  })
  .refine((v) => {
    if (v === null) return true;
    const digits = v.replace(/\D/g, "");
    return digits.length >= 8 && digits.length <= 15;
  }, {
    message: "Nomor telepon harus 8–15 digit (boleh diawali +)",
  });

const defaultSimpananPokokEnv = process.env.DEFAULT_SIMPANAN_POKOK || process.env.VITE_DEFAULT_SIMPANAN_POKOK;
const defaultSimpananPokok = defaultSimpananPokokEnv ? Number(defaultSimpananPokokEnv) : 0;

export const memberSchema = z.object({
  name: z.string().min(1, "Name is required").transform(sanitize),
  role: z
    .string()
    .transform((val) => {
      const lower = String(val || "").trim().toLowerCase();
      if (lower === "ketua") return "Ketua";
      if (lower === "bendahara") return "Bendahara";
      if (lower === "sekretaris") return "Sekretaris";
      return "Anggota";
    }),
  status: z
    .string()
    .transform((val) => {
      const lower = String(val || "").trim().toLowerCase();
      return lower === "pasif" ? "Pasif" : "Aktif";
    }),
  joinDate: z.string().min(1, "Join date is required").transform(sanitize),
  nik: nikField.optional().default(null),
  phone: phoneField.optional().default(null),
  simpananPokok: z.number().nonnegative().default(Number.isFinite(defaultSimpananPokok) ? defaultSimpananPokok : 0),
  simpananWajib: z.number().nonnegative().default(0),
  simpananSukarela: z.number().nonnegative().default(0),
  totalSavings: z.number().nonnegative().optional(),
})

/**
 * Create member: base fields + optional portal credentials.
 * - email alone → can use Google SSO later
 * - email + password → full portal login
 * - password without email → rejected
 */
export const memberCreateSchema = memberSchema
  .extend({
    email: z
      .union([z.string(), z.null(), z.undefined()])
      .transform((v) => {
        if (v == null) return null;
        const t = String(v).trim().toLowerCase();
        return t.length === 0 ? null : t;
      })
      .refine((v) => v === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), {
        message: "Format email tidak valid",
      })
      .optional()
      .default(null),
    password: z
      .union([z.string(), z.null(), z.undefined()])
      .transform((v) => {
        if (v == null) return null;
        const t = String(v);
        return t.length === 0 ? null : t;
      })
      .refine((v) => v === null || v.length >= 8, {
        message: "Password minimal 8 karakter",
      })
      .optional()
      .default(null),
  })
  .refine((v) => !(v.password && !v.email), {
    message: "Email portal wajib diisi jika password diisi",
    path: ["email"],
  });

/** Admin sets portal login for a member (email + optional new password). */
export const memberPortalAccessSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email("Format email tidak valid")
      .optional()
      .or(z.literal("")),
    password: z
      .string()
      .min(8, "Password minimal 8 karakter")
      .optional()
      .or(z.literal("")),
  })
  .refine((v) => !!(v.email && v.email.length > 0) || !!(v.password && v.password.length > 0), {
    message: "Isi email dan/atau password portal",
  })

// Strict transaction types for savings operations
export const SAVINGS_TRANSACTION_TYPES = [
  'setor_pokok',
  'setor_wajib',
  'setor_sukarela',
  'tarik_pokok',
  'tarik_wajib',
  'tarik_sukarela'
] as const;

export type SavingsTransactionType = typeof SAVINGS_TRANSACTION_TYPES[number];

export const savingsSchema = z.object({
  additionalSavings: z.union([
    z.number(),
    z.string().regex(/^-?\d+$/).transform(val => parseInt(val, 10))
  ]),
  savingsType: z.enum(["pokok", "wajib", "sukarela"]).default("sukarela"),
  /** Optional backdated transaction date (YYYY-MM-DD). Defaults to now when omitted. */
  transactionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  paymentSourceAccountId: z.string().trim().min(1).optional().nullable(),
})

export const batchSavingsImportItemSchema = z.object({
  memberId: z.string().optional(),
  nik: z.string().optional(),
  savingsType: z.enum(["pokok", "wajib", "sukarela"]).default("pokok"),
  amount: z.number().positive("Nominal setoran harus lebih dari 0"),
  transactionDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
}).refine((v) => !!v.memberId || !!v.nik, {
  message: "memberId atau nik wajib diisi",
});

export const batchSavingsImportSchema = z.object({
  items: z.array(batchSavingsImportItemSchema).min(1, "Minimal 1 data simpanan untuk diimport"),
});

// Schema for transaction type validation
export const transactionTypeSchema = z.enum(SAVINGS_TRANSACTION_TYPES);

/** Operating expense categories for cooperative cash outflows */
export const EXPENSE_CATEGORIES = [
  'notaris',
  'atk',
  'sewa',
  'utilitas',
  'gaji',
  'transport',
  'pajak',
  'lainnya',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const expenseSchema = z.object({
  expenseDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  category: z.enum(EXPENSE_CATEGORIES),
  description: z.string().min(1, "Keterangan wajib diisi").max(500).transform(sanitize),
  amount: z.number().int().positive("Nominal harus lebih dari 0"),
  paymentMethod: z.enum(["Transfer", "Cash", "Debit"]).default("Transfer"),
})

export const expenseUpdateSchema = z
  .object({
    expenseDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
      .optional(),
    category: z.enum(EXPENSE_CATEGORIES).optional(),
    description: z.string().min(1).max(500).transform(sanitize).optional(),
    amount: z.number().int().positive().optional(),
    paymentMethod: z.enum(["Transfer", "Cash", "Debit"]).optional(),
  })
  .refine(
    (v) =>
      v.expenseDate != null ||
      v.category != null ||
      v.description != null ||
      v.amount != null ||
      v.paymentMethod != null,
    { message: "Minimal satu field harus diisi" }
  )

export const loanSchema = z.object({
  memberId: z.string().min(1, "Member ID is required").transform(sanitize),
  name: z.string().min(1, "Name is required").transform(sanitize),
  amount: z.number().positive(),
  tenor: z.number().positive(),
  purpose: z.string().min(1, "Purpose is required").transform(sanitize),
  status: z.enum(["Menunggu", "Disetujui", "Ditolak", "Lunas"]).default("Menunggu"),
  /** Optional backdated loan date (YYYY-MM-DD). Defaults to now when omitted. */
  loanDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  attachmentUrl: z.string().optional().nullable(),
  attachmentName: z.string().optional().nullable(),
})

export const loanStatusSchema = z.object({
  status: z.enum(["Menunggu", "Menunggu Pencairan", "Disetujui", "Ditolak", "Lunas"]),
  /**
   * Optional disbursement / approval calendar date (YYYY-MM-DD).
   * When approving historical loans, set this so cashflow pencairan uses the past date
   * instead of the moment the approve button is clicked.
   */
  approvedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  /**
   * Optional per-loan admin fee / interest rate (% p.a.) used to build installment schedule.
   * When omitted on approve, falls back to settings.bungaPinjaman.
   */
  interestRate: z.number().min(0).max(100).optional(),
  /**
   * Optional source cash/bank account UUID for disbursement auto-journal.
   * Defaults to Bank Mandiri (11102) if omitted.
   */
  paymentSourceAccountId: z.string().uuid("Akun kas/bank tidak valid").optional(),
  /**
   * Optional first installment due date (YYYY-MM-DD).
   * If this date falls on the last day of the month, all subsequent installments
   * will automatically fall on the end of each subsequent month.
   * Otherwise, subsequent installments will fall on the same day of each subsequent month.
   */
  firstInstallmentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  /**
   * Optional rejection reason when status is 'Ditolak'.
   */
  rejectionReason: z.string().max(1000).optional().nullable(),
  /**
   * Optional approval notes when status transitions to 'Menunggu Pencairan'.
   */
  approvalNotes: z.string().max(1000).transform(sanitize).optional().nullable(),
})

export const paymentSchema = z.object({
  amount: z.number().positive(),
  method: z.string().min(1).transform(sanitize),
  /** Optional backdated payment date (YYYY-MM-DD). Defaults to now when omitted. */
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
})

export const earlySettlementSchema = z.object({
  paymentDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional(),
  method: z.string().min(1).default("Transfer").transform(sanitize),
  paymentSourceAccountId: z.string().optional().nullable(),
  notes: z.string().max(500).optional().nullable(),
  waiveCurrentInterest: z.boolean().optional().default(false),
})

export const paymentUpdateSchema = z
  .object({
    amount: z.number().positive().optional(),
    method: z.string().min(1).transform(sanitize).optional(),
    paymentDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
      .optional(),
  })
  .refine((v) => v.amount != null || v.method != null || v.paymentDate != null, {
    message: "Minimal satu field harus diisi (amount, method, atau paymentDate)",
  })

export const loanDisbursementDateSchema = z.object({
  disbursementDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
})

/** Regenerate installment schedule with optional new admin-fee rate (% p.a.). */
export const loanScheduleRegenerateSchema = z.object({
  interestRate: z.number().min(0).max(100),
})

/** Replace full installment schedule (manual edit). */
export const loanScheduleReplaceSchema = z.object({
  rows: z
    .array(
      z.object({
        installmentNo: z.number().int().positive(),
        dueDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
        principalAmount: z.number().int().nonnegative(),
        interestAmount: z.number().int().nonnegative(),
      })
    )
    .min(1, "Minimal satu baris jadwal"),
})

export const loanPayrollSettleSchema = z.object({
  periodMonth: z.string().regex(/^\d{4}-\d{2}$/, "Format periode harus YYYY-MM"),
  targetAccountId: z.string().uuid("Akun kas/bank pelunasan tidak valid").optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal transaksi harus YYYY-MM-DD").optional(),
});
export type LoanPayrollSettleInput = z.infer<typeof loanPayrollSettleSchema>;

export const savingsPayrollWajibSettleSchema = z.object({
  periodMonth: z.string().regex(/^\d{4}-\d{2}$/, "Format periode harus YYYY-MM"),
  targetAccountId: z.string().uuid("Akun kas/bank tidak valid").optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal transaksi harus YYYY-MM-DD").optional(),
  amountPerMember: z.number().int().positive("Nominal simpanan wajib per anggota harus positif").optional(),
});
export type SavingsPayrollWajibSettleInput = z.infer<typeof savingsPayrollWajibSettleSchema>;

// Common passwords blocklist (top 100 most common)
const COMMON_PASSWORDS = [
  'password', '123456789', 'qwerty123', 'admin123', 'letmein1',
  'welcome', 'monkey', 'dragon', 'master', 'abc123',
  'password1', '12345678', '00000000', 'iloveyou', 'sunshine',
  'princess', 'football', 'shadow', 'superman', 'michael',
  'login', 'starwars', 'trustno1', 'mustang', 'access',
  'hello', 'charlie', 'donald', 'baseball', 'qwerty',
  'batman', 'test', 'pass', 'guest', 'changeme'
];

// Password complexity regex: min 12 chars, at least one uppercase, one lowercase, one digit
// Uses \S (non-whitespace) to allow all common special characters (!@#$%^&*()_+-=[]{}|;':",./<>?)
const STRONG_PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)\S{12,}$/;

export const loginSchema = z.object({
  email: z.string().email("Invalid email format"),
  password: z.string().min(1, "Password is required"),
})

export const ALLOWED_SETTINGS_KEYS = [
  'koperasiName',
  'alamat',
  'telepon',
  'email',
  'bungaPinjaman',
  'bungaSimpanan',
  'denda',
  'viewReports',
  'viewMemberShu',
  'selfRegister',
  'ssoAutoRegister',
  'coopBankName',
  'coopBankAccountNumber',
  'coopBankAccountName',
  'waNotificationEnabled',
  'waWebhookUrl',
  'waWebhookToken',
  'waNotificationTarget',
  'shu_cadangan_pct',
  'shu_anggota_pct',
  'shu_pengurus_pct',
  'shu_sosial_pct',
  'shu_pembangunan_pct',
  'shu_jasa_simpanan_pct',
  'shu_jasa_pinjaman_pct',
  'shu_include_inactive_members',
  'earlySettlementPenaltyPct',
];

export const shuConfigSchema = z.object({
  cadanganPct: z.number().min(0).max(100),
  anggotaPct: z.number().min(0).max(100),
  pengurusPct: z.number().min(0).max(100),
  sosialPct: z.number().min(0).max(100),
  pembangunanPct: z.number().min(0).max(100),
  jasaSimpananPct: z.number().min(0).max(100),
  jasaPinjamanPct: z.number().min(0).max(100),
  includeInactiveMembers: z.boolean().optional().default(true),
}).refine(
  data => Math.abs((data.cadanganPct + data.anggotaPct + data.pengurusPct + data.sosialPct + data.pembangunanPct) - 100) < 0.01,
  { message: "Total distribusi SHU (Anggota + Cadangan + Pengurus + Sosial + Pembangunan) harus tepat 100%" }
).refine(
  data => Math.abs((data.jasaSimpananPct + data.jasaPinjamanPct) - 100) < 0.01,
  { message: "Total porsi jasa anggota (Simpanan + Pinjaman) harus tepat 100%" }
);

export const settingsSchema = z.record(
  z.string().refine(key => ALLOWED_SETTINGS_KEYS.includes(key), { message: "Invalid setting key" }),
  z.union([z.string().transform(sanitize), z.boolean(), z.number()])
)

export const adminCreationSchema = z.object({
  email: z.string().email("Format email tidak valid"),
  password: z.string()
    .min(12, "Password minimal 12 karakter")
    .regex(STRONG_PASSWORD_REGEX, "Password harus mengandung huruf besar, huruf kecil, dan angka")
    .refine(password => !COMMON_PASSWORDS.includes(password.toLowerCase()), {
      message: "Password terlalu umum"
    })
    .optional()
    .or(z.literal("")) // Allow empty for Google SSO auto-register
  ,
  role: z.enum(["viewer", "admin", "superadmin"]),
  name: z.string().min(1, "Nama wajib diisi").transform(sanitize).optional(),
})

export const adminUpdateSchema = z.object({
  role: z.enum(["viewer", "admin", "superadmin"]),
})

// ---------------------------------------------------------------------------
// Batch Member Import (CSV)
// ---------------------------------------------------------------------------

export const batchMemberImportItemSchema = z.object({
  nik: z.string().optional().nullable(),
  name: z.string().min(1, "Nama wajib diisi"),
  email: z.string().email("Format email tidak valid").optional().nullable().or(z.literal("")),
  phone: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  joinDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional()
    .nullable(),
  simpananPokok: z.number().min(0).default(0),
  simpananWajib: z.number().min(0).default(0),
  simpananSukarela: z.number().min(0).default(0),
});

export const batchMemberImportSchema = z.object({
  items: z
    .array(batchMemberImportItemSchema)
    .min(1, "Minimal 1 data anggota untuk diimport"),
});

export type BatchMemberImportItem = z.infer<typeof batchMemberImportItemSchema>;

// ---------------------------------------------------------------------------
// Batch Loan Import (CSV)
// ---------------------------------------------------------------------------

export const batchLoanImportItemSchema = z.object({
  nik: z.string().min(1, "NIK wajib diisi"),
  loan_id: z.string().optional().nullable(),
  nama_pinjaman: z.string().min(1, "Nama pinjaman wajib diisi"),
  jumlah: z.number().positive("Jumlah pinjaman harus lebih dari 0"),
  tenor: z.number().int().positive("Tenor harus lebih dari 0 bulan"),
  tujuan: z.string().min(1, "Tujuan pinjaman wajib diisi"),
  tanggal_pinjaman: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional()
    .nullable(),
  bunga: z.number().min(0).optional().nullable(),
});

export const batchLoanImportSchema = z.object({
  items: z
    .array(batchLoanImportItemSchema)
    .min(1, "Minimal 1 data pinjaman untuk diimport"),
});

export type BatchLoanImportItem = z.infer<typeof batchLoanImportItemSchema>;

// ---------------------------------------------------------------------------
// Batch Payment Import / Angsuran (CSV)
// ---------------------------------------------------------------------------

export const batchPaymentImportItemSchema = z.object({
  nik: z.string().min(1, "NIK wajib diisi"),
  loan_id: z.string().optional().nullable(), // Explicit if member has multiple active loans
  jumlah: z.number().positive("Jumlah angsuran harus lebih dari 0"),
  metode: z.enum(["Transfer", "Cash", "Debit"]).default("Transfer"),
  tanggal: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
    .optional()
    .nullable(),
});

export const batchPaymentImportSchema = z.object({
  items: z
    .array(batchPaymentImportItemSchema)
    .min(1, "Minimal 1 data angsuran untuk diimport"),
});

export type BatchPaymentImportItem = z.infer<typeof batchPaymentImportItemSchema>;

// ---------------------------------------------------------------------------
// Batch Schedule Import / Jadwal Angsuran (CSV)
// ---------------------------------------------------------------------------

export const batchScheduleImportItemSchema = z.object({
  loan_id: z.string().min(1, "ID Pinjaman wajib diisi"),
  cicilan_ke: z.number().int().positive("Cicilan ke harus lebih dari 0"),
  tanggal_jatuh_tempo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD"),
  pokok: z.number().min(0, "Pokok tidak boleh negatif"),
  bunga: z.number().min(0, "Bunga tidak boleh negatif"),
});

export const batchScheduleImportSchema = z.object({
  items: z
    .array(batchScheduleImportItemSchema)
    .min(1, "Minimal 1 baris jadwal untuk diimport"),
});

export type BatchScheduleImportItem = z.infer<typeof batchScheduleImportItemSchema>;

// ---------------------------------------------------------------------------
// Earned Wage Access (EWA) Schemas
// ---------------------------------------------------------------------------

export const ewaEmployeeSchema = z.object({
  nip: z.string().min(1, "NIP wajib diisi").transform(sanitize),
  nik: z.string().optional().nullable(),
  name: z.string().min(1, "Nama karyawan wajib diisi").transform(sanitize),
  email: z.string().email("Format email tidak valid").transform((v) => v.trim().toLowerCase()),
  phone: z.string().optional().nullable(),
  department: z.string().optional().nullable(),
  position: z.string().optional().nullable(),
  baseSalary: z.number().positive("Gaji pokok harus lebih dari 0"),
  memberId: z.string().optional().nullable(),
  isMember: z.boolean().default(false),
  bankName: z.string().optional().nullable(),
  bankAccountNumber: z.string().optional().nullable(),
  bankAccountName: z.string().optional().nullable(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
});

export const batchEwaEmployeeImportItemSchema = z.object({
  nip: z.string().min(1, "NIP wajib diisi"),
  nik: z.string().optional().nullable(),
  name: z.string().min(1, "Nama wajib diisi"),
  email: z.string().email("Format email tidak valid"),
  phone: z.string().optional().nullable(),
  department: z.string().optional().nullable(),
  position: z.string().optional().nullable(),
  baseSalary: z.number().min(0, "Gaji pokok tidak boleh negatif"),
  bankName: z.string().optional().nullable(),
  bankAccountNumber: z.string().optional().nullable(),
  bankAccountName: z.string().optional().nullable(),
  contractEndDate: z.string().optional().nullable(),
});

export const batchEwaEmployeeImportSchema = z.object({
  items: z.array(batchEwaEmployeeImportItemSchema).min(1, "Minimal 1 data karyawan"),
});

export const ewaRequestCreateSchema = z.object({
  amount: z.number().positive("Nominal penarikan harus lebih dari 0"),
  destinationBank: z.string().min(1, "Bank tujuan wajib diisi").optional(),
  destinationAccount: z.string().min(1, "Nomor rekening wajib diisi").optional(),
  destinationName: z.string().min(1, "Nama pemilik rekening wajib diisi").optional(),
});

export const ewaDisburseSchema = z.object({
  paymentSourceAccountId: z.string().uuid("Akun kas/bank tidak valid").optional(),
});

export const ewaRejectSchema = z.object({
  reason: z.string().min(1, "Alasan penolakan wajib diisi"),
});

export const ewaPayrollSettleSchema = z.object({
  periodMonth: z.string().regex(/^\d{4}-\d{2}$/, "Format periode harus YYYY-MM"),
  targetAccountId: z.string().uuid("Akun kas/bank pelunasan tidak valid").optional(),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal transaksi harus YYYY-MM-DD").optional(),
});

export const ewaFeeTierItemSchema = z.object({
  id: z.string().optional(),
  minAmount: z.number().min(0, "Batas bawah tidak boleh negatif"),
  maxAmount: z.number().positive("Batas atas harus positif").nullable().optional(),
  memberFee: z.number().min(0, "Biaya admin anggota tidak boleh negatif"),
  nonMemberFee: z.number().min(0, "Biaya admin non-anggota tidak boleh negatif"),
  tierOrder: z.number().int().optional(),
});

export const saveEwaFeeTiersSchema = z.object({
  tiers: z.array(ewaFeeTierItemSchema).min(1, "Minimal harus ada satu rentang tarif"),
});

export const savingsWithdrawalCreateSchema = z.object({
  amount: z.number().int().positive("Nominal penarikan harus lebih dari 0"),
  destinationBank: z.string().min(1, "Bank tujuan harus diisi").transform(sanitize),
  destinationAccount: z.string().min(1, "Nomor rekening tujuan harus diisi").transform(sanitize),
  destinationName: z.string().min(1, "Nama pemilik rekening harus diisi").transform(sanitize),
  notes: z.string().transform(sanitize).optional().nullable(),
});

export const savingsWithdrawalApproveSchema = z.object({
  paymentSourceAccountId: z.string().optional().nullable(),
  notes: z.string().transform(sanitize).optional().nullable(),
});

export const savingsWithdrawalRejectSchema = z.object({
  rejectionReason: z.string().min(1, "Alasan penolakan wajib diisi").transform(sanitize),
});

export const savingsDepositCreateSchema = z.object({
  savingsType: z.enum(['pokok', 'wajib', 'sukarela'], {
    message: "Jenis simpanan harus pokok, wajib, atau sukarela",
  }),
  amount: z.number().int().positive("Nominal setoran harus lebih dari 0"),
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Format tanggal transfer tidak valid (YYYY-MM-DD)").transform(sanitize),
  senderBank: z.string().transform(sanitize).optional().nullable(),
  senderAccount: z.string().transform(sanitize).optional().nullable(),
  senderName: z.string().transform(sanitize).optional().nullable(),
  proofUrl: z.string().transform(sanitize).optional().nullable(),
  proofName: z.string().transform(sanitize).optional().nullable(),
  notes: z.string().transform(sanitize).optional().nullable(),
});

export const savingsDepositUpdateSchema = z.object({
  savingsType: z.enum(['pokok', 'wajib', 'sukarela'], {
    message: "Jenis simpanan harus pokok, wajib, atau sukarela",
  }).optional(),
  amount: z.number().int().positive("Nominal setoran harus lebih dari 0").optional(),
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Format tanggal transfer tidak valid (YYYY-MM-DD)").transform(sanitize).optional(),
  senderBank: z.string().transform(sanitize).optional().nullable(),
  senderAccount: z.string().transform(sanitize).optional().nullable(),
  senderName: z.string().transform(sanitize).optional().nullable(),
  proofUrl: z.string().transform(sanitize).optional().nullable(),
  proofName: z.string().transform(sanitize).optional().nullable(),
  notes: z.string().transform(sanitize).optional().nullable(),
});

export const savingsDepositApproveSchema = z.object({
  paymentTargetAccountId: z.string().optional().nullable(),
  notes: z.string().transform(sanitize).optional().nullable(),
  savingsType: z.enum(['pokok', 'wajib', 'sukarela']).optional(),
});

export const savingsDepositRejectSchema = z.object({
  rejectionReason: z.string().min(1, "Alasan penolakan wajib diisi").transform(sanitize),
});

export const earlySettlementRequestCreateSchema = z.object({
  transferDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Format tanggal transfer tidak valid (YYYY-MM-DD)").transform(sanitize),
  senderBank: z.string().transform(sanitize).optional().nullable(),
  senderAccount: z.string().transform(sanitize).optional().nullable(),
  senderName: z.string().transform(sanitize).optional().nullable(),
  proofUrl: z.string().transform(sanitize).optional().nullable(),
  proofName: z.string().transform(sanitize).optional().nullable(),
  notes: z.string().transform(sanitize).optional().nullable(),
});

export const earlySettlementRequestApproveSchema = z.object({
  paymentTargetAccountId: z.string().optional().nullable(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/, "Format tanggal tidak valid (YYYY-MM-DD)").transform(sanitize).optional(),
  notes: z.string().transform(sanitize).optional().nullable(),
  waiveCurrentInterest: z.boolean().optional().default(false),
});

export const earlySettlementRequestRejectSchema = z.object({
  rejectionReason: z.string().min(1, "Alasan penolakan wajib diisi").transform(sanitize),
});

export const promoteEmployeesSchema = z.object({
  items: z
    .array(
      z.object({
        employeeId: z.union([z.string().min(1), z.number().int().positive()]).transform(String),
        nik: z.string().transform(sanitize).optional().nullable(),
      })
    )
    .min(1, "Pilih minimal satu karyawan")
    .max(100, "Maksimal 100 karyawan per proses"),
  joinDate: z.string().min(1, "Tanggal bergabung wajib diisi").transform(sanitize).optional(),
  simpananPokok: z.coerce.number().min(0, "Simpanan pokok tidak boleh negatif").default(0),
  simpananWajib: z.coerce.number().min(0, "Simpanan wajib tidak boleh negatif").default(0),
  simpananSukarela: z.coerce.number().min(0, "Simpanan sukarela tidak boleh negatif").default(0),
  reactivatePassive: z.boolean().default(true),
});

// ---------------------------------------------------------------------------
// Feedback & Bug Reports
// ---------------------------------------------------------------------------

export const createFeedbackSchema = z.object({
  type: z.enum(['bug', 'feature', 'general'], {
    message: "Tipe masukan harus bug, feature, atau general",
  }),
  title: z.string().max(200, "Judul maksimal 200 karakter").transform(sanitize).optional().nullable(),
  description: z.string().min(5, "Deskripsi minimal 5 karakter").max(5000, "Deskripsi maksimal 5000 karakter").transform(sanitize),
  screenshot: z.string().optional().nullable(),
  pageUrl: z.string().max(1000).transform(sanitize).optional().nullable(),
  userAgent: z.string().max(500).transform(sanitize).optional().nullable(),
  screenResolution: z.string().max(50).transform(sanitize).optional().nullable(),
  userName: z.string().max(100).transform(sanitize).optional().nullable(),
  userEmail: z.string().email("Format email tidak valid").optional().nullable().or(z.literal("")),
});

export const updateFeedbackStatusSchema = z.object({
  status: z.enum(['open', 'in_review', 'resolved', 'closed'], {
    message: "Status harus open, in_review, resolved, atau closed",
  }),
  adminNotes: z.string().max(2000).transform(sanitize).optional().nullable(),
});

export const legalDocumentCategorySchema = z.enum(['legalitas', 'ad_art', 'sop']);
export const legalDocumentSubTypeSchema = z.enum([
  'akta_pendirian',
  'akta_perubahan',
  'sk_pengesahan',
  'npwp',
  'nib',
  'izin_simpan_pinjam',
  'ad_art',
  'sop',
  'lainnya',
]);

export const legalDocumentCreateSchema = z.object({
  category: legalDocumentCategorySchema,
  subType: legalDocumentSubTypeSchema,
  title: z.string().min(2, "Judul dokumen minimal 2 karakter").max(300).transform(sanitize),
  documentNumber: z.string().max(150).transform(sanitize).optional().nullable(),
  version: z.string().max(50).transform(sanitize).optional().nullable(),
  issuedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal terbit harus YYYY-MM-DD").optional().nullable().or(z.literal("")),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal kedaluwarsa harus YYYY-MM-DD").optional().nullable().or(z.literal("")),
  status: z.enum(['Aktif', 'Arsip']).default('Aktif'),
  isMemberVisible: z.boolean().optional().default(false),
  fileUrl: z.string().min(1, "File dokumen wajib diunggah").transform(sanitize),
  fileName: z.string().min(1, "Nama file dokumen wajib diisi").transform(sanitize),
  notes: z.string().max(2000).transform(sanitize).optional().nullable(),
});

export const legalDocumentUpdateSchema = legalDocumentCreateSchema.partial();

export const agreementTypeSchema = z.enum([
  'PINJAMAN_ANGGOTA',
  'PINJAMAN_MODAL',
  'PERJANJIAN_KERJASAMA',
]);

export const agreementCreateSchema = z.object({
  agreementType: agreementTypeSchema,
  title: z.string().min(2, "Judul perjanjian minimal 2 karakter").max(300).transform(sanitize),
  partyName: z.string().min(2, "Nama pihak terkait minimal 2 karakter").max(200).transform(sanitize),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal mulai harus YYYY-MM-DD"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal berakhir harus YYYY-MM-DD").optional().nullable().or(z.literal("")),
  amount: z.number().nonnegative().optional().nullable(),
  status: z.enum(['Aktif', 'Berakhir', 'Draft']).default('Aktif'),
  signedFileUrl: z.string().transform(sanitize).optional().nullable(),
  signedFileName: z.string().transform(sanitize).optional().nullable(),
  notes: z.string().max(2000).transform(sanitize).optional().nullable(),
});

export const agreementUpdateSchema = agreementCreateSchema.partial();

