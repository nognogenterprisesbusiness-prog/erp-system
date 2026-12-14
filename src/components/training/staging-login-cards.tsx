"use client";

import { useState } from "react";
import Link from "next/link";
import { CheckmarkCircle02Icon, Copy01Icon, Key01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { TrainingRoleId } from "@/lib/training/courses";
import { getStagingAccountForRole, STAGING_ACCOUNT_PASSWORD, stagingAccounts } from "@/lib/training/staging-accounts";

function CopyValueButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts; value remains selectable.
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? `${label} copied` : `Copy ${label}`}
      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 transition-colors hover:border-cyan-600 hover:text-cyan-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600"
    >
      <HugeiconsIcon icon={copied ? CheckmarkCircle02Icon : Copy01Icon} size={13} className={copied ? "text-emerald-600" : undefined} />
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/** Temporary staging login directory rendered on `/training`. */
export function StagingLoginsSection() {
  return (
    <section aria-labelledby="staging-logins-title" className="mt-12 rounded-2xl border border-amber-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800">
            <HugeiconsIcon icon={Key01Icon} size={14} />
            Staging test accounts
          </p>
          <h2 id="staging-logins-title" className="mt-2 text-2xl font-semibold tracking-[-0.02em] text-slate-900">
            Login details for every role
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Use these staging accounts to try Nognog on web or mobile. Every account uses the same password below. This section will be removed before production launch.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-[#07152d] px-4 text-sm font-semibold text-white hover:bg-[#0d2347] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-600"
        >
          Go to sign in
        </Link>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div className="min-w-0">
          <span className="text-xs font-medium uppercase tracking-[0.1em] text-slate-500">Shared staging password (all accounts)</span>
          <p className="mt-0.5 break-all font-mono text-sm font-semibold text-slate-900 select-all">{STAGING_ACCOUNT_PASSWORD}</p>
        </div>
        <CopyValueButton value={STAGING_ACCOUNT_PASSWORD} label="shared password" />
      </div>

      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {stagingAccounts.map((account) => (
          <li key={account.roleId} className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900">{account.roleLabel}</span>
              <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-600 ring-1 ring-slate-200">{account.uses}</span>
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200/80">
                <div className="min-w-0">
                  <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-slate-400">Email</span>
                  <span className="block truncate font-mono text-xs font-medium text-slate-900 select-all">{account.email}</span>
                </div>
                <CopyValueButton value={account.email} label={`${account.roleLabel} email`} />
              </div>

              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-3 py-2 ring-1 ring-slate-200/80">
                <div className="min-w-0">
                  <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-slate-400">Password</span>
                  <span className="block truncate font-mono text-xs font-medium text-slate-900 select-all">{account.password}</span>
                </div>
                <CopyValueButton value={account.password} label={`${account.roleLabel} password`} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Compact role-specific staging login card rendered on `/training/[role]`. */
export function RoleStagingLoginCard({ roleId }: { roleId: TrainingRoleId }) {
  const account = getStagingAccountForRole(roleId);
  if (!account) return null;

  return (
    <section aria-labelledby="role-staging-login-title" className="mt-6 rounded-2xl border border-amber-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold uppercase tracking-[0.12em] text-amber-800">
            <HugeiconsIcon icon={Key01Icon} size={13} />
            Staging login
          </span>
          <h2 id="role-staging-login-title" className="text-sm font-semibold text-slate-900">
            {account.roleLabel} test account ({account.uses})
          </h2>
        </div>
        <Link href="/" className="text-xs font-semibold text-cyan-700 hover:underline">
          Open sign-in page →
        </Link>
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500">Email</span>
            <span className="block truncate font-mono text-xs font-semibold text-slate-900 select-all">{account.email}</span>
          </div>
          <CopyValueButton value={account.email} label={`${account.roleLabel} email`} />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="min-w-0">
            <span className="block text-[11px] font-medium uppercase tracking-[0.08em] text-slate-500">Password</span>
            <span className="block truncate font-mono text-xs font-semibold text-slate-900 select-all">{account.password}</span>
          </div>
          <CopyValueButton value={account.password} label={`${account.roleLabel} password`} />
        </div>
      </div>
    </section>
  );
}
