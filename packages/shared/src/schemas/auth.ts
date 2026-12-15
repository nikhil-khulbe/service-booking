import { z } from 'zod';
import { ROLES } from '../roles';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

// bcrypt silently ignores everything past 72 bytes, so reject longer passwords.
const newPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((p) => new TextEncoder().encode(p).length <= 72, 'Password is too long');

export const registerSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    email,
    password: newPassword,
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9]{10,15}$/, 'Invalid phone number')
      .optional(),
    role: z.enum(ROLES).default('CUSTOMER'),
    // Only used for providers; ignored for customers.
    city: z.string().trim().min(1).max(100).optional(),
    bio: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.role !== 'PROVIDER' || v.city !== undefined, {
    path: ['city'],
    message: 'City is required for providers',
  });

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(200),
});

export type RegisterInput = z.input<typeof registerSchema>;
export type LoginInput = z.input<typeof loginSchema>;
