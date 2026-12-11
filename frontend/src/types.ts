export interface Address {
  id: string;
  full_address: string;
  lat?: number;
  lng?: number;
  validation_status: 'pending' | 'validated' | 'rejected';
  validation_notes?: string;
  is_accessible: boolean | null;
  alias?: string;
  prm_id?: string;
  floor?: string;
  door?: string;
  created_by?: string;
  prm_name?: string;
  owner_name?: string;
}

export interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
}

export type PrmGender = 'M' | 'F' | 'Other' | 'Undisclosed';

export interface Prm {
  id: string;
  name: string;
  email: string;
  phone: string;
  birthDate: string;
  gender?: PrmGender | null;
  bloodType: string;
  height?: number;
  weight?: number;
  status: 'Activo' | 'Inactivo';
  avatar?: string;
  dni?: string;
  addresses: Address[];
  emergency_contacts?: EmergencyContact[];
  is_demo?: boolean;
  created_by?: string;
  owner_name?: string;
  owner_default_lat?: number;
  owner_default_lng?: number;
  booking_count?: number;
  last_booking_date?: string;
}

export type ServiceReason =
  | 'medical_appointment'
  | 'physiotherapy'
  | 'dialysis'
  | 'hospital_admission'
  | 'administrative'
  | 'other';

export interface Booking {
  id: string;
  prmId: string;
  prmName: string;
  prmAvatar?: string;
  startTime: string;
  endTime: string;
  date: string;
  address: string;
  addressId?: string;
  lat?: number;
  lng?: number;
  status: 'Approved' | 'Pending' | 'Completed' | 'Cancelled' | 'SignPending';
  service_reason?: ServiceReason;
  service_reason_notes?: string;
  observations?: string | null;
  is_demo?: boolean;
  created_by_admin?: boolean;
  owner_name?: string;
  signed_at?: string;
  signature_url?: string;
  /** Price frozen when the booking was created (#69). Null for older bookings. */
  unit_price_cents?: number | null;
  currency?: string | null;
  /** #71: null for bookings created before vouchers existed. */
  payment_method?: PaymentMethod | null;
  voucher_id?: string | null;
  /** Set when an admin returned this booking's service to the voucher. */
  voucher_refunded_at?: string | null;
  /** #70: valid invoice — the service invoice, or the voucher invoice for voucher-paid bookings. */
  invoice_id?: string | null;
  invoice_number?: string | null;
  /** #70: voucher-paid bookings — which service of the voucher this one is. */
  voucher_name?: string | null;
  voucher_service_number?: number | null;
  voucher_services_total?: number | null;
}

export type PaymentMethod = 'single' | 'voucher';

export interface Voucher {
  id: string;
  owner_id: string;
  voucher_type_id: string;
  name: string;
  services_total: number;
  services_used: number;
  services_remaining: number;
  price_cents: number;
  currency: string;
  notes: string | null;
  /** Not cancelled and with services left. */
  is_active: boolean;
  cancelled_at: string | null;
  created_at: string;
}

export interface VoucherBalance {
  owner_id: string;
  services_remaining: number;
  voucher: Voucher | null;
}

export type VoucherMovementKind = 'assign' | 'consume' | 'refund' | 'cancel';

export interface VoucherMovement {
  id: string;
  voucher_id: string;
  kind: VoucherMovementKind;
  units: number;
  note: string | null;
  booking_id: string | null;
  booking_date: string | null;
  prm_name: string | null;
  created_by_name: string | null;
  created_at: string;
}

export interface UnitPrice {
  amount_cents: number;
  currency: string;
  valid_from: string;
}

export interface VoucherType {
  id: string;
  name: string;
  services_count: number;
  price_cents: number | null;
  currency: string;
  is_active: boolean;
  sort_order: number;
}

export interface Pricing {
  unit_price: UnitPrice | null;
  voucher_types: VoucherType[];
}

export interface Notification {
  id: string;
  title: string;
  description: string;
  time: string;
  type: 'reservation' | 'system' | 'profile' | 'confirmation';
  unread: boolean;
}

export interface NotificationPrefs {
  email: boolean;
  push: boolean;
  booking_reminder: boolean;
}

export type UserRole = 'user' | 'admin' | 'superadmin';

export interface UserProfile {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  organization: string;
  dni?: string;
  role: UserRole;
  avatar?: string;
  notification_prefs?: NotificationPrefs;
  isActive?: boolean;
  demoModeActive?: boolean;
  isDemo?: boolean;
  municipality?: string;
  default_lat?: number;
  default_lng?: number;
}

export interface CreateUserRequest {
  email: string;
  method: 'invite' | 'direct';
  password?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  organization?: string;
  role: UserRole;
  is_demo?: boolean;
}

// ---- #70 Invoices ----

export type InvoiceKind = 'service' | 'voucher' | 'rectificative';
export type InvoiceStatus = 'issued' | 'rectified';

export interface Invoice {
  id: string;
  invoice_number: string;
  kind: InvoiceKind;
  rectification_type?: 'substitution' | 'cancellation' | null;
  status: InvoiceStatus;
  issue_date: string;
  owner_id?: string | null;
  booking_id?: string | null;
  voucher_id?: string | null;
  rectifies_invoice_id?: string | null;
  rectifies_invoice_number?: string | null;
  rectification_reason?: string | null;
  recipient_name: string;
  recipient_tax_id: string;
  recipient_address: string;
  recipient_email: string;
  concept: string;
  detail?: string | null;
  base_cents: number;
  vat_rate: number;
  vat_cents: number;
  total_cents: number;
  currency: string;
}

export interface InvoicePage {
  items: Invoice[];
  total: number;
}

export interface PendingInvoice {
  kind: 'service' | 'voucher';
  booking_id?: string | null;
  voucher_id?: string | null;
  owner_id?: string | null;
  owner_name?: string | null;
  description: string;
  date: string;
  total_cents: number;
  currency: string;
}

export interface BillingSettings {
  issuer_name: string;
  issuer_tax_id: string;
  issuer_address: string;
  issuer_postal_code: string;
  issuer_city: string;
  issuer_province: string;
  issuer_phone: string;
  issuer_email: string;
  vat_rate: number;
  invoice_series: string;
  rectificative_series: string;
}

export interface BillingProfile {
  owner_id: string;
  legal_name: string;
  tax_id: string;
  address: string;
  postal_code: string;
  city: string;
  province: string;
  country: string;
  email: string;
  /** False when nothing was saved yet and the values are suggestions from the profile. */
  saved: boolean;
}
