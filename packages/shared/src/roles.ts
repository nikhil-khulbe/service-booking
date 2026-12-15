export const ROLES = ['CUSTOMER', 'PROVIDER'] as const;
export type Role = (typeof ROLES)[number];
