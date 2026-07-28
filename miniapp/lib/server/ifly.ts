import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

type TelegramUser = {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  allows_write_to_pm?: boolean;
};

type TelegramChat = {
  id: number;
  title?: string;
  type?: string;
  username?: string;
};

type TelegramMessage = {
  message_id: number;
  message_thread_id?: number;
  text?: string;
  caption?: string;
  entities?: TelegramMessageEntity[];
  caption_entities?: TelegramMessageEntity[];
  sticker?: TelegramSticker;
  write_access_allowed?: Record<string, unknown>;
  delete_chat_photo?: boolean;
  message_auto_delete_timer_changed?: Record<string, unknown>;
  pinned_message?: Record<string, unknown>;
  new_chat_members?: TelegramUser[];
  migrate_to_chat_id?: number;
  migrate_from_chat_id?: number;
  chat: TelegramChat;
  from?: TelegramUser;
};

type TelegramCallbackQuery = {
  id: string;
  data?: string;
  message?: TelegramMessage;
  from?: TelegramUser;
};

type TelegramChatMember = {
  status: "creator" | "administrator" | "member" | "restricted" | "left" | "kicked";
  can_invite_users?: boolean;
  can_delete_messages?: boolean;
  can_change_info?: boolean;
  is_member?: boolean;
};

type ChatState = {
  sticky_message_id: number | null;
  title: string | null;
  thread_id?: number | null;
  sticky_text?: string | null;
  pending_split_token?: string | null;
};

type ChatMetaState = {
  pending_split_token?: string;
  main_chat?: boolean;
  sticky_pinned?: boolean;
  sticky_pinned_at?: string;
  sticky_repost_at?: string;
  migrated_to_chat_id?: number;
  admin_prompt_message_ids?: number[];
  admin_ready_notice_at?: string;
  discussion_split_token?: string;
  discussion_message_id?: number;
  discussion_setup_claim_token?: string;
  discussion_setup_claimed_at?: string;
  discussion_setup_completed_at?: string;
};

type TelegramChatMemberUpdated = {
  chat: TelegramChat;
  from?: TelegramUser;
  old_chat_member?: TelegramChatMember;
  new_chat_member?: TelegramChatMember;
};

type TelegramMessageEntity = {
  type: string;
  offset: number;
  length: number;
  custom_emoji_id?: string;
  user?: TelegramUser;
};

type TelegramSticker = {
  type?: string;
  emoji?: string;
  custom_emoji_id?: string;
};

type LaunchContext = {
  token: string;
  chat_id: number;
  thread_id: number | null;
  title?: string | null;
  expires_at: string;
};

export type BotRequest = {
  id: string;
  chat_id: number;
  thread_id: number | null;
  user_id: number;
  username: string | null;
  first_name: string | null;
  last_name: string | null;
  min_hours: number | string;
  max_hours: number | string;
  target_date: string;
  expires_on: string | null;
  needs_helmet: boolean;
  total_cost_byn: number | string;
  split_token: string | null;
  discussion_link: string | null;
  status: "pending" | "matched" | "cancelled";
  created_at: string;
  updated_at: string;
};

export type IflyUserProfile = {
  user_id: number;
  full_name: string;
  phone: string;
  email: string;
  created_at?: string;
  updated_at?: string;
};

export type MiniappAuth = {
  user: TelegramUser;
  context: LaunchContext;
};

type AppConfig = {
  supabaseUrl: string;
  supabaseAnonKey: string;
  appSecret: string;
  botToken: string;
  botUsername: string;
  allowedGroupId: number;
  mainThreadId: number;
  webappBaseUrl: string;
  miniappShortName: string;
  webhookSecret: string;
  timezone: string;
};

let cachedConfig: AppConfig | null = null;
let cachedDb: SupabaseClient | null = null;
const memberAccessCache = new Map<
  string,
  { allowed: boolean; expiresAt: number; confirmedAllowedAt?: number; transient?: boolean }
>();
const DEFAULT_ALLOWED_GROUP_ID = -1001576700618;
const DEFAULT_MAIN_THREAD_ID = 3;
const MEMBER_ACCESS_CACHE_MS = 5 * 60 * 1000;
const MEMBER_ACCESS_GRACE_MS = 24 * 60 * 60 * 1000;
const MEMBER_ACCESS_BACKOFF_MS = 30 * 1000;
const STICKY_PIN_TTL_MS = 6 * 60 * 60 * 1000;
const STICKY_REPOST_CLAIM_MS = 30 * 1000;
const TELEGRAM_TIMEOUT_MS = 8000;
const TELEGRAM_MAX_RETRY_AFTER_MS = 10000;
const BASE_HOUR_PRICE = 1050;
const HELMET_HOUR_PRICE = 50;
const STANDARD_HOUR_PRICE = 1200;
const PACKAGE_HOURS = 10;
const PACKAGE_PEOPLE = 4;
const SPLIT_DISCUSSION_TTL_MS = 24 * 60 * 60 * 1000;
const CHAT_EVENT_DEBOUNCE_MS = 5 * 60 * 1000;
const CUSTOM_EMOJI = {
  success: { fallback: "✔️", id: "5206607081334906820" },
  active: { fallback: "▶️", id: "5264919878082509254" },
  create: { fallback: "➕", id: "5397916757333654639" },
  edit: { fallback: "✏️", id: "5395444784611480792" },
  green: { fallback: "🟢", id: "5416081784641168838" },
  chat: { fallback: "💬", id: "5443038326535759644" }
} as const;

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing env ${name}`);
  }
  return value;
}

function numberConfig(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  const value = Number(raw ? raw : fallback);
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid env ${name}`);
  }
  return value;
}

export function getConfig(): AppConfig {
  if (cachedConfig) {
    return cachedConfig;
  }

  const webappBaseUrl =
    process.env.WEBAPP_BASE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");

  cachedConfig = {
    supabaseUrl: requiredEnv("SUPABASE_URL"),
    supabaseAnonKey: requiredEnv("SUPABASE_ANON_KEY"),
    appSecret: requiredEnv("IFLY_APP_SECRET"),
    botToken: requiredEnv("TELEGRAM_BOT_TOKEN"),
    botUsername: process.env.BOT_USERNAME ?? "raspiliflybot",
    allowedGroupId: numberConfig("ALLOWED_GROUP_ID", DEFAULT_ALLOWED_GROUP_ID),
    mainThreadId: numberConfig("THREAD_ID", DEFAULT_MAIN_THREAD_ID),
    webappBaseUrl,
    miniappShortName: process.env.MINIAPP_SHORT_NAME ?? "",
    webhookSecret: requiredEnv("WEBHOOK_SECRET"),
    timezone: process.env.APP_TIMEZONE ?? "Europe/Minsk"
  };

  if (!cachedConfig.webappBaseUrl) {
    throw new Error("Missing env WEBAPP_BASE_URL");
  }

  return cachedConfig;
}

export function getDb(): SupabaseClient {
  if (cachedDb) {
    return cachedDb;
  }

  const config = getConfig();
  cachedDb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false },
    global: {
      headers: {
        "x-ifly-secret": config.appSecret
      }
    }
  });

  return cachedDb;
}

function jsonError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function displayName(user: TelegramUser): string {
  return user.username ?? ([user.first_name, user.last_name].filter(Boolean).join(" ") || String(user.id));
}

function rowDisplayName(row: BotRequest): string {
  return row.username ?? ([row.first_name, row.last_name].filter(Boolean).join(" ") || String(row.user_id));
}

function rowVisibleName(row: BotRequest): string {
  return row.username ? `@${row.username}` : rowDisplayName(row);
}

export function todayLocal(): string {
  const config = getConfig();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: config.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatHours(min: number | string, max: number | string): string {
  const left = Number(min);
  const right = Number(max);
  const fmt = (value: number) => value.toFixed(1).replace(/\.0$/, "");
  return left === right ? `${fmt(left)}ч` : `${fmt(left)}-${fmt(right)}ч`;
}

function formatHourRangeText(min: number, max: number): string {
  const hourWord = (value: number) => {
    if (!Number.isInteger(value)) {
      return "часа";
    }

    const lastTwo = Math.abs(value) % 100;
    const last = Math.abs(value) % 10;
    if (lastTwo >= 11 && lastTwo <= 14) {
      return "часов";
    }
    if (last === 1) {
      return "час";
    }
    if (last >= 2 && last <= 4) {
      return "часа";
    }
    return "часов";
  };

  return min === max
    ? `${formatHourCount(min)} ${hourWord(min)}`
    : `${formatHourCount(min)}-${formatHourCount(max)} ${hourWord(max)}`;
}

function freshMatchedSinceIso(): string {
  return new Date(Date.now() - SPLIT_DISCUSSION_TTL_MS).toISOString();
}

function isFreshIso(value: string | undefined, maxAgeMs: number): boolean {
  if (!value) {
    return false;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && Date.now() - timestamp < maxAgeMs;
}

function formatHourCount(value: number): string {
  return Number(value).toFixed(1).replace(/\.0$/, "");
}

function formatMoney(value: number | string): string {
  return `${Math.round(Number(value)).toLocaleString("ru-RU")} BYN`;
}

function formatMoneyRange(min: number, max: number): string {
  const left = Math.round(min).toLocaleString("ru-RU");
  const right = Math.round(max).toLocaleString("ru-RU");
  return min === max ? formatMoney(min) : `${left} - ${right} BYN`;
}

function htmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function tgEmojiHtml(emoji: (typeof CUSTOM_EMOJI)[keyof typeof CUSTOM_EMOJI]): string {
  return `<tg-emoji emoji-id="${emoji.id}">${emoji.fallback}</tg-emoji>`;
}

function stripCustomEmojiHtml(text: string): string {
  return text.replace(/<tg-emoji emoji-id="[^"]+">([^<]+)<\/tg-emoji>/g, "$1");
}

function formatShortDate(date: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`));
}

function requestLifetimeSuffix(row: BotRequest): string {
  return row.expires_on ? ` (Актуально до ${formatShortDate(row.expires_on)})` : "";
}

function userMentionHtml(row: BotRequest): string {
  const name = htmlEscape(rowVisibleName(row));
  if (row.username) {
    return `<a href="https://t.me/${encodeURIComponent(row.username)}">${name}</a>`;
  }

  return `<a href="tg://user?id=${row.user_id}">${name}</a>`;
}

function telegramUserMentionHtml(user: TelegramUser | undefined): string {
  if (!user?.id) {
    return "";
  }

  const name = htmlEscape(user.username ? `@${user.username}` : displayName(user));
  if (user.username) {
    return `<a href="https://t.me/${encodeURIComponent(user.username)}">${name}</a>`;
  }

  return `<a href="tg://user?id=${user.id}">${name}</a>`;
}

function helmetLabel(row: BotRequest): string {
  return row.needs_helmet ? "Нужен шлем" : "Не нужен шлем";
}

function customEmojiReply(message: TelegramMessage): string | null {
  const entries: Array<{ emoji: string; id: string }> = [];
  const addEntityEntries = (text: string | undefined, entities: TelegramMessageEntity[] | undefined) => {
    for (const entity of entities ?? []) {
      if (entity.type !== "custom_emoji" || !entity.custom_emoji_id) {
        continue;
      }

      entries.push({
        emoji: text?.slice(entity.offset, entity.offset + entity.length) || "emoji",
        id: entity.custom_emoji_id
      });
    }
  };

  addEntityEntries(message.text, message.entities);
  addEntityEntries(message.caption, message.caption_entities);

  if (message.sticker?.custom_emoji_id) {
    entries.push({
      emoji: message.sticker.emoji || "sticker",
      id: message.sticker.custom_emoji_id
    });
  }

  const uniqueEntries = entries.filter((entry, index) => entries.findIndex((item) => item.id === entry.id) === index);
  if (uniqueEntries.length === 0) {
    return null;
  }

  return `Коды custom emoji:\n${uniqueEntries.map((entry) => `${entry.emoji} = ${entry.id}`).join("\n")}\n\nПришли мне нужные id, я вставлю их в сообщения бота.`;
}

function formatParticipantLine(row: BotRequest): string {
  return `${userMentionHtml(row)} — ${htmlEscape(formatHours(row.min_hours, row.max_hours))}, ${htmlEscape(formatRequestCost(row))}, ${htmlEscape(helmetLabel(row))}`;
}

export function calculateCost(hours: number, needsHelmet: boolean): number {
  return hours * (BASE_HOUR_PRICE + (needsHelmet ? HELMET_HOUR_PRICE : 0));
}

function formatRequestCost(row: BotRequest): string {
  return formatMoneyRange(calculateCost(Number(row.min_hours), row.needs_helmet), calculateCost(Number(row.max_hours), row.needs_helmet));
}

function totalRequestCost(rows: BotRequest[]): number {
  return rows.reduce((sum, row) => sum + calculateCost(Number(row.max_hours), row.needs_helmet), 0);
}

function totalRequestHours(rows: BotRequest[]): number {
  return rows.reduce((sum, row) => sum + Number(row.max_hours), 0);
}

export function allocatePackageHours(rows: BotRequest[]): BotRequest[] {
  const totalMinHours = rows.reduce((sum, row) => sum + Number(row.min_hours), 0);
  const targetHours = Math.max(PACKAGE_HOURS, totalMinHours);
  let remainingHours = Math.max(0, targetHours - totalMinHours);

  return rows.map((row) => {
    const minHours = Number(row.min_hours);
    const maxHours = Number(row.max_hours);
    const extraHours = Math.min(remainingHours, Math.max(0, maxHours - minHours));
    const assignedHours = Math.round((minHours + extraHours) * 2) / 2;
    remainingHours -= extraHours;

    return {
      ...row,
      min_hours: assignedHours,
      max_hours: assignedHours,
      total_cost_byn: calculateCost(assignedHours, row.needs_helmet)
    };
  });
}

export function calculatePackageSavings(hours: number): number {
  return Math.max(0, hours * (STANDARD_HOUR_PRICE - BASE_HOUR_PRICE));
}

function validateHours(value: unknown): number {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 1 || numberValue > 10) {
    throw new Error("Часы должны быть от 1 до 10.");
  }

  return Math.round(numberValue * 2) / 2;
}

export function validateHourRange(minValue: unknown, maxValue: unknown): { minHours: number; maxHours: number } {
  const minHours = validateHours(minValue);
  const maxHours = validateHours(maxValue);
  if (minHours > maxHours) {
    throw new Error("Минимум часов не может быть больше максимума.");
  }

  return { minHours, maxHours };
}

function validateExpiresOn(value: unknown): string | null {
  if (!value) {
    return null;
  }

  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("Некорректная дата жизни заявки.");
  }

  if (value <= todayLocal()) {
    throw new Error("Дата жизни заявки должна быть в будущем.");
  }

  return value;
}

function normalizeProfileText(value: unknown, maxLength: number): string {
  if (value === null || value === undefined) {
    return "";
  }

  return String(value).replace(/\s+/g, " ").trim().slice(0, maxLength);
}

function normalizePhone(value: unknown): string {
  return normalizeProfileText(value, 40)
    .replace(/[^\d+]/g, "")
    .replace(/(?!^)\+/g, "")
    .slice(0, 40);
}

function normalizeEmail(value: unknown): string {
  return normalizeProfileText(value, 160)
    .toLowerCase()
    .replace(/[^a-z0-9@._%+\-]/g, "")
    .slice(0, 160);
}

function validateProfile(body: unknown): Pick<IflyUserProfile, "full_name" | "phone" | "email"> {
  const payload = body as Record<string, unknown>;
  const fullName = normalizeProfileText(payload.full_name, 160);
  const phone = normalizePhone(payload.phone);
  const email = normalizeEmail(payload.email);

  if (email && !/^[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}$/.test(email)) {
    throw new Error("Некорректный email.");
  }

  return { full_name: fullName, phone, email };
}

function byThread(query: any, threadId: number | null) {
  return threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
}

export function validateInitData(initData: string): TelegramUser {
  const config = getConfig();
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") ?? "";

  if (!hash) {
    throw new Error("Нет подписи Telegram.");
  }

  const dataCheckString = [...params.entries()]
    .filter(([key]) => key !== "hash")
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");

  const secret = createHmac("sha256", "WebAppData").update(config.botToken).digest();
  const calculated = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  const left = Buffer.from(calculated, "hex");
  const right = Buffer.from(hash, "hex");

  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    throw new Error("Подпись Telegram не прошла проверку.");
  }

  const authDate = Number(params.get("auth_date") ?? "0");
  if (!Number.isFinite(authDate) || Date.now() / 1000 - authDate > 60 * 60 * 24) {
    throw new Error("Сессия Telegram устарела.");
  }

  const userRaw = params.get("user");
  if (!userRaw) {
    throw new Error("Нет пользователя Telegram.");
  }

  const user = JSON.parse(userRaw) as TelegramUser;
  if (!user.id) {
    throw new Error("Нет пользователя Telegram.");
  }

  return user;
}

export async function authenticateMiniapp(request: Request): Promise<MiniappAuth> {
  const authHeader = request.headers.get("authorization") ?? "";
  const initData = authHeader.startsWith("tma ") ? authHeader.slice(4) : "";
  if (!initData) {
    throw new Error("Откройте приложение через Telegram.");
  }

  const user = validateInitData(initData);
  const params = new URLSearchParams(initData);
  const requestUrl = new URL(request.url);
  const startParam =
    params.get("start_param") ??
    requestUrl.searchParams.get("start_param") ??
    requestUrl.searchParams.get("tgWebAppStartParam") ??
    "";

  let context: LaunchContext | null = null;
  if (startParam) {
    const { data, error } = await getDb()
      .from("ifly_launch_contexts")
      .select("token, chat_id, thread_id, expires_at")
      .eq("token", startParam)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();

    if (error) {
      throw new Error(`Ошибка контекста: ${error.message}`);
    }

    context = data as LaunchContext | null;
  }

  if (!context) {
    // Sticky-button tokens expire after 7 days; fall back to the configured
    // main chat so stale buttons keep working. Membership is still enforced
    // by ensureMiniappAccess below.
    const config = getConfig();
    await ensureChat({ id: config.allowedGroupId, title: "Распил iFLY", type: "supergroup" }, config.mainThreadId);
    context = {
      token: "",
      chat_id: config.allowedGroupId,
      thread_id: config.mainThreadId,
      title: "Распил iFLY",
      expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
    };
  }

  context = await canonicalizeLaunchContext(context);
  await ensureMiniappAccess(user, context);
  return { user, context };
}

export async function ensureChat(chat: TelegramChat, threadId: number | null) {
  const row = {
    chat_id: chat.id,
    thread_id: threadId,
    title: chat.title ?? null,
    type: chat.type ?? null,
    sticky_message_id: null,
    updated_at: new Date().toISOString()
  };

  const { error } = await getDb().from("ifly_chats").upsert(row, { onConflict: "chat_id", ignoreDuplicates: true });
  if (error) {
    throw new Error(`Ошибка чата: ${error.message}`);
  }

  if (chat.title) {
    await getDb()
      .from("ifly_chats")
      .update({ title: chat.title, type: chat.type ?? null, thread_id: threadId, updated_at: new Date().toISOString() })
      .eq("chat_id", chat.id);
  }
}

async function getChatState(chatId: number, threadId: number | null) {
  const { data, error } = await getDb().from("ifly_chats").select("*").eq("chat_id", chatId).maybeSingle();

  if (error) {
    throw new Error(`Ошибка чата: ${error.message}`);
  }

  return data as ChatState | null;
}

function pendingSplitTokenFromState(state: ChatState | null | undefined): string {
  if (state?.pending_split_token) {
    return state.pending_split_token;
  }

  return chatMetaFromState(state).pending_split_token ?? "";
}

function chatMetaFromState(state: ChatState | null | undefined): ChatMetaState {
  const stickyText = state?.sticky_text ?? "";
  if (!stickyText) {
    return {};
  }

  if (stickyText.startsWith("pending_split:")) {
    return { pending_split_token: stickyText.slice("pending_split:".length) };
  }

  try {
    const parsed = JSON.parse(stickyText) as ChatMetaState;
    return typeof parsed === "object" && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function compactChatMeta(meta: ChatMetaState): ChatMetaState {
  const compactMeta: ChatMetaState = {};
  if (meta.pending_split_token) {
    compactMeta.pending_split_token = meta.pending_split_token;
  }
  if (meta.main_chat) {
    compactMeta.main_chat = true;
  }
  if (meta.sticky_pinned) {
    compactMeta.sticky_pinned = true;
  }
  if (meta.sticky_pinned_at) {
    compactMeta.sticky_pinned_at = meta.sticky_pinned_at;
  }
  if (meta.sticky_repost_at) {
    compactMeta.sticky_repost_at = meta.sticky_repost_at;
  }
  if (Number.isFinite(Number(meta.migrated_to_chat_id))) {
    compactMeta.migrated_to_chat_id = Number(meta.migrated_to_chat_id);
  }
  if (meta.admin_prompt_message_ids?.length) {
    compactMeta.admin_prompt_message_ids = [...new Set(meta.admin_prompt_message_ids)].slice(-8);
  }
  if (meta.admin_ready_notice_at) {
    compactMeta.admin_ready_notice_at = meta.admin_ready_notice_at;
  }
  if (meta.discussion_split_token) {
    compactMeta.discussion_split_token = meta.discussion_split_token;
  }
  if (Number.isFinite(Number(meta.discussion_message_id))) {
    compactMeta.discussion_message_id = Number(meta.discussion_message_id);
  }
  if (meta.discussion_setup_claim_token && meta.discussion_setup_claimed_at) {
    compactMeta.discussion_setup_claim_token = meta.discussion_setup_claim_token;
    compactMeta.discussion_setup_claimed_at = meta.discussion_setup_claimed_at;
  }
  if (meta.discussion_setup_completed_at) {
    compactMeta.discussion_setup_completed_at = meta.discussion_setup_completed_at;
  }

  return compactMeta;
}

function chatMetaText(meta: ChatMetaState): string | null {
  const compactMeta = compactChatMeta(meta);
  return Object.keys(compactMeta).length > 0 ? JSON.stringify(compactMeta) : null;
}

async function saveChatMeta(chatId: number, meta: ChatMetaState) {
  const value = chatMetaText(meta);
  const { error } = await getDb()
    .from("ifly_chats")
    .update({ sticky_text: value, updated_at: new Date().toISOString() })
    .eq("chat_id", chatId);

  if (error) {
    throw new Error(`Ошибка состояния чата: ${error.message}`);
  }
}

async function canonicalChatId(chatId: number): Promise<number> {
  let currentChatId = chatId;

  for (let index = 0; index < 4; index += 1) {
    const state = await getChatState(currentChatId, null).catch(() => null);
    const migratedToChatId = Number(chatMetaFromState(state).migrated_to_chat_id);
    if (!Number.isFinite(migratedToChatId) || migratedToChatId === currentChatId) {
      return currentChatId;
    }

    currentChatId = migratedToChatId;
  }

  return currentChatId;
}

async function canonicalizeLaunchContext(context: LaunchContext): Promise<LaunchContext> {
  const chatId = await canonicalChatId(context.chat_id);
  return chatId === context.chat_id ? context : { ...context, chat_id: chatId };
}

async function isConfiguredMainChat(chatId: number): Promise<boolean> {
  const config = getConfig();
  if (chatId === config.allowedGroupId) {
    return true;
  }

  const state = await getChatState(chatId, null).catch(() => null);
  return chatMetaFromState(state).main_chat === true;
}

async function isMainChat(chatId: number, threadId: number | null): Promise<boolean> {
  return (await isConfiguredMainChat(chatId)) && threadId === getConfig().mainThreadId;
}

async function shouldIgnoreConfiguredMainChatThread(chatId: number, threadId: number | null): Promise<boolean> {
  return (await isConfiguredMainChat(chatId)) && threadId !== getConfig().mainThreadId;
}

export function memberHasChatAccess(member: TelegramChatMember): boolean {
  return (
    member.status === "creator" ||
    member.status === "administrator" ||
    member.status === "member" ||
    (member.status === "restricted" && member.is_member !== false)
  );
}

function membershipUnavailableError(): Error {
  return new Error("Не удалось проверить доступ. Попробуйте еще раз через минуту.");
}

async function userCanAccessMainChat(chatId: number, userId: number): Promise<boolean> {
  const cacheKey = `${chatId}:${userId}`;
  const cached = memberAccessCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    if (cached.transient) {
      throw membershipUnavailableError();
    }

    return cached.allowed;
  }

  try {
    const member = (await telegram("getChatMember", {
      chat_id: chatId,
      user_id: userId
    })) as TelegramChatMember;
    const allowed = memberHasChatAccess(member);
    // A confirmed denial must also revoke the grace window, otherwise a user
    // who was just removed could slip back in through the next failed check.
    memberAccessCache.set(cacheKey, {
      allowed,
      expiresAt: Date.now() + MEMBER_ACCESS_CACHE_MS,
      confirmedAllowedAt: allowed ? Date.now() : undefined
    });
    return allowed;
  } catch (error) {
    console.error("Telegram user membership check failed", error);

    if (!isTransientTelegramError(error)) {
      // Telegram answered definitively (chat not found, invalid user): deny.
      memberAccessCache.set(cacheKey, { allowed: false, expiresAt: Date.now() + MEMBER_ACCESS_CACHE_MS });
      return false;
    }

    // A failed CALL is not a "not a member" verdict: trust a recent confirmed
    // pass. Either way cache the outcome so a flood-controlled bot doesn't pay
    // the full Telegram timeout on every poll.
    const confirmedAllowedAt = cached?.confirmedAllowedAt;
    if (confirmedAllowedAt && Date.now() - confirmedAllowedAt < MEMBER_ACCESS_GRACE_MS) {
      memberAccessCache.set(cacheKey, { allowed: true, expiresAt: Date.now() + MEMBER_ACCESS_CACHE_MS, confirmedAllowedAt });
      return true;
    }

    memberAccessCache.set(cacheKey, {
      allowed: false,
      expiresAt: Date.now() + MEMBER_ACCESS_BACKOFF_MS,
      confirmedAllowedAt,
      transient: true
    });
    throw membershipUnavailableError();
  }
}

async function isChatAdmin(chatId: number, userId: number | undefined): Promise<boolean> {
  if (!userId) {
    return false;
  }

  try {
    const member = (await telegram("getChatMember", { chat_id: chatId, user_id: userId })) as TelegramChatMember;
    return member.status === "creator" || member.status === "administrator";
  } catch (error) {
    console.error("Telegram admin check failed", error);
    return false;
  }
}

async function ensureMiniappAccess(user: TelegramUser, context: LaunchContext): Promise<void> {
  if (!(await isMainChat(context.chat_id, context.thread_id))) {
    throw new Error("Откройте приложение через кнопку в рабочем чате.");
  }

  if (!(await userCanAccessMainChat(context.chat_id, user.id))) {
    throw new Error("Доступ только для участников рабочей группы iFLY.");
  }
}

async function migrateChatId(oldChatId: number, newChatId: number): Promise<void> {
  if (!Number.isFinite(oldChatId) || !Number.isFinite(newChatId) || oldChatId === newChatId) {
    return;
  }

  const db = getDb();
  const now = new Date().toISOString();
  const [oldState, newState] = await Promise.all([
    getChatState(oldChatId, null).catch(() => null),
    getChatState(newChatId, null).catch(() => null)
  ]);
  const oldMeta = chatMetaFromState(oldState);
  const newMeta = {
    ...oldMeta,
    ...chatMetaFromState(newState),
    migrated_to_chat_id: undefined
  } as ChatMetaState;

  if (oldChatId === getConfig().allowedGroupId || oldMeta.main_chat) {
    newMeta.main_chat = true;
  }
  oldMeta.migrated_to_chat_id = newChatId;

  const newChatRow = {
    chat_id: newChatId,
    thread_id: newState?.thread_id ?? oldState?.thread_id ?? null,
    title: newState?.title ?? oldState?.title ?? null,
    type: "supergroup",
    sticky_message_id: newState?.sticky_message_id ?? null,
    sticky_text: chatMetaText(newMeta),
    updated_at: now
  };

  const { error: upsertError } = await db.from("ifly_chats").upsert(newChatRow, { onConflict: "chat_id", ignoreDuplicates: true });
  if (upsertError) {
    throw new Error(`Ошибка миграции чата: ${upsertError.message}`);
  }

  const { error: updateNewError } = await db
    .from("ifly_chats")
    .update({
      title: newChatRow.title,
      type: "supergroup",
      thread_id: newChatRow.thread_id,
      sticky_text: chatMetaText(newMeta),
      updated_at: now
    })
    .eq("chat_id", newChatId);

  if (updateNewError) {
    throw new Error(`Ошибка миграции чата: ${updateNewError.message}`);
  }

  await db
    .from("ifly_chats")
    .update({ sticky_text: chatMetaText(oldMeta), updated_at: now })
    .eq("chat_id", oldChatId);

  const { error: launchError } = await db.from("ifly_launch_contexts").update({ chat_id: newChatId }).eq("chat_id", oldChatId);
  if (launchError) {
    throw new Error(`Ошибка миграции запусков: ${launchError.message}`);
  }

  const { error: requestError } = await db
    .from("ifly_requests")
    .update({ chat_id: newChatId, updated_at: now })
    .eq("chat_id", oldChatId);

  if (requestError) {
    throw new Error(`Ошибка миграции заявок: ${requestError.message}`);
  }
}

async function saveChatMetaIfCurrent(chatId: number, expectedStickyText: string | null | undefined, meta: ChatMetaState): Promise<boolean> {
  let query: any = getDb()
    .from("ifly_chats")
    .update({ sticky_text: chatMetaText(meta), updated_at: new Date().toISOString() })
    .eq("chat_id", chatId)
    .select("chat_id");

  query = expectedStickyText ? query.eq("sticky_text", expectedStickyText) : query.is("sticky_text", null);
  const { data, error } = await query.maybeSingle();

  if (error) {
    throw new Error(`Ошибка состояния чата: ${error.message}`);
  }

  return Boolean(data);
}

async function claimAdminReadyNotice(chatId: number, state: ChatState | null): Promise<boolean> {
  const meta = chatMetaFromState(state);
  if (isFreshIso(meta.admin_ready_notice_at, CHAT_EVENT_DEBOUNCE_MS)) {
    return false;
  }

  meta.admin_ready_notice_at = new Date().toISOString();
  return saveChatMetaIfCurrent(chatId, state?.sticky_text ?? null, meta);
}

async function claimDiscussionSetup(chatId: number, state: ChatState | null, splitToken: string): Promise<boolean> {
  const meta = chatMetaFromState(state);
  if (meta.discussion_split_token && meta.discussion_split_token !== splitToken) {
    return false;
  }
  if (
    meta.discussion_setup_claim_token &&
    meta.discussion_setup_claim_token !== splitToken &&
    isFreshIso(meta.discussion_setup_claimed_at, CHAT_EVENT_DEBOUNCE_MS)
  ) {
    return false;
  }
  if (meta.discussion_setup_claim_token === splitToken && isFreshIso(meta.discussion_setup_claimed_at, CHAT_EVENT_DEBOUNCE_MS)) {
    return false;
  }

  meta.discussion_setup_claim_token = splitToken;
  meta.discussion_setup_claimed_at = new Date().toISOString();
  return saveChatMetaIfCurrent(chatId, state?.sticky_text ?? null, meta);
}

async function markDiscussionSetupCompleted(chatId: number, splitToken: string, messageId?: number) {
  const state = await getChatState(chatId, null);
  const meta = chatMetaFromState(state);
  meta.discussion_split_token = splitToken;
  meta.discussion_setup_claim_token = splitToken;
  if (messageId) {
    meta.discussion_message_id = messageId;
  }
  meta.discussion_setup_completed_at = new Date().toISOString();
  await saveChatMeta(chatId, meta);
}

async function appendAdminPromptMessage(chatId: number, messageId: number | undefined) {
  if (!messageId) {
    return;
  }

  const state = await getChatState(chatId, null);
  const meta = chatMetaFromState(state);
  meta.admin_prompt_message_ids = [...(meta.admin_prompt_message_ids ?? []), messageId];
  await saveChatMeta(chatId, meta);
}

async function deleteAdminPromptMessages(chatId: number, state?: ChatState | null) {
  const currentState = state ?? (await getChatState(chatId, null));
  const meta = chatMetaFromState(currentState);
  const ids = meta.admin_prompt_message_ids ?? [];

  await Promise.all(
    ids.map(async (messageId) => {
      try {
        await telegram("deleteMessage", { chat_id: chatId, message_id: messageId });
      } catch (error) {
        console.error("Telegram admin prompt cleanup failed", error);
      }
    })
  );

  if (ids.length > 0) {
    meta.admin_prompt_message_ids = [];
    await saveChatMeta(chatId, meta);
  }
}

async function savePendingSplitToken(chatId: number, splitToken: string | undefined) {
  if (!splitToken) {
    return;
  }

  const { error } = await getDb()
    .from("ifly_chats")
    .update({ pending_split_token: splitToken, updated_at: new Date().toISOString() })
    .eq("chat_id", chatId);

  if (!error) {
    const state = await getChatState(chatId, null);
    const meta = chatMetaFromState(state);
    meta.pending_split_token = splitToken;
    await saveChatMeta(chatId, meta);
    return;
  }

  const state = await getChatState(chatId, null);
  const meta = chatMetaFromState(state);
  meta.pending_split_token = splitToken;
  await saveChatMeta(chatId, meta);
}

async function clearPendingSplitToken(chatId: number, splitToken: string) {
  await getDb()
    .from("ifly_chats")
    .update({ pending_split_token: null, updated_at: new Date().toISOString() })
    .eq("chat_id", chatId)
    .eq("pending_split_token", splitToken);

  const state = await getChatState(chatId, null);
  const meta = chatMetaFromState(state);
  if (meta.pending_split_token === splitToken) {
    delete meta.pending_split_token;
    await saveChatMeta(chatId, meta);
  }
}

export async function createLaunchContext(chatId: number, threadId: number | null, _title: string | null): Promise<string> {
  const canonicalId = await canonicalChatId(chatId);
  const token = randomBytes(18).toString("base64url");
  const { error } = await getDb().from("ifly_launch_contexts").insert({
    token,
    chat_id: canonicalId,
    thread_id: threadId,
    expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7).toISOString()
  });

  if (error) {
    throw new Error(`Ошибка запуска: ${error.message}`);
  }

  return token;
}

async function pendingRequests(chatId: number, threadId: number | null, options: { cancelExpired?: boolean } = {}): Promise<BotRequest[]> {
  if (options.cancelExpired !== false) {
    await cancelExpiredRequests(chatId, threadId);
  }

  let query: any = getDb()
    .from("ifly_requests")
    .select("*")
    .eq("chat_id", chatId)
    .eq("status", "pending")
    .order("created_at", { ascending: true });

  if (options.cancelExpired === false) {
    query = query.or(`expires_on.is.null,expires_on.gt.${todayLocal()}`);
  }

  query = byThread(query, threadId);
  const { data, error } = await query;

  if (error) {
    throw new Error(`Ошибка запросов: ${error.message}`);
  }

  return (data ?? []) as BotRequest[];
}

async function cancelExpiredRequests(chatId: number, threadId: number | null): Promise<void> {
  let query: any = getDb()
    .from("ifly_requests")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("chat_id", chatId)
    .eq("status", "pending")
    .not("expires_on", "is", null)
    .lte("expires_on", todayLocal());

  query = byThread(query, threadId);
  const { error } = await query;

  if (error) {
    throw new Error(`Ошибка очистки заявок: ${error.message}`);
  }
}

export async function expirePendingRequests(): Promise<{ cancelled: number; groups: number }> {
  // Sticky reposts mint a launch token each time; purge expired ones so the
  // table does not grow forever. Failure here must not block request expiry.
  const { error: purgeError } = await getDb()
    .from("ifly_launch_contexts")
    .delete()
    .lt("expires_at", new Date().toISOString());

  if (purgeError) {
    console.error("Launch context purge failed", purgeError);
  }

  // Processed-update claims only guard against retries of a recent update.
  const staleUpdateCutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { error: updatePurgeError } = await getDb()
    .from("ifly_processed_updates")
    .delete()
    .lt("processed_at", staleUpdateCutoff);

  if (updatePurgeError) {
    console.error("Processed-update purge failed", updatePurgeError);
  }

  const { data, error } = await getDb()
    .from("ifly_requests")
    .select("id, chat_id, thread_id")
    .eq("status", "pending")
    .not("expires_on", "is", null)
    .lte("expires_on", todayLocal());

  if (error) {
    throw new Error(`Ошибка поиска истекших заявок: ${error.message}`);
  }

  const rows = (data ?? []) as Array<{ id: string; chat_id: number; thread_id: number | null }>;
  if (rows.length === 0) {
    return { cancelled: 0, groups: 0 };
  }

  const { error: updateError } = await getDb()
    .from("ifly_requests")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .in(
      "id",
      rows.map((row) => row.id)
    );

  if (updateError) {
    throw new Error(`Ошибка отмены истекших заявок: ${updateError.message}`);
  }

  const groups = [...new Map(rows.map((row) => [`${row.chat_id}:${row.thread_id ?? ""}`, { chatId: row.chat_id, threadId: row.thread_id }])).values()];
  await Promise.all(groups.map((group) => refreshSticky(group.chatId, group.threadId)));

  return { cancelled: rows.length, groups: groups.length };
}

async function requestsBySplitToken(splitToken: string): Promise<BotRequest[]> {
  const { data, error } = await getDb()
    .from("ifly_requests")
    .select("*")
    .eq("split_token", splitToken)
    .eq("status", "matched")
    .gte("matched_at", freshMatchedSinceIso())
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`Ошибка распила: ${error.message}`);
  }

  return (data ?? []) as BotRequest[];
}

async function recentMatchedSplitForUser(user: TelegramUser | undefined): Promise<{ splitToken: string; rows: BotRequest[] } | null> {
  if (!user?.id && !user?.username) {
    return null;
  }

  const baseQuery = () =>
    getDb()
      .from("ifly_requests")
      .select("*")
      .eq("status", "matched")
      .not("split_token", "is", null)
      .gte("matched_at", freshMatchedSinceIso())
      .order("matched_at", { ascending: false })
      .limit(1);

  const findRow = async (mode: "id" | "username") => {
    if (mode === "id") {
      if (!user.id) {
        return null;
      }

      const { data, error } = await baseQuery().eq("user_id", user.id);
      if (error) {
        throw new Error(`Ошибка поиска распила: ${error.message}`);
      }

      return ((data ?? [])[0] as BotRequest | undefined) ?? null;
    }

    const username = user.username?.trim();
    if (!username || !/^[A-Za-z0-9_]{3,32}$/.test(username)) {
      return null;
    }

    const { data, error } = await baseQuery().eq("username", username);
    if (error) {
      throw new Error(`Ошибка поиска распила: ${error.message}`);
    }

    return ((data ?? [])[0] as BotRequest | undefined) ?? null;
  };

  const row = (await findRow("id")) ?? (await findRow("username"));
  const splitToken = row?.split_token;
  if (!splitToken) {
    return null;
  }

  const rows = await requestsBySplitToken(splitToken);
  return rows.length > 0 ? { splitToken, rows } : null;
}

const EMPTY_IFLY_PROFILE = {
  full_name: "",
  phone: "",
  email: ""
};

function emptyIflyProfile(userId: number): IflyUserProfile {
  return { user_id: userId, ...EMPTY_IFLY_PROFILE };
}

export async function currentIflyProfile(userId: number): Promise<IflyUserProfile> {
  const { data, error } = await getDb().from("ifly_user_profiles").select("*").eq("user_id", userId).maybeSingle();

  if (error) {
    throw new Error(`Ошибка профиля iFLY: ${error.message}`);
  }

  return (data as IflyUserProfile | null) ?? emptyIflyProfile(userId);
}

export async function saveIflyProfile(auth: MiniappAuth, body: unknown): Promise<IflyUserProfile> {
  const profile = validateProfile(body);
  const { data, error } = await getDb()
    .from("ifly_user_profiles")
    .upsert({ user_id: auth.user.id, ...profile, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) {
    throw new Error(`Ошибка сохранения профиля iFLY: ${error.message}`);
  }

  return data as IflyUserProfile;
}

async function profilesByUserIds(userIds: number[]): Promise<Map<number, IflyUserProfile>> {
  const uniqueIds = [...new Set(userIds)];
  if (uniqueIds.length === 0) {
    return new Map();
  }

  const { data, error } = await getDb().from("ifly_user_profiles").select("*").in("user_id", uniqueIds);
  if (error) {
    throw new Error(`Ошибка профилей iFLY: ${error.message}`);
  }

  return new Map(((data ?? []) as IflyUserProfile[]).map((profile) => [Number(profile.user_id), profile]));
}

function packageSnapshotFromRows(rows: BotRequest[], userId: number) {
  const ownRequest = rows.find((row) => row.user_id === userId);
  const totalMinHours = rows.reduce((sum, row) => sum + Number(row.min_hours), 0);
  const totalMaxHours = rows.reduce((sum, row) => sum + Number(row.max_hours), 0);
  const participantCount = rows.length;
  const remainingMinHours = Math.max(0, PACKAGE_HOURS - totalMaxHours);
  const remainingMaxHours = Math.max(0, PACKAGE_HOURS - totalMinHours);
  const remainingPeople = Math.max(0, PACKAGE_PEOPLE - participantCount);
  const hoursFull = totalMaxHours >= PACKAGE_HOURS;
  const peopleFull = participantCount >= PACKAGE_PEOPLE;
  const isFull = hoursFull;
  const statusText = hoursFull
    ? "Распил собран"
    : peopleFull
      ? `Нужно еще ${formatHourRangeText(remainingMinHours, remainingMaxHours)}. Лимит 4 участников`
      : `Нужно еще ${formatHourRangeText(remainingMinHours, remainingMaxHours)} (${remainingPeople} чел)`;
  const minJoinHours = !ownRequest && participantCount === PACKAGE_PEOPLE - 1 && remainingMinHours > 0 ? Math.max(1, remainingMinHours) : 1;

  return {
    requests: rows,
    progress: {
      participant_count: participantCount,
      total_hours: totalMaxHours,
      total_min_hours: totalMinHours,
      total_max_hours: totalMaxHours,
      remaining_hours: remainingMinHours,
      remaining_min_hours: remainingMinHours,
      remaining_max_hours: remainingMaxHours,
      remaining_people: remainingPeople,
      is_full: isFull,
      can_join: Boolean(ownRequest) || (!hoursFull && !peopleFull),
      min_join_hours: minJoinHours,
      status_text: statusText
    }
  };
}

export async function packageSnapshot(auth: MiniappAuth) {
  const rows = await pendingRequests(auth.context.chat_id, auth.context.thread_id);
  return packageSnapshotFromRows(rows, auth.user.id);
}

async function allUserRequests(auth: MiniappAuth): Promise<BotRequest[]> {
  let query: any = getDb()
    .from("ifly_requests")
    .select("*")
    .eq("chat_id", auth.context.chat_id)
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false });

  query = byThread(query, auth.context.thread_id);
  query = query.or(`status.neq.pending,expires_on.is.null,expires_on.gt.${todayLocal()}`);
  const { data, error } = await query;

  if (error) {
    throw new Error(`Ошибка истории: ${error.message}`);
  }

  return (data ?? []) as BotRequest[];
}

function userOverviewFromRows(rows: BotRequest[], iflyProfile: IflyUserProfile) {
  const counted = rows.filter((row) => row.status === "matched");
  const totalHours = counted.reduce((sum, row) => sum + Number(row.max_hours), 0);
  const totalSavings = counted.reduce((sum, row) => sum + calculatePackageSavings(Number(row.max_hours)), 0);

  return {
    my_requests: rows,
    ifly_profile: iflyProfile,
    profile: {
      split_count: counted.length,
      total_hours: totalHours,
      total_savings_byn: totalSavings
    }
  };
}

export async function userOverview(auth: MiniappAuth) {
  const [rows, iflyProfile] = await Promise.all([allUserRequests(auth), currentIflyProfile(auth.user.id)]);
  return userOverviewFromRows(rows, iflyProfile);
}

export async function miniappState(auth: MiniappAuth) {
  const [pendingRows, userRows, iflyProfile, botPrivateReady] = await Promise.all([
    pendingRequests(auth.context.chat_id, auth.context.thread_id, { cancelExpired: false }),
    allUserRequests(auth),
    currentIflyProfile(auth.user.id),
    botCanMessageUser(auth.user, false)
  ]);

  return {
    request: pendingRows.find((row) => row.user_id === auth.user.id) ?? null,
    bot_private_ready: botPrivateReady,
    ...packageSnapshotFromRows(pendingRows, auth.user.id),
    ...userOverviewFromRows(userRows, iflyProfile),
    today: todayLocal()
  };
}

export async function currentUserRequest(auth: MiniappAuth): Promise<BotRequest | null> {
  let query: any = getDb()
      .from("ifly_requests")
      .select("*")
      .eq("chat_id", auth.context.chat_id)
    .eq("user_id", auth.user.id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1);

  query = byThread(query, auth.context.thread_id);
  query = query.or(`expires_on.is.null,expires_on.gt.${todayLocal()}`);
  const { data, error } = await query;

  if (error) {
    throw new Error(`Ошибка запроса: ${error.message}`);
  }

  return ((data ?? [])[0] as BotRequest | undefined) ?? null;
}

export async function createOrReplaceRequest(auth: MiniappAuth, body: unknown): Promise<BotRequest> {
  await ensureBotCanMessageUser(auth.user);

  const payload = body as Record<string, unknown>;
  const { minHours, maxHours } = validateHourRange(payload.min_hours ?? payload.max_hours, payload.max_hours ?? payload.min_hours);
  const needsHelmet = payload.needs_helmet === true;
  const expiresOn = validateExpiresOn(payload.expires_on);
  const totalCost = calculateCost(maxHours, needsHelmet);
  let rows = await pendingRequests(auth.context.chat_id, auth.context.thread_id);
  let ownRequest = rows.find((row) => row.user_id === auth.user.id);
  let totalMaxHours = rows.reduce((sum, row) => sum + Number(row.max_hours), 0);

  if (!ownRequest && totalMaxHours >= PACKAGE_HOURS) {
    await finalizePackageIfReady(auth.context.chat_id, auth.context.thread_id);
    await refreshSticky(auth.context.chat_id, auth.context.thread_id);
    rows = await pendingRequests(auth.context.chat_id, auth.context.thread_id);
    ownRequest = rows.find((row) => row.user_id === auth.user.id);
    totalMaxHours = rows.reduce((sum, row) => sum + Number(row.max_hours), 0);
  }

  const remainingHours = Math.max(0, PACKAGE_HOURS - totalMaxHours);

  if (!ownRequest && totalMaxHours >= PACKAGE_HOURS) {
    throw new Error("Распил уже был создан. Попробуйте еще раз: заявка попадет в новый распил.");
  }

  if (!ownRequest && rows.length >= PACKAGE_PEOPLE) {
    throw new Error("Лимит участников: 4 человека.");
  }

  if (!ownRequest && rows.length === PACKAGE_PEOPLE - 1 && remainingHours > 0 && maxHours < remainingHours) {
    throw new Error(`Минимум для закрытия распила: ${formatHourCount(remainingHours)} ч.`);
  }

  await cancelPendingForUser(auth, false);

  const { data, error } = await getDb()
    .from("ifly_requests")
    .insert({
      chat_id: auth.context.chat_id,
      thread_id: auth.context.thread_id,
      user_id: auth.user.id,
      username: auth.user.username ?? null,
      first_name: auth.user.first_name ?? null,
      last_name: auth.user.last_name ?? null,
      min_hours: minHours,
      max_hours: maxHours,
      needs_helmet: needsHelmet,
      total_cost_byn: totalCost,
      target_date: todayLocal(),
      expires_on: expiresOn,
      status: "pending"
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(`Ошибка сохранения: ${error.message}`);
  }

  if (!ownRequest) {
    // The pre-insert cap check runs on a snapshot, so two simultaneous joins can
    // both pass. Re-read and let the later-created row (by created_at) back out.
    // Best-effort: if neither reader sees the other's row yet, both remain.
    const afterInsert = await pendingRequests(auth.context.chat_id, auth.context.thread_id, { cancelExpired: false });
    const position = [...afterInsert]
      .sort((left, right) => String(left.created_at).localeCompare(String(right.created_at)))
      .findIndex((row) => row.id === data.id);
    if (afterInsert.length > PACKAGE_PEOPLE && position >= PACKAGE_PEOPLE) {
      await cancelPendingForUser(auth, false);
      throw new Error("Лимит участников: 4 человека.");
    }
  }

  const completion = await finalizePackageIfReady(auth.context.chat_id, auth.context.thread_id);
  await refreshSticky(auth.context.chat_id, auth.context.thread_id);

  if (completion) {
    const completedRequest = completion.rows.find((row) => row.id === data.id) ?? (data as BotRequest);
    return { ...completedRequest, discussion_link: completion.discussionLink } as BotRequest;
  }

  return data as BotRequest;
}

async function finalizePackageIfReady(chatId: number, threadId: number | null): Promise<{ completedAt: string; splitToken: string; discussionLink: string | null; rows: BotRequest[] } | null> {
  const rows = await pendingRequests(chatId, threadId);
  const totalMaxHours = rows.reduce((sum, row) => sum + Number(row.max_hours), 0);
  if (rows.length === 0 || totalMaxHours < PACKAGE_HOURS) {
    return null;
  }

  const allocatedRows = allocatePackageHours(rows);
  const completedAt = new Date().toISOString();
  const splitToken = randomBytes(5).toString("hex").toUpperCase();

  // Atomically claim the whole package: a concurrent finalizer matches zero
  // rows here and backs off, so participants get exactly one split token.
  const { data: claimedRows, error: claimError } = await getDb()
    .from("ifly_requests")
    .update({ status: "matched", matched_at: completedAt, split_token: splitToken, updated_at: completedAt })
    .in(
      "id",
      rows.map((row) => row.id)
    )
    .eq("status", "pending")
    .select("id");

  if (claimError) {
    throw new Error(`Ошибка завершения распила: ${claimError.message}`);
  }

  const claimedCount = (claimedRows ?? []).length;
  if (claimedCount === 0) {
    return null;
  }

  if (claimedCount < rows.length) {
    // A request was cancelled mid-claim; release our rows so the next action retries.
    await getDb()
      .from("ifly_requests")
      .update({ status: "pending", matched_at: null, split_token: null, updated_at: new Date().toISOString() })
      .eq("split_token", splitToken);
    return null;
  }

  const matchedRows = await Promise.all(
    allocatedRows.map(async (row) => {
      const { data, error } = await getDb()
        .from("ifly_requests")
        .update({
          min_hours: row.min_hours,
          max_hours: row.max_hours,
          total_cost_byn: row.total_cost_byn,
          updated_at: completedAt
        })
        .eq("id", row.id)
        .eq("split_token", splitToken)
        .select("*")
        .single();

      if (error) {
        throw new Error(`Ошибка завершения распила: ${error.message}`);
      }

      return data as BotRequest;
    })
  );

  const privateDelivery = await sendPrivateSplitCreatedMessages(matchedRows, splitToken);
  const lines = matchedRows.map((row) => `• ${userMentionHtml(row)} — ${htmlEscape(formatHours(row.min_hours, row.max_hours))}`);
  const groupNotice =
    privateDelivery.failed === 0
      ? "Всем участникам отправлены личные сообщения с дальнейшими инструкциями."
      : `Личные сообщения отправлены ${privateDelivery.sent}/${privateDelivery.sent + privateDelivery.failed} участникам. Остальным нужно открыть бота в личке.`;
  try {
    await sendHtmlMessage(
      chatId,
      threadId,
      `${tgEmojiHtml(CUSTOM_EMOJI.success)} <b>Распил успешно создан</b>\n\nУчастники:\n${lines.join("\n")}\n\n${groupNotice}`
    );
  } catch (error) {
    console.error("Telegram completion notification failed", error);
  }

  return { completedAt, splitToken, discussionLink: null, rows: matchedRows };
}

export async function cancelPendingForUser(auth: MiniappAuth, refresh = true): Promise<boolean> {
  let query: any = getDb()
    .from("ifly_requests")
    .update({ status: "cancelled", cancelled_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("chat_id", auth.context.chat_id)
    .eq("user_id", auth.user.id)
    .eq("status", "pending")
    .select("id");

  query = byThread(query, auth.context.thread_id);
  const { data, error } = await query;

  if (error) {
    throw new Error(`Ошибка отмены: ${error.message}`);
  }

  if (refresh) {
    await refreshSticky(auth.context.chat_id, auth.context.thread_id);
  }

  return (data ?? []).length > 0;
}

function stickyMessage(rows: BotRequest[]): { text: string; entities: TelegramMessageEntity[] } {
  let text = "";
  const entities: TelegramMessageEntity[] = [];
  const append = (chunk: string) => {
    text += chunk;
  };
  const appendActiveEmoji = () => {
    const offset = text.length;
    append(CUSTOM_EMOJI.active.fallback);
    entities.push({
      type: "custom_emoji",
      offset,
      length: CUSTOM_EMOJI.active.fallback.length,
      custom_emoji_id: CUSTOM_EMOJI.active.id
    });
  };
  const appendParticipant = (row: BotRequest, index: number) => {
    append(`${index + 1}. `);
    const nameOffset = text.length;
    const name = rowVisibleName(row);
    append(name);
    if (row.username && name.startsWith("@")) {
      entities.push({
        type: "mention",
        offset: nameOffset,
        length: name.length
      });
    }
    append(` | ${formatHours(row.min_hours, row.max_hours)}${requestLifetimeSuffix(row)}`);
  };

  appendActiveEmoji();
  append(" Актуальный распил iFLY");
  append("\n\n");

  if (rows.length === 0) {
    append("Пока желающих нет, но ты можешь стать первым. Создай заявку и все подтянутся 😎");
    return { text, entities };
  }

  append("Участники\n");
  rows.forEach((row, index) => {
    if (index > 0) {
      append("\n");
    }
    appendParticipant(row, index);
  });
  const totalMinHours = rows.reduce((sum, row) => sum + Number(row.min_hours), 0);
  const totalMaxHours = rows.reduce((sum, row) => sum + Number(row.max_hours), 0);
  const remainingMinHours = Math.max(0, PACKAGE_HOURS - totalMaxHours);
  const remainingMaxHours = Math.max(0, PACKAGE_HOURS - totalMinHours);
  const remainingPeople = Math.max(0, PACKAGE_PEOPLE - rows.length);
  const progress =
    totalMaxHours >= PACKAGE_HOURS
      ? "Распил собран."
      : rows.length >= PACKAGE_PEOPLE
        ? `Нужно еще ${formatHourRangeText(remainingMinHours, remainingMaxHours)}. Лимит 4 участников.`
        : `Нужно еще ${formatHourRangeText(remainingMinHours, remainingMaxHours)} (${remainingPeople} чел).`;

  append(`\n\n${progress}`);

  return { text, entities };
}

function miniappUrl(token: string): string {
  const config = getConfig();
  const path = config.miniappShortName ? `${config.botUsername}/${config.miniappShortName}` : config.botUsername;
  const url = new URL(`https://t.me/${path}`);
  url.searchParams.set("startapp", token);

  return url.toString();
}

function botAdminLink(splitToken?: string): string {
  const config = getConfig();
  const startGroup = splitToken ? `startgroup=${encodeURIComponent(splitToken)}` : "startgroup";
  return `https://t.me/${encodeURIComponent(config.botUsername)}?${startGroup}&admin=invite_users+manage_chat+delete_messages+change_info`;
}

function adminPromptMarkup(splitToken?: string) {
  return {
    inline_keyboard: [
      [
        {
          text: "Сделать админом",
          url: botAdminLink(splitToken)
        }
      ]
    ]
  };
}

function inviteParticipantsMarkup(splitToken: string) {
  return {
    inline_keyboard: [
      [
        {
          text: "Выслать приглашения",
          callback_data: `send_invites:${splitToken}`
        }
      ]
    ]
  };
}

function memberCanInviteUsers(member: TelegramChatMember | undefined): boolean {
  return member?.status === "creator" || (member?.status === "administrator" && member.can_invite_users === true);
}

async function botCanInviteUsers(chatId: number): Promise<boolean> {
  try {
    const botUserId = Number(getConfig().botToken.split(":", 1)[0]);
    const member = (await telegram("getChatMember", {
      chat_id: chatId,
      user_id: botUserId
    })) as TelegramChatMember;

    return memberCanInviteUsers(member);
  } catch (error) {
    console.error("Telegram bot rights check failed", error);
    return false;
  }
}

type TelegramApiResponse = {
  ok?: boolean;
  result?: any;
  description?: string;
  parameters?: {
    migrate_to_chat_id?: number;
    retry_after?: number;
  };
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TelegramApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "TelegramApiError";
    this.status = status;
  }
}

// A definitive Telegram verdict (400/403: chat not found, user invalid, bot
// removed) must not be retried forever as if it were a blip. Timeouts, aborts,
// network failures and 429/5xx are the genuinely transient ones.
export function isTransientTelegramError(error: unknown): boolean {
  if (error instanceof TelegramApiError) {
    return error.status === 429 || error.status >= 500;
  }

  return true;
}

async function telegram(method: string, payload: Record<string, unknown>) {
  const config = getConfig();
  const callTelegram = async (body: Record<string, unknown>) => {
    // A hung request to api.telegram.org would otherwise hold the serverless
    // function open until maxDuration and starve the webhook response.
    const response = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS)
    });
    const data = (await response.json().catch(() => null)) as TelegramApiResponse | null;
    return { response, data };
  };

  // Honor a single 429 back-off (parameters.retry_after) before giving up.
  const callWithRateLimit = async (body: Record<string, unknown>) => {
    const attempt = await callTelegram(body);
    const retryAfter = Number(attempt.data?.parameters?.retry_after);
    if (attempt.response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0) {
      await delay(Math.min(retryAfter * 1000, TELEGRAM_MAX_RETRY_AFTER_MS));
      return callTelegram(body);
    }

    return attempt;
  };

  const { response, data } = await callWithRateLimit(payload);
  if (response.ok && data?.ok) {
    return data.result;
  }

  const migrateToChatId = Number(data?.parameters?.migrate_to_chat_id);
  const oldChatId = Number(payload.chat_id);
  if (Number.isFinite(oldChatId) && Number.isFinite(migrateToChatId)) {
    await migrateChatId(oldChatId, migrateToChatId);
    const retryPayload = { ...payload, chat_id: migrateToChatId };
    const retry = await callWithRateLimit(retryPayload);
    if (retry.response.ok && retry.data?.ok) {
      return retry.data.result;
    }

    throw new TelegramApiError(retry.data?.description ?? `Telegram ${method} failed`, retry.response.status);
  }

  throw new TelegramApiError(data?.description ?? `Telegram ${method} failed`, response.status);
}

export async function sendMessage(chatId: number, threadId: number | null, text: string) {
  return telegram("sendMessage", {
    chat_id: chatId,
    message_thread_id: threadId ?? undefined,
    text
  });
}

async function botCanMessageUser(user: TelegramUser, probe = true): Promise<boolean> {
  if (user.allows_write_to_pm === true) {
    return true;
  }

  // The sendChatAction probe flashes a "typing…" bubble to the user, so only
  // run it on the write path. Read/poll paths pass probe=false to stay silent;
  // if the flag is stale the user just taps "Разрешить" once and it self-heals.
  if (!probe) {
    return false;
  }

  try {
    await telegram("sendChatAction", {
      chat_id: user.id,
      action: "typing"
    });
    return true;
  } catch {
    return false;
  }
}

async function ensureBotCanMessageUser(user: TelegramUser) {
  if (await botCanMessageUser(user)) {
    return;
  }

  throw new Error("Сначала разрешите боту писать вам в личку. Это нужно, чтобы отправить ссылку на группу распила.");
}

export async function botPrivateReady(auth: MiniappAuth): Promise<boolean> {
  return botCanMessageUser(auth.user);
}

async function answerCallbackQuery(callbackQueryId: string, text?: string, showAlert = false) {
  return telegram("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text,
    show_alert: showAlert
  });
}

async function sendHtmlMessage(chatId: number, threadId: number | null, text: string, replyMarkup?: Record<string, unknown>) {
  const payload = {
    chat_id: chatId,
    message_thread_id: threadId ?? undefined,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    reply_markup: replyMarkup
  };

  try {
    return await telegram("sendMessage", payload);
  } catch (error) {
    if (text.includes("<tg-emoji")) {
      return telegram("sendMessage", {
        ...payload,
        text: stripCustomEmojiHtml(text)
      });
    }

    throw error;
  }
}

async function sendAdminRequiredMessage(chatId: number, threadId: number | null, splitToken?: string) {
  await savePendingSplitToken(chatId, splitToken);
  await deleteAdminPromptMessages(chatId);

  const sentMessage = await sendHtmlMessage(
    chatId,
    threadId,
    "Привет!\n\nСделай меня админом и я приглашу остальных участников распила. Нажми на кнопку, выбери эту группу и подтверди права 👇",
    adminPromptMarkup(splitToken)
  );
  await appendAdminPromptMessage(chatId, Number(sentMessage?.message_id));

  return sentMessage;
}

async function sendBotAddedMessageToChat(
  chat: TelegramChat,
  threadId: number | null = null,
  actor?: TelegramUser,
  knownBotMember?: TelegramChatMember
) {
  await ensureChat(chat, threadId);

  if (memberCanInviteUsers(knownBotMember) || (await botCanInviteUsers(chat.id))) {
    const state = await getChatState(chat.id, threadId);
    const meta = chatMetaFromState(state);
    if (meta.discussion_split_token || meta.discussion_setup_completed_at) {
      await deleteAdminPromptMessages(chat.id, state);
      return;
    }
    const pendingSplitToken = pendingSplitTokenFromState(state);
    const recentSplit = pendingSplitToken ? null : await recentMatchedSplitForUser(actor);
    const splitToken = pendingSplitToken || recentSplit?.splitToken || "";

    if (splitToken) {
      if (!(await claimDiscussionSetup(chat.id, state, splitToken))) {
        return;
      }

      await deleteAdminPromptMessages(chat.id);
      try {
        await completeDiscussionSetup(chat, threadId, splitToken, recentSplit?.rows, { canInviteUsers: true, invitedBy: actor });
      } catch (error) {
        console.error("Telegram discussion setup after admin failed", error);
        await sendHtmlMessage(
          chat.id,
          threadId,
          `Супер, теперь я админ.\n\nНе смог автоматически выслать приглашения. Нажмите кнопку ниже.`,
          inviteParticipantsMarkup(splitToken)
        );
      }
      return;
    }

    if (isFreshIso(meta.discussion_setup_completed_at, CHAT_EVENT_DEBOUNCE_MS)) {
      await deleteAdminPromptMessages(chat.id);
      return;
    }

    if (!(await claimAdminReadyNotice(chat.id, state))) {
      return;
    }

    await deleteAdminPromptMessages(chat.id);
    await sendHtmlMessage(
      chat.id,
      threadId,
      "Супер, теперь я админ.\n\nНе нашел свежий распил за последние 24 часа по участнику группы. Отправьте код распила командой <code>/add CODE</code>."
    );
    return;
  }

  await sendAdminRequiredMessage(chat.id, threadId);
}

async function sendBotAddedMessage(message: TelegramMessage) {
  await ensureChat(message.chat, message.message_thread_id ?? null);
  await appendAdminPromptMessage(message.chat.id, message.message_id);
  await sendBotAddedMessageToChat(message.chat, message.message_thread_id ?? null, message.from);
}

async function handleBotChatMemberUpdate(memberUpdate: TelegramChatMemberUpdated) {
  const oldMember = memberUpdate.old_chat_member;
  const newMember = memberUpdate.new_chat_member;
  const oldStatus = oldMember?.status;
  const newStatus = newMember?.status;

  if (!memberUpdate.chat?.id || memberUpdate.chat.type === "private") {
    return;
  }

  if (await isConfiguredMainChat(memberUpdate.chat.id)) {
    return;
  }

  const wasOutsideChat = oldStatus === "left" || oldStatus === "kicked" || !oldStatus;
  const isInsideChat = newStatus === "member" || newStatus === "administrator" || newStatus === "restricted";
  const becameAdmin = oldStatus !== "administrator" && newStatus === "administrator";
  const lostAdmin = oldStatus === "administrator" && newStatus !== "administrator";
  const invitePermissionChanged = newStatus === "administrator" && oldMember?.can_invite_users !== newMember?.can_invite_users;

  if ((wasOutsideChat && isInsideChat) || becameAdmin || lostAdmin || invitePermissionChanged) {
    await sendBotAddedMessageToChat(memberUpdate.chat, null, memberUpdate.from, newMember);
  }
}

async function createDiscussionInviteLink(chatId: number, splitToken: string): Promise<string | null> {
  try {
    const result = await telegram("createChatInviteLink", {
      chat_id: chatId,
      name: `Raspil ${splitToken}`.slice(0, 32),
      member_limit: 16
    });

    return typeof result?.invite_link === "string" ? result.invite_link : null;
  } catch (error) {
    console.error("Telegram invite link creation failed", error);
    return null;
  }
}

async function setDiscussionChatTitle(chatId: number, splitToken: string, totalHours: number) {
  try {
    await telegram("setChatTitle", {
      chat_id: chatId,
      title: `Распил iFLY (#${splitToken}) · ${formatHourCount(totalHours)}ч`.slice(0, 128)
    });
  } catch (error) {
    console.error("Telegram chat title update failed", error);
  }
}

function fallbackDiscussionLink(chat: TelegramChat, messageId?: number): string | null {
  if (chat.username) {
    return `https://t.me/${encodeURIComponent(chat.username)}`;
  }

  const chatId = String(chat.id);
  if (messageId && chatId.startsWith("-100")) {
    return `https://t.me/c/${chatId.slice(4)}/${messageId}`;
  }

  return null;
}

async function saveDiscussionLink(splitToken: string, discussionLink: string) {
  const { error } = await getDb()
    .from("ifly_requests")
    .update({ discussion_link: discussionLink, updated_at: new Date().toISOString() })
    .eq("split_token", splitToken)
    .eq("status", "matched");

  if (error) {
    throw new Error(`Ошибка ссылки обсуждения: ${error.message}`);
  }
}

async function sendPrivateHtmlToRows(rows: BotRequest[], text: string): Promise<{ sent: number; failed: number }> {
  const uniqueRows = [...new Map(rows.map((row) => [Number(row.user_id), row])).values()];
  let sent = 0;
  let failed = 0;

  await Promise.all(
    uniqueRows.map(async (row) => {
      try {
        await sendHtmlMessage(row.user_id, null, text);
        sent += 1;
      } catch (error) {
        failed += 1;
        console.error(`Telegram private message failed for ${row.user_id}`, error);
      }
    })
  );

  return { sent, failed };
}

function rowsWithoutUser(rows: BotRequest[], user: TelegramUser | undefined): BotRequest[] {
  return user?.id ? rows.filter((row) => Number(row.user_id) !== Number(user.id)) : rows;
}

async function sendPrivateSplitCreatedMessages(rows: BotRequest[], splitToken: string): Promise<{ sent: number; failed: number }> {
  const totalHours = totalRequestHours(rows);
  const totalCost = totalRequestCost(rows);
  const participants = rows.map((row) => `• ${formatParticipantLine(row)}`).join("\n");
  const summaryText = `${tgEmojiHtml(CUSTOM_EMOJI.success)} <b>Распил успешно создан</b>\n\nУчастники:\n${participants}\n\nИтого: ${htmlEscape(formatHourCount(totalHours))} часов, ${htmlEscape(formatMoney(totalCost))}.\nКод: <code>${htmlEscape(splitToken)}</code>`;
  const instructionText = `${tgEmojiHtml(CUSTOM_EMOJI.green)} <b>Создайте группу</b> ${tgEmojiHtml(CUSTOM_EMOJI.green)}\n\nДля отдельного обсуждения:\n1. Создайте группу.\n2. Добавьте @${htmlEscape(getConfig().botUsername)}.\n3. Дайте боту права администратора. Он сам попросит нужные права.\n\nПосле этого бот автоматически отправит приглашение участникам распила.\n\nМожете создать группу с участниками самостоятельно, если хотите.`;

  const delivery = await sendPrivateHtmlToRows(rows, summaryText);
  await sendPrivateHtmlToRows(rows, instructionText);
  return delivery;
}

async function sendPrivateDiscussionLinks(rows: BotRequest[], discussionLink: string, splitToken: string, invitedBy?: TelegramUser) {
  const recipientRows = rowsWithoutUser(rows, invitedBy);
  if (recipientRows.length === 0) {
    return;
  }

  const totalHours = totalRequestHours(rows);
  const totalCost = totalRequestCost(rows);
  const inviterText = telegramUserMentionHtml(invitedBy);
  const participants = rows
    .map((row) => `• ${userMentionHtml(row)} — ${htmlEscape(formatHours(row.min_hours, row.max_hours))}, ${htmlEscape(formatRequestCost(row))}, ${htmlEscape(helmetLabel(row))}`)
    .join("\n");
  const invitedByText = inviterText ? `\nПригласил: ${inviterText}` : "";
  const text = `${tgEmojiHtml(CUSTOM_EMOJI.chat)} <b>Вас пригласили в группу распила</b>${invitedByText}\n\nСсылка на группу\n${htmlEscape(discussionLink)}\n\nУчастники:\n${participants}\n\nИтого: ${htmlEscape(formatHourCount(totalHours))} часов, ${htmlEscape(formatMoney(totalCost))}.\nКод: <code>${htmlEscape(splitToken)}</code>`;

  await sendPrivateHtmlToRows(recipientRows, text);
}

function iflyProfileText(profile: IflyUserProfile | undefined): string {
  const fields = [profile?.full_name, profile?.phone, profile?.email].filter((value): value is string => Boolean(value));
  return fields.map((value) => htmlEscape(value)).join(", ");
}

function hasIflyProfileData(profile: IflyUserProfile | undefined): boolean {
  return Boolean(profile?.full_name || profile?.phone || profile?.email);
}

async function discussionMessageText(splitRows: BotRequest[], splitToken: string, discussionLink: string | null): Promise<string> {
  const totalHours = totalRequestHours(splitRows);
  const totalCost = totalRequestCost(splitRows);
  const profileMap = await profilesByUserIds(splitRows.map((row) => row.user_id));
  const lines = splitRows.map((row) => {
    const profileText = iflyProfileText(profileMap.get(Number(row.user_id)));
    return profileText ? `• ${formatParticipantLine(row)}\n  ${profileText}` : `• ${formatParticipantLine(row)}`;
  });
  const missingProfileRows = splitRows.filter((row) => !hasIflyProfileData(profileMap.get(Number(row.user_id))));
  const missingProfileText =
    missingProfileRows.length > 0
      ? `\n\n<b>Нужны данные iFLY</b>\n${missingProfileRows.map((row) => userMentionHtml(row)).join(", ")} — напишите, как вас найти в учетке iFLY (ФИО/телефон/имейл). Это нужно при покупке.`
      : "";
  const discussionText = discussionLink
    ? ""
    : "\n\nСсылка недоступна для обычной приватной группы без прав на приглашение, используйте этот чат для обсуждения.";

  return `${tgEmojiHtml(CUSTOM_EMOJI.success)} <b>Обсуждение распила</b>\n\nУчастники:\n${lines.join("\n")}\n\nИтого: ${htmlEscape(formatHourCount(totalHours))} часов, ${htmlEscape(formatMoney(totalCost))}.\nКод: <code>${htmlEscape(splitToken)}</code>${discussionText}${missingProfileText}`;
}

async function sendExistingDiscussionNotice(chatId: number, threadId: number | null, splitToken: string, splitRows: BotRequest[], discussionLink: string) {
  const lines = splitRows.map((row) => `• ${userMentionHtml(row)} — ${htmlEscape(formatHours(row.min_hours, row.max_hours))}`);
  await sendHtmlMessage(
    chatId,
    threadId,
    `По вашему распилу группа уже создана: <a href="${htmlEscape(discussionLink)}">открыть</a>\n\nСсылка\n${htmlEscape(discussionLink)}\n\nУчастники:\n${lines.join("\n")}\n\nКод: <code>${htmlEscape(splitToken)}</code>`
  );
}

async function repostDiscussionMessage(chat: TelegramChat, threadId: number | null, splitToken: string) {
  const splitRows = await requestsBySplitToken(splitToken);
  if (splitRows.length === 0) {
    return;
  }

  const state = await getChatState(chat.id, threadId).catch(() => null);
  const meta = chatMetaFromState(state);
  const oldMessageId = Number(meta.discussion_message_id);
  if (Number.isFinite(oldMessageId) && oldMessageId > 0) {
    try {
      await telegram("deleteMessage", { chat_id: chat.id, message_id: oldMessageId });
    } catch (error) {
      console.error("Telegram discussion message cleanup failed", error);
    }
  }

  const discussionLink = splitRows.find((row) => row.discussion_link)?.discussion_link ?? fallbackDiscussionLink(chat);
  const messageText = await discussionMessageText(splitRows, splitToken, discussionLink);
  const sentMessage = await sendHtmlMessage(chat.id, threadId, messageText);
  await markDiscussionSetupCompleted(chat.id, splitToken, Number(sentMessage?.message_id));
}

async function completeDiscussionSetup(
  chat: TelegramChat,
  threadId: number | null,
  splitToken: string,
  rows?: BotRequest[],
  options: { canInviteUsers?: boolean; invitedBy?: TelegramUser } = {}
) {
  const chatState = await getChatState(chat.id, threadId).catch(() => null);
  const chatMeta = chatMetaFromState(chatState);
  if (chatMeta.discussion_split_token && chatMeta.discussion_split_token !== splitToken) {
    await sendMessage(chat.id, threadId, `Эта группа уже привязана к распилу ${chatMeta.discussion_split_token}.`);
    return;
  }

  const splitRows = rows ?? (await requestsBySplitToken(splitToken));
  if (splitRows.length === 0) {
    await clearPendingSplitToken(chat.id, splitToken);
    await sendMessage(chat.id, threadId, "Распил не найден, еще не собран или старше 24 часов.");
    return;
  }

  const existingDiscussionLink = splitRows.find((row) => row.discussion_link)?.discussion_link ?? "";
  if (existingDiscussionLink) {
    await sendExistingDiscussionNotice(chat.id, threadId, splitToken, splitRows, existingDiscussionLink);
    await clearPendingSplitToken(chat.id, splitToken);
    return;
  }

  if (!options.canInviteUsers && !(await botCanInviteUsers(chat.id))) {
    await sendAdminRequiredMessage(chat.id, threadId, splitToken);
    return;
  }

  const totalHours = totalRequestHours(splitRows);
  await setDiscussionChatTitle(chat.id, splitToken, totalHours);

  let discussionLink = (await createDiscussionInviteLink(chat.id, splitToken)) ?? fallbackDiscussionLink(chat);
  if (discussionLink) {
    await saveDiscussionLink(splitToken, discussionLink);
    await sendPrivateDiscussionLinks(splitRows, discussionLink, splitToken, options.invitedBy);
  }

  const messageText = await discussionMessageText(splitRows, splitToken, discussionLink);
  const sentMessage = await sendHtmlMessage(
    chat.id,
    threadId,
    messageText
  );

  if (!discussionLink) {
    discussionLink = fallbackDiscussionLink(chat, Number(sentMessage?.message_id));
    if (discussionLink) {
      await saveDiscussionLink(splitToken, discussionLink);
      await sendPrivateDiscussionLinks(splitRows, discussionLink, splitToken, options.invitedBy);
    }
  }

  await clearPendingSplitToken(chat.id, splitToken);
  await markDiscussionSetupCompleted(chat.id, splitToken, Number(sentMessage?.message_id));
}

async function handleAddCommand(message: TelegramMessage, text: string) {
  await ensureChat(message.chat, message.message_thread_id ?? null);

  const match = text.match(/^\/add(?:@\w+)?(?:\s+([A-Za-z0-9_-]+))?/);
  const splitToken = match?.[1]?.trim().toUpperCase() ?? "";
  if (!splitToken) {
    await sendMessage(message.chat.id, message.message_thread_id ?? null, "Укажите код распила: /add CODE");
    return;
  }

  const rows = await requestsBySplitToken(splitToken);
  if (rows.length === 0) {
    await sendMessage(message.chat.id, message.message_thread_id ?? null, "Распил не найден, еще не собран или старше 24 часов.");
    return;
  }

  if (message.chat.id === rows[0].chat_id) {
    await sendHtmlMessage(
      message.chat.id,
      message.message_thread_id ?? null,
      `Создайте отдельную группу для распила, добавьте @${htmlEscape(getConfig().botUsername)} и напишите там <code>/add ${htmlEscape(splitToken)}</code>.`
    );
    return;
  }

  await completeDiscussionSetup(message.chat, message.message_thread_id ?? null, splitToken, rows, { invitedBy: message.from });
}

function randomFakeHours(): { minHours: number; maxHours: number } {
  const values = [1, 1.5, 2, 2.5];
  const minHours = values[Math.floor(Math.random() * values.length)];

  if (Math.random() < 0.5) {
    return { minHours, maxHours: minHours };
  }

  const maxCandidates = values.filter((value) => value > minHours);
  const maxHours = maxCandidates.length > 0 ? maxCandidates[Math.floor(Math.random() * maxCandidates.length)] : minHours;
  return { minHours, maxHours };
}

async function handleFakeCommand(message: TelegramMessage, text: string) {
  await ensureChat(message.chat, message.message_thread_id ?? null);

  const match = text.match(/^\/fake(?:@\w+)?(?:\s+(\d+))?/);
  const count = Math.max(0, Math.min(PACKAGE_PEOPLE, Number(match?.[1] ?? 3)));
  const threadId = message.message_thread_id ?? null;

  let deleteQuery: any = getDb()
    .from("ifly_requests")
    .delete()
    .eq("chat_id", message.chat.id)
    .eq("status", "pending")
    .lt("user_id", 0);
  deleteQuery = byThread(deleteQuery, threadId);
  const { error: deleteError } = await deleteQuery;

  if (deleteError) {
    throw new Error(`Ошибка очистки fake-заявок: ${deleteError.message}`);
  }

  if (count === 0) {
    await refreshSticky(message.chat.id, threadId);
    await sendMessage(message.chat.id, threadId, "Fake-заявки очищены.");
    return;
  }

  const now = new Date().toISOString();
  const rows = Array.from({ length: count }, (_, index) => {
    const { minHours, maxHours } = randomFakeHours();
    const needsHelmet = Math.random() < 0.35;
    return {
      chat_id: message.chat.id,
      thread_id: threadId,
      user_id: -900000000000 - index,
      username: null,
      first_name: `Тест ${index + 1}`,
      last_name: null,
      min_hours: minHours,
      max_hours: maxHours,
      needs_helmet: needsHelmet,
      total_cost_byn: calculateCost(maxHours, needsHelmet),
      target_date: todayLocal(),
      expires_on: null,
      status: "pending",
      created_at: now,
      updated_at: now
    };
  });

  const { error } = await getDb().from("ifly_requests").insert(rows);
  if (error) {
    throw new Error(`Ошибка создания fake-заявок: ${error.message}`);
  }

  await refreshSticky(message.chat.id, threadId);
  await sendMessage(message.chat.id, threadId, `Создано fake-заявок: ${count}.`);
}

async function handleCallbackQuery(callback: TelegramCallbackQuery) {
  const data = callback.data ?? "";
  const message = callback.message;
  if (!message?.chat) {
    await answerCallbackQuery(callback.id);
    return;
  }

  if (!data.startsWith("send_invites")) {
    await answerCallbackQuery(callback.id);
    return;
  }

  if (await shouldIgnoreConfiguredMainChatThread(message.chat.id, message.message_thread_id ?? null)) {
    await answerCallbackQuery(callback.id);
    return;
  }

  const splitTokenFromButton = data.split(":")[1]?.trim().toUpperCase() ?? "";
  const pendingSplitToken = pendingSplitTokenFromState(await getChatState(message.chat.id, message.message_thread_id ?? null));
  const splitToken = splitTokenFromButton || pendingSplitToken;
  if (!splitToken) {
    await answerCallbackQuery(callback.id, "Сначала отправьте код распила: /add CODE", true);
    await sendHtmlMessage(message.chat.id, message.message_thread_id ?? null, "Сначала отправьте код распила командой <code>/add CODE</code>.");
    return;
  }

  await answerCallbackQuery(callback.id, "Высылаю приглашения");
  await completeDiscussionSetup(message.chat, message.message_thread_id ?? null, splitToken, undefined, { invitedBy: callback.from });
}

function isDeleteMessageUpdate(update: any): boolean {
  return Boolean(
    update.deleted_business_messages ||
      update.deleted_message ||
      update.deleted_messages ||
      update.message_deleted ||
      update.message_deleted_id ||
      update.message_deleted_ids
  );
}

function isDeleteServiceMessage(message: TelegramMessage): boolean {
  // pinned_message is the service message our own pinChatMessage produces;
  // handling it would trigger a pointless extra sticky edit.
  return Boolean(message.delete_chat_photo || message.message_auto_delete_timer_changed || message.pinned_message);
}

export async function refreshSticky(chatId: number, threadId: number | null) {
  chatId = await canonicalChatId(chatId);
  const state = await getChatState(chatId, threadId);
  const rows = await pendingRequests(chatId, threadId);
  const token = await createLaunchContext(chatId, threadId, state?.title ?? null);
  const hasRequests = rows.length > 0;
  const buttonText = hasRequests ? "Открыть / Вписаться!" : "Создать распил";
  const buttonEmoji = hasRequests ? CUSTOM_EMOJI.edit : CUSTOM_EMOJI.create;
  const reply_markup = {
    inline_keyboard: [
      [
        {
          text: buttonText,
          icon_custom_emoji_id: buttonEmoji.id,
          url: miniappUrl(token)
        }
      ]
    ]
  };
  const fallback_reply_markup = {
    inline_keyboard: [
      [
        {
          text: `${buttonEmoji.fallback} ${buttonText}`,
          url: miniappUrl(token)
        }
      ]
    ]
  };
  const sticky = stickyMessage(rows);
  const previousStickyId = state?.sticky_message_id ?? null;
  const meta = chatMetaFromState(state);

  // Once the sticky is pinned it stays visible without moving, so update it in
  // place. That removes the delete+resend cycle that hit flood control and
  // buried the button whenever a repost was throttled or lost. The pin is only
  // trusted for STICKY_PIN_TTL_MS: a manual unpin leaves no trace in the API,
  // so re-posting periodically is the only way to recover the pinned slot.
  const pinIsFresh = meta.sticky_pinned && isFreshIso(meta.sticky_pinned_at, STICKY_PIN_TTL_MS);
  if (previousStickyId && pinIsFresh) {
    try {
      await editStickyMessage(chatId, previousStickyId, sticky, reply_markup, fallback_reply_markup);
      return;
    } catch (error) {
      if (isMessageUnchangedError(error)) {
        return;
      }

      // Pinned message is gone or no longer editable: fall through and repost.
      console.error("Telegram sticky edit failed, reposting", error);
    }
  }

  // Claim the repost so two concurrent webhooks can't both send-and-pin and
  // leave an orphaned pinned message that nothing ever edits again.
  if (isFreshIso(meta.sticky_repost_at, STICKY_REPOST_CLAIM_MS)) {
    return;
  }

  const claimedMeta: ChatMetaState = { ...meta, sticky_repost_at: new Date().toISOString() };
  if (!(await saveChatMetaIfCurrent(chatId, state?.sticky_text ?? null, claimedMeta).catch(() => false))) {
    return;
  }

  // Send the new sticky BEFORE removing the old one: if the send fails the
  // chat keeps its existing button instead of being left with no miniapp entry.
  let result;
  try {
    result = await telegram("sendMessage", {
      chat_id: chatId,
      message_thread_id: threadId ?? undefined,
      text: sticky.text,
      entities: sticky.entities,
      disable_notification: true,
      reply_markup
    });
  } catch {
    result = await telegram("sendMessage", {
      chat_id: chatId,
      message_thread_id: threadId ?? undefined,
      text: sticky.text,
      disable_notification: true,
      reply_markup: fallback_reply_markup
    });
  }

  const resolvedChatId = Number(result?.chat?.id) || chatId;
  await getDb()
    .from("ifly_chats")
    .update({ sticky_message_id: result.message_id, updated_at: new Date().toISOString() })
    .eq("chat_id", resolvedChatId);

  // Pinning needs the can_pin_messages right. If it fails we keep the previous
  // repost-on-every-message behaviour so the button stays reachable.
  let pinned = false;
  try {
    await telegram("pinChatMessage", {
      chat_id: resolvedChatId,
      message_id: result.message_id,
      disable_notification: true
    });
    pinned = true;
  } catch (error) {
    console.error("Telegram sticky pin failed", error);
  }

  const nextMeta: ChatMetaState = { ...claimedMeta, sticky_pinned: pinned };
  nextMeta.sticky_pinned_at = pinned ? new Date().toISOString() : undefined;
  delete nextMeta.sticky_repost_at;
  await saveChatMeta(resolvedChatId, nextMeta).catch((error) => console.error("Sticky pin state save failed", error));

  if (previousStickyId && previousStickyId !== result.message_id) {
    try {
      await telegram("deleteMessage", { chat_id: resolvedChatId, message_id: previousStickyId });
    } catch (error) {
      console.error("Telegram old sticky cleanup failed", error);
    }
  }
}

export function isMessageUnchangedError(error: unknown): boolean {
  return error instanceof Error && error.message.toLowerCase().includes("message is not modified");
}

export function isCustomEmojiRejectedError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }

  // "entit" covers both Telegram spellings: "can't parse entities" and "entity".
  const description = error.message.toLowerCase();
  return description.includes("custom_emoji") || description.includes("custom emoji") || description.includes("entit");
}

async function editStickyMessage(
  chatId: number,
  messageId: number,
  sticky: { text: string; entities: TelegramMessageEntity[] },
  replyMarkup: Record<string, unknown>,
  fallbackReplyMarkup: Record<string, unknown>
) {
  try {
    return await telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: sticky.text,
      entities: sticky.entities,
      reply_markup: replyMarkup
    });
  } catch (error) {
    // Only retry what the plain-text fallback can actually fix (custom emoji
    // rejected by the client). A missing message or lost rights must surface
    // so the caller reposts instead of burning a second doomed API call.
    if (!isCustomEmojiRejectedError(error)) {
      throw error;
    }

    return telegram("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: sticky.text,
      reply_markup: fallbackReplyMarkup
    });
  }
}

async function claimTelegramUpdate(updateId: unknown): Promise<boolean> {
  const id = Number(updateId);
  if (!Number.isFinite(id)) {
    return true;
  }

  const { error } = await getDb().from("ifly_processed_updates").insert({ update_id: id });
  if (!error) {
    return true;
  }

  // 23505 = unique_violation: this update_id was already claimed, so a prior
  // delivery handled it. Any other error: fail open and process rather than
  // silently drop the update.
  if ((error as { code?: string }).code === "23505") {
    return false;
  }

  console.error("Telegram update claim failed", error);
  return true;
}

export async function handleTelegramUpdate(update: any) {
  if (isDeleteMessageUpdate(update)) {
    return;
  }

  // Telegram re-delivers any update it did not get a 200 for; claim-at-start
  // makes reprocessing at-most-once so retries can't duplicate stickers/invites.
  if (!(await claimTelegramUpdate(update.update_id))) {
    return;
  }

  const callbackQuery = update.callback_query as TelegramCallbackQuery | undefined;
  if (callbackQuery?.id) {
    await handleCallbackQuery(callbackQuery);
    return;
  }

  const myChatMember = update.my_chat_member as TelegramChatMemberUpdated | undefined;
  if (myChatMember?.chat) {
    await handleBotChatMemberUpdate(myChatMember);
    return;
  }

  if (update.edited_message && !update.message) {
    return;
  }

  const message = update.message as TelegramMessage | undefined;
  if (!message?.chat) {
    return;
  }

  if (isDeleteServiceMessage(message)) {
    return;
  }

  if (message.migrate_to_chat_id) {
    await migrateChatId(message.chat.id, message.migrate_to_chat_id);
    return;
  }

  if (message.migrate_from_chat_id) {
    await migrateChatId(message.migrate_from_chat_id, message.chat.id);
  }

  const config = getConfig();
  const chatId = message.chat.id;
  const threadId = message.message_thread_id ?? null;
  const text = message.text?.trim() ?? "";
  const botUsername = config.botUsername.toLowerCase();
  const botWasAdded = message.new_chat_members?.some(
    (member) => member.is_bot && member.username?.toLowerCase() === botUsername
  );
  const startGroupMatch = text.match(/^\/start(?:@\w+)?\s+([A-Za-z0-9_-]+)$/);

  if (message.chat.type === "private") {
    if (text.startsWith("/start") || message.write_access_allowed) {
      await sendMessage(chatId, null, "Готово. Теперь я смогу прислать ссылку на группу распила, когда заявка соберется.");
      return;
    }

    const emojiReply = customEmojiReply(message);
    if (emojiReply) {
      await sendMessage(chatId, null, emojiReply);
      return;
    }
  }

  const configuredMainChat = message.chat.type === "private" ? false : await isConfiguredMainChat(chatId);
  const mainChat = configuredMainChat && threadId === config.mainThreadId;
  if (configuredMainChat && !mainChat) {
    return;
  }

  if (botWasAdded) {
    await sendBotAddedMessage(message);
    return;
  }

  if (text.startsWith("/add")) {
    await handleAddCommand(message, text);
    return;
  }

  if (text.startsWith("/fake") && mainChat) {
    if (await isChatAdmin(chatId, message.from?.id)) {
      await handleFakeCommand(message, text);
    }
    return;
  }

  if (startGroupMatch && !mainChat) {
    await handleAddCommand(message, `/add ${startGroupMatch[1]}`);
    return;
  }

  if (!mainChat) {
    if (message.chat.type !== "private" && message.from && (await botCanInviteUsers(chatId))) {
      await ensureChat(message.chat, threadId);
      const state = await getChatState(chatId, threadId);
      const meta = chatMetaFromState(state);
      if (meta.discussion_split_token || meta.discussion_setup_completed_at) {
        const splitToken = meta.discussion_split_token || meta.discussion_setup_claim_token || pendingSplitTokenFromState(state);
        const newHumanMembers = message.new_chat_members?.filter((member) => !member.is_bot) ?? [];
        if (splitToken && newHumanMembers.length > 0) {
          await repostDiscussionMessage(message.chat, threadId, splitToken);
        }
        return;
      }
      const pendingSplitToken = pendingSplitTokenFromState(state);
      const recentSplit = pendingSplitToken ? null : await recentMatchedSplitForUser(message.from);
      const splitToken = pendingSplitToken || recentSplit?.splitToken || "";

      if (splitToken) {
        if (!(await claimDiscussionSetup(chatId, state, splitToken))) {
          return;
        }

        try {
          await completeDiscussionSetup(message.chat, threadId, splitToken, recentSplit?.rows, { canInviteUsers: true, invitedBy: message.from });
        } catch (error) {
          console.error("Telegram discussion setup from group message failed", error);
          await sendHtmlMessage(
            chatId,
            threadId,
            "Не смог автоматически выслать приглашения. Нажмите кнопку ниже.",
            inviteParticipantsMarkup(splitToken)
          );
        }
        return;
      }
    }

    if (message.chat.type === "private") {
      await sendMessage(chatId, null, "Откройте создание запроса через кнопку в рабочем чате.");
    }
    return;
  }

  await ensureChat(message.chat, threadId);

  await refreshSticky(chatId, threadId);
}

export function responseError(error: unknown, status = 400): Response {
  if (status >= 500) {
    console.error(error);
    return Response.json({ detail: "Internal server error" }, { status });
  }

  return Response.json({ detail: jsonError(error) }, { status });
}
