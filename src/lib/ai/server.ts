import "server-only";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { AppRole, ProfileRow } from "@/types/database";
import { consumeMemoryFallbackQuota, formatRateLimitMessage, getAiQuotaConfig, type AiQuotaSummary, type AiRateLimitDecision } from "./rate-limit";

export type ApiUser = {
  userId: string;
  profile: ProfileRow;
  roles: AppRole[];
};

export function privateAiJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) {
  return NextResponse.json(body, {
    status: init.status ?? 200,
    headers: {
      "Cache-Control": "private, no-store",
      ...(init.headers ?? {}),
    },
  });
}

export async function getApiUser(): Promise<ApiUser | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;
  if (!userId) return null;

  const [{ data: profile, error: profileError }, { data: roleRows, error: roleError }] = await Promise.all([
    supabase
      .from("profiles")
      .select("id,full_name,email,phone,avatar_path,is_active,onboarding_required,created_at,updated_at")
      .eq("id", userId)
      .single(),
    supabase.from("user_roles").select("role").eq("user_id", userId),
  ]);

  const roles = (roleRows ?? []).map((row) => row.role);
  if (profileError || roleError || !profile || !profile.is_active || profile.onboarding_required || roles.length === 0) {
    return null;
  }
  if (roles.includes("driver") && roles.length === 1) return null;

  return { userId, profile, roles };
}

export async function readAiQuota(): Promise<AiQuotaSummary> {
  const config = getAiQuotaConfig();
  const fallback: AiQuotaSummary = {
    userMinuteRemaining: config.userPerMinute,
    userMinuteLimit: config.userPerMinute,
    userDayRemaining: config.userPerDay,
    userDayLimit: config.userPerDay,
    globalDayRemaining: config.globalPerDay,
    globalDayLimit: config.globalPerDay,
    resetAt: null,
  };

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("get_ai_guide_quota", {
      p_user_per_minute: config.userPerMinute,
      p_user_per_day: config.userPerDay,
      p_global_per_minute: config.globalPerMinute,
      p_global_per_day: config.globalPerDay,
    });
    if (error || !data?.[0]) return fallback;
    const row = data[0];
    return {
      userMinuteRemaining: Math.max(0, row.user_minute_limit - row.user_minute_used),
      userMinuteLimit: row.user_minute_limit,
      userDayRemaining: Math.max(0, row.user_day_limit - row.user_day_used),
      userDayLimit: row.user_day_limit,
      globalDayRemaining: Math.max(0, row.global_day_limit - row.global_day_used),
      globalDayLimit: row.global_day_limit,
      resetAt: row.reset_at,
    };
  } catch {
    return fallback;
  }
}

export async function consumeAiQuota(userId: string): Promise<AiRateLimitDecision> {
  const config = getAiQuotaConfig();
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("consume_ai_guide_quota", {
      p_cooldown_seconds: config.cooldownSeconds,
      p_user_per_minute: config.userPerMinute,
      p_user_per_day: config.userPerDay,
      p_global_per_minute: config.globalPerMinute,
      p_global_per_day: config.globalPerDay,
    });

    if (error || !data?.[0]) {
      // Fallback to in-memory limiter if DB RPC is unavailable (e.g. migration not yet applied in dev).
      return consumeMemoryFallbackQuota(userId, config);
    }

    const row = data[0];
    const quota: AiQuotaSummary = {
      userMinuteRemaining: row.user_minute_remaining,
      userMinuteLimit: config.userPerMinute,
      userDayRemaining: row.user_day_remaining,
      userDayLimit: row.user_day_limit,
      globalDayRemaining: row.global_day_remaining,
      globalDayLimit: config.globalPerDay,
      resetAt: row.reset_at,
    };

    if (!row.allowed) {
      return {
        allowed: false,
        reason: row.reason,
        message: formatRateLimitMessage(row.reason, row.retry_after_seconds, config),
        retryAfterSeconds: row.retry_after_seconds,
        quota,
      };
    }

    return { allowed: true, quota };
  } catch {
    return consumeMemoryFallbackQuota(userId, config);
  }
}
