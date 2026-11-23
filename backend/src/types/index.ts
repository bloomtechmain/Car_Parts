import { Request } from 'express';

export type Role = 'admin' | 'supplier' | 'customer';

export interface AuthUser {
  id: number;
  email: string;
  role: Role;
  company_name: string | null;
  /** Main admin: the only account allowed to view/manage system users */
  is_main_admin?: boolean;
  mfa_enabled?: boolean;
  email_verified?: boolean;
}

/** What is inside the signed session cookie — kept minimal, everything else is read from the DB */
export interface SessionClaims {
  id: number;
  role: Role;
  /** users.token_version at issue time — bumping it revokes every session of the user */
  tv: number;
  /** true when this session passed the admin TOTP check */
  mfa: boolean;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
  session?: SessionClaims;
}

export interface Ticket {
  id: number;
  ticket_number: string;
  car_make: string;
  car_model: string;
  car_year: number;
  car_vin: string | null;
  part_name: string;
  part_description: string | null;
  part_category: string;
  status: 'open' | 'replied' | 'closed';
  created_at: string;
}

export interface Customer {
  id: number;
  ticket_id: number;
  full_name: string;
  email: string;
  phone: string;
  location: string;
  created_at: string;
}

export interface SupplierReply {
  id: number;
  ticket_id: number;
  supplier_id: number;
  price: number | null;
  notes: string | null;
  image_url: string | null;
  created_at: string;
}

export interface User {
  id: number;
  email: string;
  password_hash: string;
  role: Role;
  company_name: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}
