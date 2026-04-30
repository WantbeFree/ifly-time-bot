import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.8";

type Config = {
  appTimezone: string;
  allowedGroupId: number | null;
  botToken: string;
  botUsername: string;
  initDataMaxAgeSeconds: number;
  miniappShortName: string;
  supabaseServiceRoleKey: string;
  supabaseUrl: string;
  webhookSecret: string;
  webappBaseUrl: string;
};

type TelegramChat = {
  id: number;
  title?: string;
  type?: string;
};

type TelegramUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
};

type TelegramMessage = {
  message_id: number;
  message_thread_id?: number;
  chat: TelegramChat;
  from?: TelegramUser;
  text?: string;
};

type TelegramUpdate = {
  message?: TelegramMessage;
  edited_message?: TelegramMessage;
};

type LaunchContext = {
  token: string;
  chat_id: number;
  thread_id: number | null;
  created_by: number | null;
  expires_at: string;
};

type RequestRow = {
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
  status: string;
  created_at: string;
};

const encoder = new TextEncoder();
const TARGET_HOURS = 10;
const CREATE_BUTTON_TEXT = "✏️ Создать запрос";

let cachedDb: SupabaseClient | null = null;

function getEnv(name: string, fallback = ""): string {
  return Deno.env.get(name) ?? fallback;
}

async function readConfig(): Promise<Config> {
  const supabaseUrl = getEnv("SUPABASE_URL");
  const supabaseServiceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");

  const missing = [
    ["SUPABASE_URL", supabaseUrl],
    ["SUPABASE_SERVICE_ROLE_KEY", supabaseServiceRoleKey],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missing.length) {
    throw new Error(`Missing env: ${missing.join(", ")}`);
  }

  const configRows = await readConfigRows(supabaseUrl, supabaseServiceRoleKey);
  const read = (key: string, fallback = "") => getEnv(key) || configRows[key] || fallback;
  const botToken = read("TELEGRAM_BOT_TOKEN");
  const webappBaseUrl = read("WEBAPP_BASE_URL");
  const allowedGroupIdRaw = read("ALLOWED_GROUP_ID");
  const initDataMaxAgeRaw = Number(read("INIT_DATA_MAX_AGE_SECONDS", "86400"));

  const customMissing = [
    ["TELEGRAM_BOT_TOKEN", botToken],
    ["WEBAPP_BASE_URL", webappBaseUrl],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (customMissing.length) {
    throw new Error(`Missing config: ${customMissing.join(", ")}`);
  }

  return {
    appTimezone: read("APP_TIMEZONE", "Europe/Minsk"),
    allowedGroupId: allowedGroupIdRaw ? Number(allowedGroupIdRaw) : null,
    botToken,
    botUsername: read("BOT_USERNAME", "raspiliflybot").replace(/^@/, ""),
    initDataMaxAgeSeconds: Number.isFinite(initDataMaxAgeRaw) ? initDataMaxAgeRaw : 86400,
    miniappShortName: read("MINIAPP_SHORT_NAME"),
    supabaseServiceRoleKey,
    supabaseUrl,
    webhookSecret: read("WEBHOOK_SECRET"),
    webappBaseUrl: webappBaseUrl.replace(/\/+$/, ""),
  };
}

async function readConfigRows(supabaseUrl: string, serviceRoleKey: string): Promise<Record<string, string>> {
  const { data, error } = await dbFromSecrets(supabaseUrl, serviceRoleKey)
    .from("ifly_bot_config")
    .select("key, value");

  if (error) {
    throw new Error(`config read failed: ${error.message}`);
  }

  return Object.fromEntries((data ?? []).map((row: { key: string; value: string }) => [row.key, row.value]));
}

function dbFromSecrets(supabaseUrl: string, serviceRoleKey: string): SupabaseClient {
  if (!cachedDb) {
    cachedDb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });
  }
  return cachedDb;
}

function db(config: Config): SupabaseClient {
  return dbFromSecrets(config.supabaseUrl, config.supabaseServiceRoleKey);
}

function corsHeaders(config?: Config): HeadersInit {
  return {
    "Access-Control-Allow-Origin": config?.webappBaseUrl ?? "*",
    "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey",
    "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
  };
}

function json(data: unknown, status = 200, config?: Config): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: corsHeaders(config),
  });
}

function errorJson(status: number, detail: string, config?: Config): Response {
  return json({ detail }, status, config);
}

function suffixPath(url: URL): string {
  const marker = "/ifly-time-bot";
  const index = url.pathname.indexOf(marker);
  if (index === -1) {
    return url.pathname || "/";
  }
  return url.pathname.slice(index + marker.length) || "/";
}

function nowIso(): string {
  return new Date().toISOString();
}

function localDate(config: Config, date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: config.appTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function asNumber(value: number | string): number {
  return typeof value === "number" ? value : Number(value);
}

function formatHours(min: number | string, max: number | string): string {
  const left = asNumber(min);
  const right = asNumber(max);
  const format = (value: number) => value.toFixed(1).replace(/\.0$/, "");
  return left === right ? `${format(left)}ч` : `${format(left)}-${format(right)}ч`;
}

function displayName(row: Pick<RequestRow, "username" | "first_name" | "last_name" | "user_id">): string {
  if (row.username) {
    return row.username;
  }
  const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
  return name || String(row.user_id);
}

function futureDateSuffix(config: Config, targetDate: string): string {
  return targetDate > localDate(config) ? ` с ${targetDate}` : "";
}

function makeToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function makeLaunchUrl(config: Config, token: string): string {
  if (config.miniappShortName) {
    return `https://t.me/${config.botUsername}/${config.miniappShortName}?startapp=${token}`;
  }
  return `${config.webappBaseUrl}?tgWebAppStartParam=${encodeURIComponent(token)}`;
}

function makeKeyboard(config: Config, token: string, forcePlainUrl = false): Record<string, unknown> {
  if (config.miniappShortName || forcePlainUrl) {
    return {
      inline_keyboard: [[{ text: CREATE_BUTTON_TEXT, url: makeLaunchUrl(config, token) }]],
    };
  }

  return {
    inline_keyboard: [[{
      text: CREATE_BUTTON_TEXT,
      web_app: { url: makeLaunchUrl(config, token) },
    }]],
  };
}

function withThread(payload: Record<string, unknown>, threadId: number | null): Record<string, unknown> {
  if (threadId !== null) {
    payload.message_thread_id = threadId;
  }
  return payload;
}

async function telegram<T = unknown>(config: Config, method: string, payload: Record<string, unknown>): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${config.botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  const body = await response.json().catch(() => null) as { ok?: boolean; result?: T; description?: string } | null;
  if (!response.ok || !body?.ok) {
    throw new Error(`${method}: ${body?.description ?? response.statusText}`);
  }

  return body.result as T;
}

async function ensureChat(config: Config, chat: TelegramChat, threadId: number | null): Promise<void> {
  const { error } = await db(config).from("ifly_chats").upsert({
    chat_id: chat.id,
    title: chat.title ?? null,
    type: chat.type ?? null,
    thread_id: threadId,
  }, { onConflict: "chat_id" });

  if (error) {
    throw new Error(`chat upsert failed: ${error.message}`);
  }
}

async function getChatState(config: Config, chatId: number): Promise<{ sticky_message_id: number | null } | null> {
  const { data, error } = await db(config)
    .from("ifly_chats")
    .select("sticky_message_id")
    .eq("chat_id", chatId)
    .maybeSingle();

  if (error) {
    throw new Error(`chat read failed: ${error.message}`);
  }

  return data;
}

async function createLaunchContext(
  config: Config,
  chatId: number,
  threadId: number | null,
  createdBy: number | null,
): Promise<string> {
  await db(config).from("ifly_launch_contexts").delete().lt("expires_at", nowIso());

  const token = makeToken();
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await db(config).from("ifly_launch_contexts").insert({
    token,
    chat_id: chatId,
    thread_id: threadId,
    created_by: createdBy,
    expires_at: expiresAt,
  });

  if (error) {
    throw new Error(`launch context insert failed: ${error.message}`);
  }

  return token;
}

async function pendingRequests(config: Config, chatId: number, threadId: number | null): Promise<RequestRow[]> {
  let query = db(config)
    .from("ifly_requests")
    .select("id, chat_id, thread_id, user_id, username, first_name, last_name, min_hours, max_hours, target_date, status, created_at")
    .eq("chat_id", chatId)
    .eq("status", "pending");

  query = threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
  const { data, error } = await query
    .order("target_date", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    throw new Error(`pending requests failed: ${error.message}`);
  }

  return data ?? [];
}

function makeStickyText(config: Config, requests: RequestRow[]): string {
  const header = "Распил пакетов 🪛\n📋 Текущие запросы:";
  if (!requests.length) {
    return `${header}\nНет активных запросов.`;
  }

  const lines = requests.map((row) =>
    `- ${displayName(row)}: ${formatHours(row.min_hours, row.max_hours)}${futureDateSuffix(config, row.target_date)}`
  );

  return `${header}\n${lines.join("\n")}`;
}

async function writeSticky(
  config: Config,
  chatId: number,
  threadId: number | null,
  text: string,
  replyMarkup: Record<string, unknown>,
  forcePlainUrl = false,
): Promise<void> {
  const state = await getChatState(config, chatId);
  const currentMessageId = state?.sticky_message_id ?? null;
  const markup = forcePlainUrl ? makeKeyboard(config, (replyMarkup as { token?: string }).token ?? "", true) : replyMarkup;

  if (currentMessageId) {
    try {
      await telegram(config, "editMessageText", {
        chat_id: chatId,
        message_id: currentMessageId,
        text,
        reply_markup: markup,
      });
      return;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("message is not modified")) {
        return;
      }
      if (!forcePlainUrl && message.includes("BUTTON_TYPE_INVALID")) {
        await writeSticky(config, chatId, threadId, text, replyMarkup, true);
        return;
      }
    }
  }

  try {
    const sent = await telegram<{ message_id: number }>(config, "sendMessage", withThread({
      chat_id: chatId,
      text,
      reply_markup: markup,
      disable_notification: true,
    }, threadId));

    const { error } = await db(config)
      .from("ifly_chats")
      .update({ sticky_message_id: sent.message_id, sticky_text: text })
      .eq("chat_id", chatId);

    if (error) {
      throw new Error(`sticky state update failed: ${error.message}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!forcePlainUrl && message.includes("BUTTON_TYPE_INVALID")) {
      await writeSticky(config, chatId, threadId, text, replyMarkup, true);
      return;
    }
    throw error;
  }
}

async function refreshSticky(
  config: Config,
  chatId: number,
  threadId: number | null,
  createdBy: number | null,
): Promise<void> {
  const token = await createLaunchContext(config, chatId, threadId, createdBy);
  const requests = await pendingRequests(config, chatId, threadId);
  const text = makeStickyText(config, requests);
  const replyMarkup = makeKeyboard(config, token) as Record<string, unknown> & { token?: string };
  replyMarkup.token = token;
  await writeSticky(config, chatId, threadId, text, replyMarkup);
}

function isAllowedChat(config: Config, chat: TelegramChat): boolean {
  return chat.type === "private" || config.allowedGroupId === null || chat.id === config.allowedGroupId;
}

async function cancelPendingForUser(
  config: Config,
  chatId: number,
  threadId: number | null,
  userId: number,
): Promise<number> {
  let query = db(config)
    .from("ifly_requests")
    .update({ status: "cancelled", cancelled_at: nowIso() })
    .eq("chat_id", chatId)
    .eq("user_id", userId)
    .eq("status", "pending");

  query = threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
  const { data, error } = await query.select("id");

  if (error) {
    throw new Error(`request cancel failed: ${error.message}`);
  }

  return data?.length ?? 0;
}

async function handleWebhook(req: Request, config: Config): Promise<Response> {
  if (config.webhookSecret) {
    const received = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
    if (received !== config.webhookSecret) {
      return errorJson(401, "Invalid webhook secret", config);
    }
  }

  const update = await req.json() as TelegramUpdate;
  const message = update.message ?? update.edited_message;
  if (!message || !message.chat) {
    return json({ ok: true }, 200, config);
  }

  if (!isAllowedChat(config, message.chat)) {
    return json({ ok: true }, 200, config);
  }

  await processMessage(config, message);
  return json({ ok: true }, 200, config);
}

async function processMessage(config: Config, message: TelegramMessage): Promise<void> {
  const chat = message.chat;
  const threadId = message.message_thread_id ?? null;
  const text = message.text?.trim() ?? "";
  const command = text.split(/\s+/, 1)[0].split("@", 1)[0].toLowerCase();

  if (chat.type === "private") {
    await telegram(config, "sendMessage", {
      chat_id: chat.id,
      text: "Откройте создание запроса через кнопку в рабочем чате.",
      disable_notification: true,
    });
    return;
  }

  const stateBefore = await getChatState(config, chat.id);
  await ensureChat(config, chat, threadId);

  if (command === "/cancel" && message.from) {
    const count = await cancelPendingForUser(config, chat.id, threadId, message.from.id);
    await telegram(config, "sendMessage", withThread({
      chat_id: chat.id,
      text: count ? "Запрос отменен." : "Активный запрос не найден.",
      disable_notification: true,
    }, threadId));
    await refreshSticky(config, chat.id, threadId, message.from.id);
    return;
  }

  if (command === "/match") {
    const matchedCount = await checkMatchesAndNotify(config, chat.id, threadId);
    await telegram(config, "sendMessage", withThread({
      chat_id: chat.id,
      text: `Проверка завершена. Групп найдено: ${matchedCount}.`,
      disable_notification: true,
    }, threadId));
    await refreshSticky(config, chat.id, threadId, message.from?.id ?? null);
    return;
  }

  if (command === "/buy" || command === "/status" || command === "/start" || !stateBefore?.sticky_message_id) {
    await refreshSticky(config, chat.id, threadId, message.from?.id ?? null);
  }
}

function rawBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function hmac(keyBytes: Uint8Array, data: string): Promise<ArrayBuffer> {
  const key = await crypto.subtle.importKey(
    "raw",
    rawBuffer(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", key, encoder.encode(data));
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }
  let result = 0;
  for (let i = 0; i < left.length; i += 1) {
    result |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return result === 0;
}

async function validateInitData(config: Config, initData: string): Promise<URLSearchParams> {
  const params = new URLSearchParams(initData);
  const receivedHash = params.get("hash")?.toLowerCase() ?? "";
  if (!receivedHash) {
    throw new Error("Missing Telegram hash");
  }

  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== "hash") {
      pairs.push(`${key}=${value}`);
    }
  });
  pairs.sort();

  const secret = await hmac(encoder.encode("WebAppData"), config.botToken);
  const calculated = toHex(await hmac(new Uint8Array(secret), pairs.join("\n")));

  if (!timingSafeEqual(calculated, receivedHash)) {
    throw new Error("Invalid Telegram hash");
  }

  const authDate = Number(params.get("auth_date") ?? "0");
  if (!authDate || Math.floor(Date.now() / 1000) - authDate > config.initDataMaxAgeSeconds) {
    throw new Error("Expired Telegram auth");
  }

  return params;
}

async function authenticateMiniapp(req: Request, config: Config): Promise<{
  context: LaunchContext;
  user: TelegramUser;
}> {
  const auth = req.headers.get("authorization") ?? "";
  if (!auth.toLowerCase().startsWith("tma ")) {
    throw new Error("Open the app from Telegram");
  }

  const initData = auth.slice(4);
  const params = await validateInitData(config, initData);
  const userRaw = params.get("user");
  if (!userRaw) {
    throw new Error("Missing Telegram user");
  }

  const user = JSON.parse(userRaw) as TelegramUser;
  const url = new URL(req.url);
  const startParam =
    params.get("start_param") ??
    url.searchParams.get("start_param") ??
    url.searchParams.get("tgWebAppStartParam");

  if (!startParam) {
    throw new Error("Open the app through the chat button");
  }

  const { data, error } = await db(config)
    .from("ifly_launch_contexts")
    .select("token, chat_id, thread_id, created_by, expires_at")
    .eq("token", startParam)
    .gt("expires_at", nowIso())
    .maybeSingle();

  if (error) {
    throw new Error(`launch context read failed: ${error.message}`);
  }
  if (!data) {
    throw new Error("Expired app link. Press the chat button again.");
  }

  return { context: data as LaunchContext, user };
}

function validateHours(input: unknown): { minHours: number; maxHours: number } {
  const body = input as { min_hours?: unknown; max_hours?: unknown };
  const minHours = Number(body.min_hours);
  const maxHours = Number(body.max_hours);

  const valid =
    Number.isFinite(minHours) &&
    Number.isFinite(maxHours) &&
    minHours >= 1 &&
    maxHours <= 10 &&
    minHours <= maxHours &&
    Math.abs(minHours * 2 - Math.round(minHours * 2)) < 0.00001 &&
    Math.abs(maxHours * 2 - Math.round(maxHours * 2)) < 0.00001;

  if (!valid) {
    throw new Error("Часы должны быть от 1 до 10, кратно 0.5.");
  }

  return { minHours, maxHours };
}

function validateTargetDate(config: Config, input: unknown): string {
  const body = input as { target_date?: unknown };
  const targetDate = typeof body.target_date === "string" && body.target_date
    ? body.target_date
    : localDate(config);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    throw new Error("Неверная дата.");
  }

  if (targetDate < localDate(config)) {
    throw new Error("Дата не может быть в прошлом.");
  }

  return targetDate;
}

async function userPendingRequest(
  config: Config,
  context: LaunchContext,
  userId: number,
): Promise<RequestRow | null> {
  let query = db(config)
    .from("ifly_requests")
    .select("id, chat_id, thread_id, user_id, username, first_name, last_name, min_hours, max_hours, target_date, status, created_at")
    .eq("chat_id", context.chat_id)
    .eq("user_id", userId)
    .eq("status", "pending");

  query = context.thread_id === null ? query.is("thread_id", null) : query.eq("thread_id", context.thread_id);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) {
    throw new Error(`request read failed: ${error.message}`);
  }

  return data?.[0] ?? null;
}

async function handleMiniappRequest(req: Request, config: Config): Promise<Response> {
  let auth;
  try {
    auth = await authenticateMiniapp(req, config);
  } catch (error) {
    return errorJson(401, error instanceof Error ? error.message : "Unauthorized", config);
  }

  const { context, user } = auth;

  if (req.method === "GET") {
    const request = await userPendingRequest(config, context, user.id);
    return json({ request, today: localDate(config) }, 200, config);
  }

  if (req.method === "DELETE") {
    await cancelPendingForUser(config, context.chat_id, context.thread_id, user.id);
    await refreshSticky(config, context.chat_id, context.thread_id, user.id);
    return json({ request: null, today: localDate(config) }, 200, config);
  }

  if (req.method !== "POST") {
    return errorJson(405, "Method not allowed", config);
  }

  const body = await req.json().catch(() => ({}));
  let minHours: number;
  let maxHours: number;
  let targetDate: string;

  try {
    ({ minHours, maxHours } = validateHours(body));
    targetDate = validateTargetDate(config, body);
  } catch (error) {
    return errorJson(400, error instanceof Error ? error.message : "Bad request", config);
  }

  await cancelPendingForUser(config, context.chat_id, context.thread_id, user.id);

  const { error } = await db(config).from("ifly_requests").insert({
    chat_id: context.chat_id,
    thread_id: context.thread_id,
    user_id: user.id,
    username: user.username ?? null,
    first_name: user.first_name ?? null,
    last_name: user.last_name ?? null,
    min_hours: minHours,
    max_hours: maxHours,
    target_date: targetDate,
    status: "pending",
  });

  if (error) {
    return errorJson(500, error.message, config);
  }

  await checkMatchesAndNotify(config, context.chat_id, context.thread_id);
  await refreshSticky(config, context.chat_id, context.thread_id, user.id);

  const request = await userPendingRequest(config, context, user.id);
  return json({ request, today: localDate(config) }, 200, config);
}

function combinations<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  const walk = (start: number, combo: T[]) => {
    if (combo.length === size) {
      result.push([...combo]);
      return;
    }
    for (let i = start; i <= items.length - (size - combo.length); i += 1) {
      combo.push(items[i]);
      walk(i + 1, combo);
      combo.pop();
    }
  };
  walk(0, []);
  return result;
}

function findMatch(requests: RequestRow[]): RequestRow[] | null {
  for (let size = 4; size >= 2; size -= 1) {
    for (const combo of combinations(requests, size)) {
      const minSum = combo.reduce((sum, row) => sum + asNumber(row.min_hours), 0);
      const maxSum = combo.reduce((sum, row) => sum + asNumber(row.max_hours), 0);
      if (minSum <= TARGET_HOURS && maxSum >= TARGET_HOURS) {
        return combo;
      }
    }
  }
  return null;
}

async function matchCandidates(config: Config, chatId: number, threadId: number | null): Promise<RequestRow[]> {
  let query = db(config)
    .from("ifly_requests")
    .select("id, chat_id, thread_id, user_id, username, first_name, last_name, min_hours, max_hours, target_date, status, created_at")
    .eq("chat_id", chatId)
    .eq("status", "pending")
    .lte("target_date", localDate(config));

  query = threadId === null ? query.is("thread_id", null) : query.eq("thread_id", threadId);
  const { data, error } = await query.order("created_at", { ascending: true });

  if (error) {
    throw new Error(`match query failed: ${error.message}`);
  }

  return data ?? [];
}

async function checkMatchesAndNotify(config: Config, chatId: number, threadId: number | null): Promise<number> {
  let count = 0;

  for (let guard = 0; guard < 10; guard += 1) {
    const candidates = await matchCandidates(config, chatId, threadId);
    const match = findMatch(candidates);
    if (!match) {
      break;
    }

    const ids = match.map((row) => row.id);
    const { error } = await db(config)
      .from("ifly_requests")
      .update({ status: "matched", matched_at: nowIso() })
      .in("id", ids);

    if (error) {
      throw new Error(`match update failed: ${error.message}`);
    }

    const usersText = match
      .map((row) => `- ${displayName(row)} (${formatHours(row.min_hours, row.max_hours)})`)
      .join("\n");

    await telegram(config, "sendMessage", withThread({
      chat_id: chatId,
      text: `🪚 Пакет распилен!\n\n${usersText}\n\nСоздайте отдельный чат и договоритесь об оплате.`,
    }, threadId));

    count += 1;
  }

  return count;
}

Deno.serve(async (req: Request) => {
  let config: Config | undefined;

  try {
    config = await readConfig();
    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(config) });
    }

    const url = new URL(req.url);
    const path = suffixPath(url);

    if (req.method === "GET" && path === "/health") {
      return json({ ok: true }, 200, config);
    }

    if (path === "/webhook" && req.method === "POST") {
      return await handleWebhook(req, config);
    }

    if (path === "/request") {
      return await handleMiniappRequest(req, config);
    }

    return errorJson(404, "Not found", config);
  } catch (error) {
    console.error(error);
    return errorJson(500, error instanceof Error ? error.message : "Internal error", config);
  }
});
