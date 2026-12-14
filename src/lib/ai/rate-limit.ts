import "server-only";

export type AiQuotaConfig = {
  cooldownSeconds: number;
  userPerMinute: number;
  userPerDay: number;
  globalPerMinute: number;
  globalPerDay: number;
};

export type AiQuotaSummary = {
  userMinuteRemaining: number;
  userMinuteLimit: number;
  userDayRemaining: number;
  userDayLimit: number;
  globalDayRemaining: number;
  globalDayLimit: number;
  resetAt: string | null;
};

export type AiRateLimitDecision =
  | { allowed: true; quota: AiQuotaSummary }
  | { allowed: false; reason: string; message: string; retryAfterSeconds: number; quota: AiQuotaSummary };

function positiveIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/**
 * Tuned for Google Gemini Free Tier shared across the company workspace.
 * Every limit can be adjusted with environment variables without code changes.
 */
export function getAiQuotaConfig(): AiQuotaConfig {
  return {
    cooldownSeconds: positiveIntEnv("AI_USER_COOLDOWN_SECONDS", 4, 0, 60),
    userPerMinute: positiveIntEnv("AI_USER_PER_MINUTE", 5, 1, 30),
    userPerDay: positiveIntEnv("AI_USER_PER_DAY", 40, 1, 500),
    globalPerMinute: positiveIntEnv("AI_GLOBAL_PER_MINUTE", 10, 1, 100),
    globalPerDay: positiveIntEnv("AI_GLOBAL_PER_DAY", 220, 1, 5000),
  };
}

export function formatRateLimitMessage(reason: string, retryAfterSeconds: number, config: AiQuotaConfig): string {
  switch (reason) {
    case "cooldown":
      return `Please wait ${retryAfterSeconds}s before sending your next question.`;
    case "user_minute_limit":
      return `You've reached the limit of ${config.userPerMinute} questions per minute. Try again in ${retryAfterSeconds}s.`;
    case "global_minute_limit":
      return `Many staff members are using Nognog Guide right now. Please try again in ${retryAfterSeconds}s.`;
    case "user_day_limit":
      return `You've used all ${config.userPerDay} AI guide questions for today. Your daily limit resets at midnight (Philippine time). You can still browse the User Manual anytime.`;
    case "global_day_limit":
      return `The company's shared daily AI guide quota has been reached for today (resets at midnight Philippine time). Please use the User Manual or Training Videos in the meantime.`;
    default:
      return `AI Guide is temporarily rate-limited. Please try again in ${retryAfterSeconds}s.`;
  }
}

// Lightweight per-instance fallback limiter in case the DB migration hasn't been applied in a local sandbox yet.
const memoryEvents: { userId: string; at: number }[] = [];

export function consumeMemoryFallbackQuota(userId: string, config: AiQuotaConfig, now = Date.now()): AiRateLimitDecision {
  const dayMs = 24 * 60 * 60 * 1000;
  const minMs = 60 * 1000;
  while (memoryEvents.length > 0 && now - memoryEvents[0].at > dayMs) memoryEvents.shift();

  const userMinEvents = memoryEvents.filter((e) => e.userId === userId && now - e.at < minMs);
  const userDayEvents = memoryEvents.filter((e) => e.userId === userId && now - e.at < dayMs);
  const globalMinEvents = memoryEvents.filter((e) => now - e.at < minMs);
  const globalDayEvents = memoryEvents;
  const lastUser = userDayEvents.at(-1);

  const makeQuota = (inc = 0): AiQuotaSummary => ({
    userMinuteRemaining: Math.max(0, config.userPerMinute - (userMinEvents.length + inc)),
    userMinuteLimit: config.userPerMinute,
    userDayRemaining: Math.max(0, config.userPerDay - (userDayEvents.length + inc)),
    userDayLimit: config.userPerDay,
    globalDayRemaining: Math.max(0, config.globalPerDay - (globalDayEvents.length + inc)),
    globalDayLimit: config.globalPerDay,
    resetAt: new Date(now + dayMs).toISOString(),
  });

  if (config.cooldownSeconds > 0 && lastUser && now - lastUser.at < config.cooldownSeconds * 1000) {
    const retry = Math.max(1, Math.ceil((config.cooldownSeconds * 1000 - (now - lastUser.at)) / 1000));
    return { allowed: false, reason: "cooldown", message: formatRateLimitMessage("cooldown", retry, config), retryAfterSeconds: retry, quota: makeQuota(0) };
  }
  if (userMinEvents.length >= config.userPerMinute) {
    const retry = Math.max(1, Math.ceil((minMs - (now - userMinEvents[0].at)) / 1000));
    return { allowed: false, reason: "user_minute_limit", message: formatRateLimitMessage("user_minute_limit", retry, config), retryAfterSeconds: retry, quota: makeQuota(0) };
  }
  if (globalMinEvents.length >= config.globalPerMinute) {
    const retry = Math.max(1, Math.ceil((minMs - (now - globalMinEvents[0].at)) / 1000));
    return { allowed: false, reason: "global_minute_limit", message: formatRateLimitMessage("global_minute_limit", retry, config), retryAfterSeconds: retry, quota: makeQuota(0) };
  }
  if (userDayEvents.length >= config.userPerDay) {
    return { allowed: false, reason: "user_day_limit", message: formatRateLimitMessage("user_day_limit", 3600, config), retryAfterSeconds: 3600, quota: makeQuota(0) };
  }
  if (globalDayEvents.length >= config.globalPerDay) {
    return { allowed: false, reason: "global_day_limit", message: formatRateLimitMessage("global_day_limit", 3600, config), retryAfterSeconds: 3600, quota: makeQuota(0) };
  }

  memoryEvents.push({ userId, at: now });
  return { allowed: true, quota: makeQuota(1) };
}
