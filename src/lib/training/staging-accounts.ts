import type { TrainingRoleId } from "./courses";

/**
 * TEMPORARY STAGING-ONLY LOGIN DIRECTORY
 * Remove this file, `src/components/training/staging-login-cards.tsx`,
 * and their imports in `src/app/(training)/training/page.tsx` and
 * `src/app/(training)/training/[role]/page.tsx` before going live in production.
 */
export const STAGING_ACCOUNT_PASSWORD = "Nognogenterprises123@";

export type StagingAccount = {
  roleId: TrainingRoleId;
  roleLabel: string;
  email: string;
  password: string;
  uses: string;
};

export const stagingAccounts: readonly StagingAccount[] = [
  { roleId: "admin", roleLabel: "Admin / Owner", email: "admin@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web" },
  { roleId: "hr", roleLabel: "HR", email: "hr@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web" },
  { roleId: "engineer", roleLabel: "Engineer", email: "engineer@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web and phone" },
  { roleId: "foreman", roleLabel: "Foreman", email: "foreman@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web and phone" },
  { roleId: "warehouse", roleLabel: "Warehouse staff (Bodegera)", email: "warehouse@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web and phone" },
  { roleId: "finance", roleLabel: "Finance", email: "finance@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Web" },
  { roleId: "driver", roleLabel: "Driver", email: "driver@nognog.local", password: STAGING_ACCOUNT_PASSWORD, uses: "Phone" },
];

export function getStagingAccountForRole(roleId: TrainingRoleId): StagingAccount | undefined {
  return stagingAccounts.find((account) => account.roleId === roleId);
}
