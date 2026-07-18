"use client";

import * as SliderPrimitive from "@radix-ui/react-slider";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, TouchEvent } from "react";

type Theme = "dark" | "light";
type Tab = "create" | "requests" | "profile";
type HoursMode = "exact" | "range";

type TelegramWebApp = {
  colorScheme?: Theme;
  initData: string;
  initDataUnsafe?: {
    start_param?: string;
  };
  BackButton?: {
    hide: () => void;
    offClick: (handler: () => void) => void;
    onClick: (handler: () => void) => void;
    show: () => void;
  };
  HapticFeedback?: {
    notificationOccurred: (type: "error" | "success" | "warning") => void;
    selectionChanged: () => void;
  };
  close: () => void;
  disableVerticalSwipes?: () => void;
  expand: () => void;
  requestWriteAccess?: (callback?: (granted: boolean) => void) => void;
  offEvent?: (event: "themeChanged", handler: () => void) => void;
  onEvent?: (event: "themeChanged", handler: () => void) => void;
  ready: () => void;
  showConfirm?: (message: string, callback?: (confirmed: boolean) => void) => void;
  openTelegramLink?: (url: string) => void;
  setBackgroundColor?: (color: string) => void;
  setHeaderColor?: (color: string) => void;
};

declare global {
  interface Window {
    Telegram?: {
      WebApp?: TelegramWebApp;
    };
  }
}

type BotRequest = {
  id: string;
  user_id: number;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  min_hours: number | string;
  max_hours: number | string;
  target_date: string;
  expires_on?: string | null;
  needs_helmet?: boolean;
  total_cost_byn?: number | string;
  split_token?: string | null;
  discussion_link?: string | null;
  status?: "pending" | "matched" | "cancelled";
  created_at?: string;
};

type PackageProgress = {
  participant_count: number;
  total_hours: number;
  total_min_hours: number;
  total_max_hours: number;
  remaining_hours: number;
  remaining_min_hours: number;
  remaining_max_hours: number;
  remaining_people: number;
  is_full: boolean;
  can_join: boolean;
  min_join_hours: number;
  status_text: string;
};

type ProfileStats = {
  split_count: number;
  total_hours: number;
  total_savings_byn: number;
};

type IflyProfile = {
  user_id?: number;
  full_name: string;
  phone: string;
  email: string;
};

type ApiResponse = {
  request: BotRequest | null;
  requests: BotRequest[];
  progress: PackageProgress;
  my_requests: BotRequest[];
  profile: ProfileStats;
  ifly_profile: IflyProfile;
  bot_private_ready?: boolean;
  cancelled?: boolean;
  today: string;
};

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api";
const BOT_USERNAME = process.env.NEXT_PUBLIC_BOT_USERNAME ?? "raspiliflybot";
const PACKAGE_PRICE = 10500;
const PACKAGE_HOURS = 10;
const BASE_HOUR_PRICE = PACKAGE_PRICE / PACKAGE_HOURS;
const HELMET_HOUR_PRICE = 50;
const VALIDITY_MONTHS = 6;
const STANDARD_HOUR_PRICE = 1200;
const PULL_REFRESH_THRESHOLD = 64;

const EMPTY_PROGRESS: PackageProgress = {
  participant_count: 0,
  total_hours: 0,
  total_min_hours: 0,
  total_max_hours: 0,
  remaining_hours: 10,
  remaining_min_hours: 10,
  remaining_max_hours: 10,
  remaining_people: 4,
  is_full: false,
  can_join: true,
  min_join_hours: 1,
  status_text: "Нужно еще 10 часов (4 чел)"
};

const EMPTY_PROFILE: ProfileStats = {
  split_count: 0,
  total_hours: 0,
  total_savings_byn: 0
};

const EMPTY_IFLY_PROFILE: IflyProfile = {
  full_name: "",
  phone: "",
  email: ""
};

const NAV_ITEMS: Array<{ tab: Tab; label: string }> = [
  { tab: "create", label: "Создать" },
  { tab: "requests", label: "Мои заявки" },
  { tab: "profile", label: "Профиль" }
];

function getTelegram(): TelegramWebApp | null {
  return typeof window === "undefined" ? null : window.Telegram?.WebApp ?? null;
}

function configureTelegramViewport(tg: TelegramWebApp | null) {
  if (!tg) {
    return;
  }

  try {
    tg.expand();
    tg.disableVerticalSwipes?.();
  } catch {
    // Older Telegram clients keep the default sheet.
  }
}

function clampHour(value: number): number {
  return Math.max(1, Math.min(10, Math.round(value * 2) / 2));
}

function formatHour(value: number | string): string {
  return `${Number(value).toFixed(1).replace(/\.0$/, "")} ч`;
}

function formatHourRange(min: number | string, max: number | string): string {
  const left = Number(min);
  const right = Number(max);
  const compact = (value: number) => value.toFixed(1).replace(/\.0$/, "");
  return left === right ? formatHour(left) : `${compact(left)}-${compact(right)} ч`;
}

function formatMoney(value: number | string): string {
  return `${Math.round(Number(value)).toLocaleString("ru-RU")} BYN`;
}

function formatMoneyRange(min: number, max: number): string {
  const left = Math.round(min).toLocaleString("ru-RU");
  const right = Math.round(max).toLocaleString("ru-RU");
  return min === max ? formatMoney(min) : `${left} - ${right} BYN`;
}

function displayUser(row: BotRequest): string {
  return row.username ? `@${row.username}` : [row.first_name, row.last_name].filter(Boolean).join(" ") || String(row.user_id);
}

function profileUrl(row: BotRequest): string {
  return row.username ? `https://t.me/${row.username}` : `tg://user?id=${row.user_id}`;
}

function formatDateValue(date: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date(`${date}T00:00:00`));
}

function formatRequestLifetime(expiresOn?: string | null): string {
  return expiresOn ? `До ${formatDateValue(expiresOn)}` : "Бессрочно";
}

function formatShortDateValue(date: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    timeZone: "UTC"
  }).format(new Date(`${date}T00:00:00Z`));
}

function requestLifetimeSuffix(expiresOn?: string | null): string {
  return expiresOn ? ` (Актуально до ${formatShortDateValue(expiresOn)})` : "";
}

function addDaysToDateValue(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  if (!year || !month || !day) {
    return "";
  }

  const nextDate = new Date(Date.UTC(year, month - 1, day + days));
  const nextYear = nextDate.getUTCFullYear();
  const nextMonth = String(nextDate.getUTCMonth() + 1).padStart(2, "0");
  const nextDay = String(nextDate.getUTCDate()).padStart(2, "0");
  return `${nextYear}-${nextMonth}-${nextDay}`;
}

function formatFullDate(date?: string): string {
  if (!date) {
    return "";
  }

  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  }).format(new Date(date));
}

function calculateCost(hours: number, needsHelmet: boolean): number {
  return hours * (BASE_HOUR_PRICE + (needsHelmet ? HELMET_HOUR_PRICE : 0));
}

function calculateCostRange(min: number, max: number, needsHelmet: boolean): [number, number] {
  return [calculateCost(min, needsHelmet), calculateCost(max, needsHelmet)];
}

function calculateSavings(hours: number): number {
  return Math.max(0, hours * (STANDARD_HOUR_PRICE - BASE_HOUR_PRICE));
}

function calculateSavingsRange(min: number, max: number): [number, number] {
  return [calculateSavings(min), calculateSavings(max)];
}

function normalizePhoneInput(value: string): string {
  return value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "").slice(0, 40);
}

function normalizeEmailInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9@._%+\-]/g, "")
    .slice(0, 160);
}

function hasIflyProfileData(profile: IflyProfile): boolean {
  return Boolean(profile.full_name || profile.phone || profile.email);
}

function getInitialTheme(tg: TelegramWebApp | null): Theme {
  if (tg?.colorScheme === "light" || tg?.colorScheme === "dark") {
    return tg.colorScheme;
  }

  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }

  return "dark";
}

function TabIcon({ tab }: { tab: Tab }) {
  if (tab === "requests") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M8 6h11M8 12h11M8 18h11" />
        <path d="M4.5 6h.01M4.5 12h.01M4.5 18h.01" />
      </svg>
    );
  }

  if (tab === "profile") {
    return (
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
        <path d="M5 20a7 7 0 0 1 14 0" />
      </svg>
    );
  }

  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24">
      <path d="m6 12 4 4 8-8" />
    </svg>
  );
}

function SkeletonLine({ className = "" }: { className?: string }) {
  return <span className={`skeleton-line${className ? ` ${className}` : ""}`} />;
}

function CreateSkeleton() {
  return (
    <div className="skeleton-stack" aria-hidden="true">
      <section className="control-section skeleton-block">
        <div className="skeleton-between">
          <div>
            <SkeletonLine className="skeleton-label" />
            <SkeletonLine className="skeleton-title" />
          </div>
          <SkeletonLine className="skeleton-note" />
        </div>
        <SkeletonLine className="skeleton-track-line" />
        <div className="skeleton-between skeleton-scale">
          <SkeletonLine className="skeleton-tiny" />
          <SkeletonLine className="skeleton-tiny" />
          <SkeletonLine className="skeleton-tiny" />
        </div>
      </section>

      <section className="helmet-toggle skeleton-block">
        <div>
          <SkeletonLine className="skeleton-medium" />
          <SkeletonLine className="skeleton-small" />
        </div>
        <SkeletonLine className="skeleton-toggle" />
      </section>

      <section className="control-section compact skeleton-block">
        <SkeletonLine className="skeleton-medium" />
        <div className="skeleton-segmented">
          <SkeletonLine />
          <SkeletonLine />
        </div>
      </section>

      <section className="receipt skeleton-block">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index}>
            <SkeletonLine className="skeleton-small" />
            <SkeletonLine className="skeleton-medium" />
          </div>
        ))}
      </section>

      <section className="package-card skeleton-block">
        <div className="package-head">
          <div>
            <SkeletonLine className="skeleton-label" />
            <SkeletonLine className="skeleton-wide" />
          </div>
          <SkeletonLine className="skeleton-note" />
        </div>
        <SkeletonLine className="skeleton-track-line" />
      </section>
    </div>
  );
}

function RequestsSkeleton() {
  return (
    <div className="skeleton-stack" aria-hidden="true">
      {["Активные", "История"].map((title) => (
        <section className="requests-section" key={title}>
          <div className="block-title">
            <span>{title}</span>
            <SkeletonLine className="skeleton-count" />
          </div>
          {Array.from({ length: 2 }).map((_, index) => (
            <article className="request-card skeleton-block" key={index}>
              <div>
                <SkeletonLine className="skeleton-medium" />
                <SkeletonLine className="skeleton-wide" />
              </div>
              <SkeletonLine className="skeleton-small" />
              {index === 0 ? <SkeletonLine className="skeleton-button-line" /> : null}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

function ProfileSkeleton() {
  return (
    <div className="skeleton-stack" aria-hidden="true">
      <section className="profile-card skeleton-block">
        <SkeletonLine className="skeleton-label" />
        <SkeletonLine className="skeleton-title skeleton-half" />
      </section>
      <div className="stats-grid">
        {Array.from({ length: 2 }).map((_, index) => (
          <section className="skeleton-block" key={index}>
            <SkeletonLine className="skeleton-label" />
            <SkeletonLine className="skeleton-medium" />
          </section>
        ))}
      </div>
      <section className="summary-list skeleton-block">
        {Array.from({ length: 2 }).map((_, index) => (
          <div key={index}>
            <SkeletonLine className="skeleton-medium" />
            <SkeletonLine className="skeleton-count" />
          </div>
        ))}
      </section>
      <section className="profile-form skeleton-block">
        <div className="block-title">
          <span>Данные в iFLY</span>
          <SkeletonLine className="skeleton-small" />
        </div>
        {Array.from({ length: 3 }).map((_, index) => (
          <div className="skeleton-field" key={index}>
            <SkeletonLine className="skeleton-label" />
            <SkeletonLine className="skeleton-input-line" />
          </div>
        ))}
        <SkeletonLine className="skeleton-button-line" />
      </section>
    </div>
  );
}

export default function Page() {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const requestRef = useRef<BotRequest | null>(null);
  const savingRef = useRef(false);
  const modeRef = useRef<"view" | "edit">("edit");
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastInactiveAtRef = useRef<number | null>(null);
  const touchStartRef = useRef<{
    y: number;
    scrollTop: number;
    clientHeight: number;
    scrollHeight: number;
  } | null>(null);
  const [telegram, setTelegram] = useState<TelegramWebApp | null>(null);
  const [initData, setInitData] = useState("");
  const [startParam, setStartParam] = useState("");
  const [request, setRequest] = useState<BotRequest | null>(null);
  const [requests, setRequests] = useState<BotRequest[]>([]);
  const [myRequests, setMyRequests] = useState<BotRequest[]>([]);
  const [progress, setProgress] = useState<PackageProgress>(EMPTY_PROGRESS);
  const [profile, setProfile] = useState<ProfileStats>(EMPTY_PROFILE);
  const [iflyProfile, setIflyProfile] = useState<IflyProfile>(EMPTY_IFLY_PROFILE);
  const [iflyProfileForm, setIflyProfileForm] = useState<IflyProfile>(EMPTY_IFLY_PROFILE);
  const [today, setToday] = useState("");
  const [tab, setTab] = useState<Tab>("create");
  const [mode, setMode] = useState<"view" | "edit">("edit");
  const [requestNotice, setRequestNotice] = useState<"" | "created" | "updated">("");
  const [profileNotice, setProfileNotice] = useState("");
  const [toast, setToast] = useState("");
  const [iflyProfileEditing, setIflyProfileEditing] = useState(true);
  const [theme, setTheme] = useState<Theme>("dark");
  const [hoursMode, setHoursMode] = useState<HoursMode>("range");
  const [minSelectedHours, setMinSelectedHours] = useState(1);
  const [maxSelectedHours, setMaxSelectedHours] = useState(2.5);
  const [needsHelmet, setNeedsHelmet] = useState(false);
  const [expiresOn, setExpiresOn] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [error, setError] = useState("");
  const [botPrivateReady, setBotPrivateReady] = useState(false);
  const [botAuthPending, setBotAuthPending] = useState(false);
  const [pullOffset, setPullOffset] = useState(0);
  const [rubberOffset, setRubberOffset] = useState(0);
  const [isTouchDragging, setIsTouchDragging] = useState(false);
  const [refreshingRequests, setRefreshingRequests] = useState(false);

  const authReady = Boolean(initData);
  const activeRequest = request?.status === "pending" ? request : null;
  const minRangeFloor = 1;
  const maxRangeFloor = activeRequest ? 1 : Math.max(1, clampHour(progress.min_join_hours ?? 1));
  const exactRangeFloor = activeRequest ? 1 : maxRangeFloor;
  const effectiveMinSelectedHours = hoursMode === "exact" ? maxSelectedHours : minSelectedHours;
  const effectiveMaxSelectedHours = maxSelectedHours;
  const [minCost, maxCost] = useMemo(
    () => calculateCostRange(effectiveMinSelectedHours, effectiveMaxSelectedHours, needsHelmet),
    [effectiveMaxSelectedHours, effectiveMinSelectedHours, needsHelmet]
  );
  const [minSavings, maxSavings] = useMemo(
    () => calculateSavingsRange(effectiveMinSelectedHours, effectiveMaxSelectedHours),
    [effectiveMaxSelectedHours, effectiveMinSelectedHours]
  );
  const activeMyRequests = myRequests.filter((item) => item.status === "pending");
  const historyMyRequests = myRequests.filter((item) => item.status !== "pending");
  const tomorrow = useMemo(() => addDaysToDateValue(today, 1), [today]);
  const weekExpiry = useMemo(() => addDaysToDateValue(today, 7), [today]);
  const twoWeekExpiry = useMemo(() => addDaysToDateValue(today, 14), [today]);
  const contentStyle = {
    "--pull-offset": `${pullOffset}px`,
    "--rubber-offset": `${rubberOffset}px`
  } as CSSProperties;
  const pullRefreshText = refreshingRequests ? "Обновление" : pullOffset >= PULL_REFRESH_THRESHOLD ? "Отпустите" : "Потяните для обновления";

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => setToast(""), 3200);
  }, []);

  const api = useCallback(
    async (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => {
      if (!initData) {
        throw new Error("Откройте приложение через Telegram.");
      }

      const url = new URL(`${API_BASE}${path}`, window.location.origin);
      if (startParam) {
        url.searchParams.set("start_param", startParam);
      }

      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method,
          headers: {
            Authorization: `tma ${initData}`,
            "Content-Type": "application/json"
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(15000)
        });
      } catch (err) {
        // A stalled request in the Telegram in-app webview would otherwise hang forever.
        if (err instanceof DOMException && err.name === "TimeoutError") {
          throw new Error("Превышено время ожидания. Проверьте соединение.");
        }
        throw new Error("Нет соединения. Попробуйте еще раз.");
      }
      const data = (await response.json().catch(() => null)) as (ApiResponse & { detail?: string }) | null;

      if (!response.ok) {
        throw new Error(data?.detail ?? "Ошибка запроса.");
      }

      return data as ApiResponse;
    },
    [initData, startParam]
  );

  const applyApiResponse = useCallback((data: ApiResponse, options: { syncForms?: boolean } = {}) => {
    const syncForms = options.syncForms ?? true;
    const previousRequest = requestRef.current;
    setRequest(data.request);
    requestRef.current = data.request;
    setRequests(data.requests ?? []);
    setMyRequests(data.my_requests ?? []);
    setProgress(data.progress ?? EMPTY_PROGRESS);
    setProfile(data.profile ?? EMPTY_PROFILE);
    const nextIflyProfile = data.ifly_profile ?? EMPTY_IFLY_PROFILE;
    setIflyProfile(nextIflyProfile);
    // Only touch the editable profile form on explicit loads/saves; a background
    // refresh must not wipe half-typed input or lock an open editor.
    if (syncForms) {
      setIflyProfileForm(nextIflyProfile);
      setIflyProfileEditing(!hasIflyProfileData(nextIflyProfile));
    }
    if (typeof data.bot_private_ready === "boolean") {
      setBotPrivateReady(data.bot_private_ready);
    }
    setToday(data.today);
    if (previousRequest?.status === "pending" && !data.request && data.cancelled !== true) {
      showToast("Распил уже был создан");
    }
  }, [showToast]);

  const applyRequestToForm = useCallback((nextRequest: BotRequest | null) => {
    if (!nextRequest) {
      setHoursMode("range");
      setMinSelectedHours(1);
      setMaxSelectedHours(2.5);
      setNeedsHelmet(false);
      setExpiresOn("");
      return;
    }

    const nextMinHours = clampHour(Number(nextRequest.min_hours));
    const nextMaxHours = clampHour(Number(nextRequest.max_hours));
    setHoursMode(nextMinHours === nextMaxHours ? "exact" : "range");
    setMinSelectedHours(nextMinHours);
    setMaxSelectedHours(nextMaxHours);
    setNeedsHelmet(Boolean(nextRequest.needs_helmet));
    setExpiresOn(nextRequest.expires_on ?? "");
  }, []);

  const loadRequest = useCallback(async () => {
    if (!authReady) {
      return;
    }

    setLoading(true);
    setError("");

    try {
      const data = await api("GET", "/request");
      applyApiResponse(data);
      setMode(data.request ? "view" : "edit");
      setRequestNotice("");
      applyRequestToForm(data.request);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка загрузки.");
    } finally {
      setLoading(false);
    }
  }, [api, applyApiResponse, applyRequestToForm, authReady]);

  const refreshRequests = useCallback(async (options: { silent?: boolean } = {}) => {
    if (!authReady || refreshingRequests) {
      return;
    }

    setRefreshingRequests(true);
    setError("");

    try {
      const data = await api("GET", "/request");
      applyApiResponse(data, { syncForms: false });
      // Never reset the create form from under an active edit.
      if (modeRef.current !== "edit") {
        applyRequestToForm(data.request);
      }
      if (!options.silent) {
        telegram?.HapticFeedback?.notificationOccurred("success");
      }
    } catch (err) {
      // Background polling failures stay quiet; only user-triggered refreshes surface.
      if (!options.silent) {
        setError(err instanceof Error ? err.message : "Ошибка обновления.");
        telegram?.HapticFeedback?.notificationOccurred("error");
      }
    } finally {
      setRefreshingRequests(false);
    }
  }, [api, applyApiResponse, applyRequestToForm, authReady, refreshingRequests, telegram]);

  useEffect(() => {
    const tg = getTelegram();
    const initialTheme = getInitialTheme(tg);
    setTelegram(tg);
    setTheme(initialTheme);

    if (!tg?.initData) {
      setLoading(false);
      setError("Откройте приложение через кнопку в чате.");
      return;
    }

    tg.ready();
    configureTelegramViewport(tg);

    const urlStartParam = new URLSearchParams(window.location.search).get("tgWebAppStartParam") ?? "";
    setInitData(tg.initData);
    setStartParam(tg.initDataUnsafe?.start_param ?? urlStartParam);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const color = theme === "dark" ? "#0b111b" : "#f6f4ee";
    telegram?.setHeaderColor?.(color);
    telegram?.setBackgroundColor?.(color);
    configureTelegramViewport(telegram);
  }, [telegram, theme]);

  useEffect(() => {
    if (telegram?.colorScheme) {
      const handler = () => {
        const nextTheme = getTelegram()?.colorScheme;
        if (nextTheme === "light" || nextTheme === "dark") {
          setTheme(nextTheme);
        }
      };

      telegram.onEvent?.("themeChanged", handler);
      return () => telegram.offEvent?.("themeChanged", handler);
    }

    const media = window.matchMedia?.("(prefers-color-scheme: light)");
    if (!media) {
      return;
    }

    const handler = () => setTheme(media.matches ? "light" : "dark");
    media.addEventListener("change", handler);
    return () => media.removeEventListener("change", handler);
  }, [telegram]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    void loadRequest();
  }, [loadRequest]);

  useEffect(() => {
    if (!authReady) {
      return;
    }

    const refreshSilent = () => void refreshRequests({ silent: true });
    const handleVisibility = () => {
      if (document.hidden) {
        lastInactiveAtRef.current = Date.now();
        return;
      }

      if (!lastInactiveAtRef.current || Date.now() - lastInactiveAtRef.current > 12_000) {
        refreshSilent();
      }
      lastInactiveAtRef.current = null;
    };
    const interval = window.setInterval(refreshSilent, 30_000);

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", refreshSilent);
    window.addEventListener("pageshow", refreshSilent);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", refreshSilent);
      window.removeEventListener("pageshow", refreshSilent);
    };
  }, [authReady, refreshRequests]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!telegram?.BackButton) {
      return;
    }

    const handler = () => {
      if (mode === "edit" && request) {
        setMode("view");
      } else {
        telegram.close();
      }
    };

    telegram.BackButton.onClick(handler);
    if (mode === "edit" && request) {
      telegram.BackButton.show();
    } else {
      telegram.BackButton.hide();
    }

    return () => telegram.BackButton?.offClick(handler);
  }, [mode, request, telegram]);

  const confirmAction = (message: string): Promise<boolean> =>
    new Promise((resolve) => {
      if (telegram?.showConfirm) {
        telegram.showConfirm(message, (confirmed) => resolve(Boolean(confirmed)));
        return;
      }

      resolve(typeof window === "undefined" ? true : window.confirm(message));
    });

  const saveRequest = async () => {
    // savingRef blocks a synchronous double-tap before disabled={saving} re-renders.
    if (savingRef.current) {
      return;
    }

    const wasExistingRequest = Boolean(request);
    savingRef.current = true;
    setSaving(true);
    setError("");

    try {
      const payload = {
        min_hours: effectiveMinSelectedHours,
        max_hours: effectiveMaxSelectedHours,
        needs_helmet: needsHelmet,
        expires_on: expiresOn || null
      };
      const data = await api("POST", "/request", payload);
      applyApiResponse(data);
      applyRequestToForm(data.request);
      setMode(data.request ? "view" : "edit");
      setRequestNotice(wasExistingRequest ? "updated" : "created");
      telegram?.HapticFeedback?.notificationOccurred("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения.");
      telegram?.HapticFeedback?.notificationOccurred("error");
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  const cancelRequest = async () => {
    if (savingRef.current) {
      return;
    }

    const confirmed = await confirmAction("Выйти из распила? Заявка будет отменена.");
    if (!confirmed || savingRef.current) {
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError("");

    try {
      const data = await api("DELETE", "/request");
      applyApiResponse(data);
      applyRequestToForm(data.request);
      setRequestNotice("");
      setMode(data.request ? "view" : "edit");
      if (data.cancelled === false) {
        showToast("Распил уже был создан");
        telegram?.HapticFeedback?.notificationOccurred("warning");
        return;
      }

      telegram?.HapticFeedback?.notificationOccurred("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка отмены.");
      telegram?.HapticFeedback?.notificationOccurred("error");
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  };

  const updateIflyProfileField = (field: keyof IflyProfile, value: string) => {
    const nextValue = field === "phone" ? normalizePhoneInput(value) : field === "email" ? normalizeEmailInput(value) : value;
    setIflyProfileForm((current) => ({ ...current, [field]: nextValue }));
    setProfileNotice("");
  };

  const saveIflyProfile = async () => {
    setProfileSaving(true);
    setError("");
    setProfileNotice("");

    try {
      const data = await api("POST", "/profile", iflyProfileForm);
      applyApiResponse(data);
      setProfileNotice("Сохранено");
      telegram?.HapticFeedback?.notificationOccurred("success");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения профиля.");
      telegram?.HapticFeedback?.notificationOccurred("error");
    } finally {
      setProfileSaving(false);
    }
  };

  const handleIflyProfileAction = () => {
    if (!iflyProfileEditing && hasIflyProfileData(iflyProfile)) {
      setIflyProfileForm(iflyProfile);
      setIflyProfileEditing(true);
      setProfileNotice("");
      telegram?.HapticFeedback?.selectionChanged();
      return;
    }

    void saveIflyProfile();
  };

  const updateHourRange = (value: number[]) => {
    // When one seat is left, the whole range floors at maxRangeFloor so neither
    // thumb can go below it (maxRangeFloor is 1 otherwise, so this is a no-op).
    const nextMin = Math.max(maxRangeFloor, clampHour(value[0] ?? minSelectedHours));
    const nextMax = Math.max(maxRangeFloor, nextMin, clampHour(value[1] ?? maxSelectedHours));
    setMinSelectedHours(Math.min(nextMin, nextMax));
    setMaxSelectedHours(nextMax);
    telegram?.HapticFeedback?.selectionChanged();
  };

  const updateExactHours = (value: number[]) => {
    const nextHours = Math.max(exactRangeFloor, clampHour(value[0] ?? maxSelectedHours));
    setMinSelectedHours(nextHours);
    setMaxSelectedHours(nextHours);
    telegram?.HapticFeedback?.selectionChanged();
  };

  const selectHoursMode = (nextMode: HoursMode) => {
    if (nextMode === hoursMode) {
      return;
    }

    setHoursMode(nextMode);
    if (nextMode === "exact") {
      setMinSelectedHours(maxSelectedHours);
    } else if (minSelectedHours >= maxSelectedHours) {
      const minFloor = activeRequest ? minRangeFloor : maxRangeFloor;
      setMinSelectedHours(Math.max(minFloor, clampHour(maxSelectedHours - 1.5)));
    }
    telegram?.HapticFeedback?.selectionChanged();
  };

  const openBotStart = useCallback(() => {
    const url = `https://t.me/${BOT_USERNAME}?start=miniapp`;
    if (telegram?.openTelegramLink) {
      telegram.openTelegramLink(url);
      return;
    }

    window.open(url, "_blank", "noopener,noreferrer");
  }, [telegram]);

  const requestBotAccess = useCallback(() => {
    setError("");
    setBotAuthPending(true);

    const refreshAfterGrant = () => {
      void refreshRequests().finally(() => setBotAuthPending(false));
    };

    if (telegram?.requestWriteAccess) {
      telegram.requestWriteAccess((granted) => {
        if (granted) {
          setBotPrivateReady(true);
          telegram.HapticFeedback?.notificationOccurred("success");
          refreshAfterGrant();
          return;
        }

        telegram.HapticFeedback?.notificationOccurred("warning");
        setBotAuthPending(false);
        openBotStart();
      });
      return;
    }

    telegram?.HapticFeedback?.notificationOccurred("warning");
    setBotAuthPending(false);
    openBotStart();
  }, [openBotStart, refreshRequests, telegram]);

  const [viewMinCost, viewMaxCost] = request
    ? calculateCostRange(Number(request.min_hours), Number(request.max_hours), Boolean(request.needs_helmet))
    : calculateCostRange(effectiveMinSelectedHours, effectiveMaxSelectedHours, needsHelmet);
  const [viewMinSavings, viewMaxSavings] = request
    ? calculateSavingsRange(Number(request.min_hours), Number(request.max_hours))
    : calculateSavingsRange(effectiveMinSelectedHours, effectiveMaxSelectedHours);
  const needsBotAuth = !botPrivateReady;
  const bottomCostText = mode === "view" && activeRequest ? formatMoneyRange(viewMinCost, viewMaxCost) : formatMoneyRange(minCost, maxCost);
  const bottomLabel =
    needsBotAuth
      ? "Разрешить сообщения"
      : mode === "view" && activeRequest
      ? "Редактировать заявку"
      : activeRequest
        ? "Сохранить заявку"
        : progress.is_full
          ? "Распил собран"
          : !progress.can_join
            ? "Лимит участников"
          : requests.length > 0
            ? "Присоединиться к распилу"
            : "Создать запрос";
  const handleBottomAction = needsBotAuth ? requestBotAccess : mode === "view" && activeRequest ? () => setMode("edit") : saveRequest;
  const bottomDisabled = saving || botAuthPending || !authReady || (!needsBotAuth && !activeRequest && !progress.can_join);
  const showBottomAction = !loading && tab === "create" && (mode !== "view" || !request || Boolean(activeRequest));
  const progressPercent = Math.min(100, ((progress.total_max_hours ?? progress.total_hours) / PACKAGE_HOURS) * 100);
  const showExistingSplitContext = requests.length > 0;
  const screenTitle = tab === "requests" ? "Мои заявки" : tab === "profile" ? "Профиль" : mode === "view" && request ? "Ваш запрос" : "Создание запроса";
  const iflyProfileFilled = hasIflyProfileData(iflyProfile);
  const iflyProfileLocked = iflyProfileFilled && !iflyProfileEditing;
  const iflyFieldsLocked = !iflyProfileEditing || profileSaving;

  const requestSavingsText = (item: BotRequest) => formatMoneyRange(...calculateSavingsRange(Number(item.min_hours), Number(item.max_hours)));
  const requestCostText = (item: BotRequest) => formatMoneyRange(...calculateCostRange(Number(item.min_hours), Number(item.max_hours), Boolean(item.needs_helmet)));
  const requestStatus = (item: BotRequest) => {
    if (item.status === "cancelled") {
      return "Отменена";
    }
    if (item.status === "matched") {
      return "История";
    }
    return "Активная";
  };
  const selectExpiresOn = (value: string) => {
    setExpiresOn(value);
    telegram?.HapticFeedback?.selectionChanged();
  };

  useEffect(() => {
    const nextMaxHours = !activeRequest && maxSelectedHours < maxRangeFloor ? maxRangeFloor : maxSelectedHours;
    if (nextMaxHours !== maxSelectedHours) {
      setMaxSelectedHours(nextMaxHours);
    }
    if (hoursMode === "exact") {
      if (minSelectedHours !== nextMaxHours) {
        setMinSelectedHours(nextMaxHours);
      }
      return;
    }
    // Pin the left thumb to the floor on open (last seat) and keep min <= max.
    const minFloor = activeRequest ? minRangeFloor : maxRangeFloor;
    const nextMinHours = Math.min(Math.max(minSelectedHours, minFloor), nextMaxHours);
    if (nextMinHours !== minSelectedHours) {
      setMinSelectedHours(nextMinHours);
    }
  }, [activeRequest, hoursMode, maxRangeFloor, minRangeFloor, maxSelectedHours, minSelectedHours]);

  const copyUser = async (row: BotRequest) => {
    const value = displayUser(row);
    try {
      if (!navigator.clipboard) {
        throw new Error("clipboard unavailable");
      }
      await navigator.clipboard.writeText(value);
      telegram?.HapticFeedback?.notificationOccurred("success");
      showToast("Скопировано");
    } catch {
      // Older webviews / insecure contexts have no clipboard: show the handle to copy manually.
      telegram?.HapticFeedback?.notificationOccurred("warning");
      showToast(value);
    }
  };

  const openProfile = (row: BotRequest) => {
    const url = profileUrl(row);
    if (url.startsWith("https://t.me/")) {
      if (telegram?.openTelegramLink) {
        telegram.openTelegramLink(url);
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
      return;
    }

    window.location.href = url;
  };

  const openExternalLink = (url: string) => {
    if (url.startsWith("https://t.me/") && telegram?.openTelegramLink) {
      telegram.openTelegramLink(url);
      return;
    }

    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleContentTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    const content = contentRef.current;
    const touch = event.touches[0];
    if (!content || !touch) {
      return;
    }

    touchStartRef.current = {
      y: touch.clientY,
      scrollTop: content.scrollTop,
      clientHeight: content.clientHeight,
      scrollHeight: content.scrollHeight
    };
    setIsTouchDragging(true);
  };

  const handleContentTouchMove = (event: TouchEvent<HTMLDivElement>) => {
    const content = contentRef.current;
    const start = touchStartRef.current;
    const touch = event.touches[0];
    if (!content || !start || !touch) {
      return;
    }

    const deltaY = touch.clientY - start.y;
    const atTop = content.scrollTop <= 0 || start.scrollTop <= 0;
    const atBottom = content.scrollTop + content.clientHeight >= content.scrollHeight - 1 || start.scrollTop + start.clientHeight >= start.scrollHeight - 1;

    if (tab === "requests" && atTop && deltaY > 0) {
      setPullOffset(Math.min(92, deltaY * 0.45));
      setRubberOffset(0);
      return;
    }

    if (tab === "create") {
      if (atTop && deltaY > 0) {
        setRubberOffset(Math.min(44, deltaY * 0.22));
        return;
      }

      if (atBottom && deltaY < 0) {
        setRubberOffset(Math.max(-34, deltaY * 0.18));
        return;
      }
    }

    if (pullOffset > 0) {
      setPullOffset(0);
    }
    if (rubberOffset !== 0) {
      setRubberOffset(0);
    }
  };

  const handleContentTouchEnd = () => {
    touchStartRef.current = null;
    setIsTouchDragging(false);

    if (tab === "requests" && pullOffset >= PULL_REFRESH_THRESHOLD) {
      setPullOffset(54);
      void refreshRequests().finally(() => setPullOffset(0));
      return;
    }

    setPullOffset(0);
    setRubberOffset(0);
  };

  const selectTab = (nextTab: Tab) => {
    setTab(nextTab);
    setPullOffset(0);
    setRubberOffset(0);
    telegram?.HapticFeedback?.selectionChanged();
  };

  return (
    <main className="shell">
      <section className="app-surface">
        {error && !authReady ? (
          <div className="state error-state">{error}</div>
        ) : (
          <>
          {toast ? <div className="toast" role="status">{toast}</div> : null}
          <div
            className={`content${isTouchDragging ? " dragging" : ""}${pullOffset > 0 ? " has-pull" : ""}`}
            ref={contentRef}
            style={contentStyle}
            onTouchStart={handleContentTouchStart}
            onTouchMove={handleContentTouchMove}
            onTouchEnd={handleContentTouchEnd}
            onTouchCancel={handleContentTouchEnd}
          >
            {tab === "requests" ? (
              <div className={`pull-refresh${pullOffset >= PULL_REFRESH_THRESHOLD ? " ready" : ""}${refreshingRequests ? " refreshing" : ""}`}>
                {pullRefreshText}
              </div>
            ) : null}
            <div className="content-inner">
            <header className="topbar">
              <div>
                <p className="eyebrow">Распил iFLY</p>
                <h1>{screenTitle}</h1>
              </div>
            </header>

            {loading ? (
              tab === "requests" ? (
                <RequestsSkeleton />
              ) : tab === "profile" ? (
                <ProfileSkeleton />
              ) : (
                <CreateSkeleton />
              )
            ) : tab === "requests" ? (
              <>
                <section className="requests-section">
                  <div className="block-title">
                    <span>Активные</span>
                    <strong>{activeMyRequests.length}</strong>
                  </div>
                  {activeMyRequests.length > 0 ? (
                    activeMyRequests.map((item) => (
                      <article className="request-card" key={item.id}>
                        <div>
                          <strong>{formatHourRange(item.min_hours, item.max_hours)}</strong>
                          <span>{requestCostText(item)} · экономия {requestSavingsText(item)}</span>
                        </div>
                        <small>{formatRequestLifetime(item.expires_on)} · {requestStatus(item)}</small>
                        {item.discussion_link ? (
                          <button className="request-link" type="button" onClick={() => openExternalLink(item.discussion_link!)}>
                            Открыть группу
                          </button>
                        ) : null}
                        <button className="request-cancel" type="button" onClick={cancelRequest} disabled={saving}>
                          Отменить заявку
                        </button>
                      </article>
                    ))
                  ) : (
                    <p className="empty-note">Активных заявок нет.</p>
                  )}
                </section>

                <section className="requests-section">
                  <div className="block-title">
                    <span>История</span>
                    <strong>{historyMyRequests.length}</strong>
                  </div>
                  {historyMyRequests.length > 0 ? (
                    historyMyRequests.map((item) => (
                      <article className="request-card" key={item.id}>
                        <div>
                          <strong>{formatHourRange(item.min_hours, item.max_hours)}</strong>
                          <span>{requestCostText(item)} · экономия {requestSavingsText(item)}</span>
                        </div>
                        <small>{formatFullDate(item.created_at)} · {requestStatus(item)}</small>
                        {item.discussion_link ? (
                          <button className="request-link" type="button" onClick={() => openExternalLink(item.discussion_link!)}>
                            Открыть группу
                          </button>
                        ) : null}
                      </article>
                    ))
                  ) : (
                    <p className="empty-note">Истории пока нет.</p>
                  )}
                </section>
                {error ? <p className="inline-error">{error}</p> : null}
              </>
            ) : tab === "profile" ? (
              <>
                <section className="profile-card">
                  <span>Всего сэкономлено</span>
                  <strong>{formatMoney(profile.total_savings_byn)}</strong>
                </section>
                <div className="stats-grid">
                  <section>
                    <span>Распилы</span>
                    <strong>{profile.split_count}</strong>
                  </section>
                  <section>
                    <span>Куплено часов</span>
                    <strong>{formatHour(profile.total_hours)}</strong>
                  </section>
                </div>
                <section className="summary-list">
                  <div>
                    <span>Активные заявки</span>
                    <strong>{activeMyRequests.length}</strong>
                  </div>
                  <div>
                    <span>Участие всего</span>
                    <strong>{myRequests.length}</strong>
                  </div>
                </section>
                <section className="profile-form">
                  <div className="block-title">
                    <span>Данные в iFLY</span>
                    <strong>{iflyProfileFilled ? "Заполнено" : "Не заполнено"}</strong>
                  </div>
                  <label className="form-field">
                    <span>ФИО</span>
                    <input
                      className="text-input"
                      type="text"
                      value={iflyProfileForm.full_name}
                      maxLength={160}
                      autoComplete="name"
                      readOnly={iflyFieldsLocked}
                      onChange={(event) => updateIflyProfileField("full_name", event.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    <span>Телефон</span>
                    <input
                      className="text-input"
                      type="tel"
                      value={iflyProfileForm.phone}
                      placeholder="+375"
                      maxLength={40}
                      autoComplete="tel"
                      inputMode="tel"
                      pattern="[+0-9]*"
                      readOnly={iflyFieldsLocked}
                      onChange={(event) => updateIflyProfileField("phone", event.target.value)}
                    />
                  </label>
                  <label className="form-field">
                    <span>Email</span>
                    <input
                      className="text-input"
                      type="email"
                      value={iflyProfileForm.email}
                      placeholder="name@example.com"
                      maxLength={160}
                      autoComplete="email"
                      inputMode="email"
                      readOnly={iflyFieldsLocked}
                      onChange={(event) => updateIflyProfileField("email", event.target.value)}
                    />
                  </label>
                  <button className="profile-save" type="button" onClick={handleIflyProfileAction} disabled={profileSaving || !authReady}>
                    {profileSaving ? "Сохранение" : iflyProfileLocked ? "Редактировать" : "Сохранить данные"}
                  </button>
                  {profileNotice ? <p className="form-note">{profileNotice}</p> : null}
                </section>
                {error ? <p className="inline-error">{error}</p> : null}
              </>
            ) : mode === "view" && request ? (
              <>
                {requestNotice ? (
                  <section className="success-card">
                    <span className="success-icon">
                      <CheckIcon />
                    </span>
                    <div>
                      <strong>{requestNotice === "updated" ? "Запрос обновлен" : "Запрос создан"}</strong>
                      <small>
                        {formatHourRange(request.min_hours, request.max_hours)} · {formatMoneyRange(viewMinCost, viewMaxCost)} · {formatRequestLifetime(request.expires_on)}
                      </small>
                    </div>
                  </section>
                ) : null}

                <div className="summary-list">
                  <div>
                    <span>Часы</span>
                    <strong>{formatHourRange(request.min_hours, request.max_hours)}</strong>
                  </div>
                  <div>
                    <span>Шлем</span>
                    <strong>{request.needs_helmet ? "Нужен" : "Не нужен"}</strong>
                  </div>
                  <div>
                    <span>Актуальность</span>
                    <strong>{formatRequestLifetime(request.expires_on)}</strong>
                  </div>
                  <div>
                    <span>Отлетать в течении</span>
                    <strong>{VALIDITY_MONTHS} месяцев</strong>
                  </div>
                  {request.discussion_link ? (
                    <div>
                      <span>Группа распила</span>
                      <button className="link-button" type="button" onClick={() => openExternalLink(request.discussion_link!)}>
                        Открыть
                      </button>
                    </div>
                  ) : null}
                </div>

                {showExistingSplitContext ? (
                  <>
                    <section className="package-card">
                      <div className="package-head">
                        <div>
                          <span>Заявка</span>
                          <strong>{progress.status_text}</strong>
                        </div>
                        <p>
                          {progress.participant_count}/4 чел · {formatHourRange(progress.total_min_hours ?? progress.total_hours, progress.total_max_hours ?? progress.total_hours)}/10 ч
                        </p>
                      </div>
                      <div className="progress-track" aria-hidden="true">
                        <span style={{ width: `${progressPercent}%` }} />
                      </div>
                    </section>

                    <section className="participants">
                      <div className="block-title">
                        <span>Участники</span>
                        <strong>{requests.length}</strong>
                      </div>
                      {requests.map((item) => (
                        <div className="participant-row" key={item.id}>
                          <button className="participant-main" type="button" onClick={() => openProfile(item)}>
                            <span>{displayUser(item)}</span>
                            <small>
                              {formatHourRange(item.min_hours, item.max_hours)} · {requestCostText(item)}
                              {requestLifetimeSuffix(item.expires_on)}
                            </small>
                          </button>
                          <button className="copy-button" type="button" onClick={() => void copyUser(item)} aria-label="Скопировать ник">
                            Скоп.
                          </button>
                        </div>
                      ))}
                    </section>
                  </>
                ) : null}

                {error ? <p className="inline-error">{error}</p> : null}

                {activeRequest ? null : (
                  <button className="secondary-button" type="button" onClick={() => setMode("edit")} disabled={saving}>
                    Создать новый запрос
                  </button>
                )}
              </>
            ) : (
              <>
                {!botPrivateReady ? (
                  <section className="bot-auth-card">
                    <div>
                      <strong>Разрешите сообщения от бота</strong>
                      <span>Так бот сможет прислать личную ссылку на группу распила.</span>
                    </div>
                    <button type="button" onClick={requestBotAccess} disabled={botAuthPending}>
                      {botAuthPending ? "Ожидание" : "Разрешить"}
                    </button>
                  </section>
                ) : null}

                <section className="control-section">
                  <div className="section-head time-head">
                    <div>
                      <span>Время</span>
                      <strong>{formatHourRange(effectiveMinSelectedHours, effectiveMaxSelectedHours)}</strong>
                    </div>
                    <div className="segmented time-mode-tabs" role="group" aria-label="Режим выбора времени">
                      <button type="button" aria-pressed={hoursMode === "exact"} className={hoursMode === "exact" ? "selected" : ""} onClick={() => selectHoursMode("exact")}>
                        Точное
                      </button>
                      <button type="button" aria-pressed={hoursMode === "range"} className={hoursMode === "range" ? "selected" : ""} onClick={() => selectHoursMode("range")}>
                        Диапазон
                      </button>
                    </div>
                  </div>
                  {hoursMode === "exact" ? (
                    <SliderPrimitive.Root
                      className="range-root"
                      min={minRangeFloor}
                      max={10}
                      step={0.5}
                      value={[maxSelectedHours]}
                      onValueChange={updateExactHours}
                      aria-label="Точное количество часов"
                    >
                      <SliderPrimitive.Track className="range-track">
                        <SliderPrimitive.Range className="range-fill" />
                      </SliderPrimitive.Track>
                      <SliderPrimitive.Thumb className="range-thumb" aria-label="Часы" />
                    </SliderPrimitive.Root>
                  ) : (
                    <SliderPrimitive.Root
                      className="range-root"
                      min={minRangeFloor}
                      max={10}
                      step={0.5}
                      value={[minSelectedHours, maxSelectedHours]}
                      onValueChange={updateHourRange}
                      aria-label="Диапазон часов"
                    >
                      <SliderPrimitive.Track className="range-track">
                        <SliderPrimitive.Range className="range-fill" />
                      </SliderPrimitive.Track>
                      <SliderPrimitive.Thumb className="range-thumb" aria-label="Минимум часов" />
                      <SliderPrimitive.Thumb className="range-thumb" aria-label="Максимум часов" />
                    </SliderPrimitive.Root>
                  )}
                  <div className="scale">
                    <span>1 ч</span>
                    <span>5.5 ч</span>
                    <span>10 ч</span>
                  </div>
                  <p className="slider-note">Отлетать это время можно в течении {VALIDITY_MONTHS} месяцев</p>
                  {maxRangeFloor > 1 ? (
                    <p className="min-note">☝️ Для этого распила нельзя меньше {formatHour(maxRangeFloor)}.</p>
                  ) : null}
                </section>

                <label className="helmet-toggle">
                  <input
                    type="checkbox"
                    checked={needsHelmet}
                    onChange={(event) => {
                      setNeedsHelmet(event.target.checked);
                      telegram?.HapticFeedback?.selectionChanged();
                    }}
                  />
                  <span>
                    <strong>Нужен шлем</strong>
                    <small>+{HELMET_HOUR_PRICE} BYN/час</small>
                  </span>
                  <span className="toggle-ui" />
                </label>

                <section className="control-section compact">
                  <div className="section-head compact-head">
                    <div>
                      <span>Актуальность</span>
                      <strong>{expiresOn ? `До ${formatDateValue(expiresOn)}` : "Бессрочно"}</strong>
                    </div>
                  </div>
                  <div className="expiry-presets" role="group" aria-label="Срок жизни заявки">
                    <button type="button" aria-pressed={!expiresOn} className={!expiresOn ? "selected" : ""} onClick={() => selectExpiresOn("")}>
                      Без срока
                    </button>
                    <button type="button" aria-pressed={expiresOn === weekExpiry} className={expiresOn === weekExpiry ? "selected" : ""} disabled={!weekExpiry} onClick={() => selectExpiresOn(weekExpiry)}>
                      7 дней
                    </button>
                    <button type="button" aria-pressed={expiresOn === twoWeekExpiry} className={expiresOn === twoWeekExpiry ? "selected" : ""} disabled={!twoWeekExpiry} onClick={() => selectExpiresOn(twoWeekExpiry)}>
                      14 дней
                    </button>
                  </div>
                  <div className="form-field expiry-date-field">
                    <span>Дата снятия</span>
                    {expiresOn ? (
                      <input
                        className="text-input"
                        type="date"
                        value={expiresOn}
                        min={tomorrow}
                        onChange={(event) => selectExpiresOn(event.target.value)}
                      />
                    ) : (
                      <button className="text-input expiry-empty" type="button" onClick={() => selectExpiresOn(weekExpiry)} disabled={!weekExpiry}>
                        --.--.----
                      </button>
                    )}
                  </div>
                </section>

                <div className="receipt">
                  <div>
                    <span>Пакет</span>
                    <strong>{formatMoneyRange(effectiveMinSelectedHours * BASE_HOUR_PRICE, effectiveMaxSelectedHours * BASE_HOUR_PRICE)}</strong>
                  </div>
                  <div>
                    <span>Шлем</span>
                    <strong>{needsHelmet ? formatMoneyRange(effectiveMinSelectedHours * HELMET_HOUR_PRICE, effectiveMaxSelectedHours * HELMET_HOUR_PRICE) : "0 BYN"}</strong>
                  </div>
                  <div>
                    <span>Экономия</span>
                    <strong>{formatMoneyRange(minSavings, maxSavings)}</strong>
                  </div>
                  <div>
                    <span>Итого</span>
                    <strong>{formatMoneyRange(minCost, maxCost)}</strong>
                  </div>
                </div>

                {showExistingSplitContext ? (
                  <>
                    <section className="package-card">
                      <div className="package-head">
                        <div>
                          <span>Заявка</span>
                          <strong>{progress.status_text}</strong>
                        </div>
                        <p>
                          {progress.participant_count}/4 чел · {formatHourRange(progress.total_min_hours ?? progress.total_hours, progress.total_max_hours ?? progress.total_hours)}/10 ч
                        </p>
                      </div>
                      <div className="progress-track" aria-hidden="true">
                        <span style={{ width: `${progressPercent}%` }} />
                      </div>
                    </section>

                    <section className="participants">
                      <div className="block-title">
                        <span>Участники</span>
                        <strong>{requests.length}</strong>
                      </div>
                      {requests.map((item) => (
                        <div className="participant-row" key={item.id}>
                          <button className="participant-main" type="button" onClick={() => openProfile(item)}>
                            <span>{displayUser(item)}</span>
                            <small>
                              {formatHourRange(item.min_hours, item.max_hours)} · {requestCostText(item)}
                              {requestLifetimeSuffix(item.expires_on)}
                            </small>
                          </button>
                          <button className="copy-button" type="button" onClick={() => void copyUser(item)} aria-label="Скопировать ник">
                            Скоп.
                          </button>
                        </div>
                      ))}
                    </section>
                  </>
                ) : null}

                {error ? <p className="inline-error">{error}</p> : null}
                {request ? (
                  <button className="secondary-button" type="button" onClick={() => setMode("view")} disabled={saving}>
                    Назад
                  </button>
                ) : null}
              </>
            )}
            </div>
          </div>
          {showBottomAction ? (
            <div className={`bottom-action${activeRequest ? " with-exit" : ""}`}>
              <div className="bottom-price">
                <span>К оплате</span>
                <strong>{bottomCostText}</strong>
              </div>
              <div className="bottom-buttons">
                <button className="primary-button" type="button" onClick={handleBottomAction} disabled={bottomDisabled}>
                  {botAuthPending ? "Ожидание" : saving ? "Сохранение" : bottomLabel}
                </button>
                {activeRequest ? (
                  <button className="exit-button" type="button" onClick={cancelRequest} disabled={saving}>
                    Выйти из распила
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          <nav className="bottom-nav" aria-label="Основная навигация">
            {NAV_ITEMS.map((item) => (
              <button type="button" className={tab === item.tab ? "selected" : ""} onClick={() => selectTab(item.tab)} key={item.tab}>
                <span className="nav-icon">
                  <TabIcon tab={item.tab} />
                </span>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
          </>
        )}
      </section>
    </main>
  );
}
