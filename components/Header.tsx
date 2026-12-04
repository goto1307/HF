"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthProvider";
import { isAdminEmail } from "@/lib/adminEmails";
import HokkumaMascot from "@/components/HokkumaMascot";
import DemandBubbles from "@/components/DemandBubbles";
import InstallGuide from "@/components/InstallGuide";
import { useIsStandalone } from "@/lib/standalone";
import AppLauncher from "@/components/AppLauncher";
import { SECTIONS, type SectionKey, useAppsOpen } from "@/lib/appSections";
import { introPending, subscribeIntroClosed } from "@/lib/firstTime";
import { loginPath } from "@/lib/nav";
import { IconSearch, IconBell, IconMenu, IconHome, IconCamera, IconMessage, IconCheckCircle, IconWarning, IconX } from "@/components/icons";

type Notification = {
  id: number;
  message: string;
  item_id: number | null;
  demand_id: number | null;
  link?: string | null; // お知らせを押したときに開くサイト内のページ(migration PART BF)
  read: boolean;
  created_at: string;
};

function timeAgo(iso: string) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const min = Math.floor(diffMs / 60000);
  if (min < 1) return "たった今";
  if (min < 60) return `${min}分前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}時間前`;
  const day = Math.floor(hour / 24);
  return `${day}日前`;
}

// send_demand_reminders は同じタブで何度も呼ばない
let remindersChecked = false;

// 見えるクーポンがあるか(公開中のもの。運営には非公開のものも見える)。ページを移動するたびに調べ直さない
let couponCheck: Promise<boolean> | null = null;
function hasVisibleCoupon() {
  couponCheck ??= Promise.resolve(
    supabase.from("coupon").select("id").limit(1).then(({ data }) => (data?.length ?? 0) > 0)
  );
  return couponCheck;
}

// 「☰ からクーポンのページに行けます」の吹き出しを、もう見た(閉じた)か。ブラウザごとに覚える
// ログインしている人と、まだ登録していない人(ログインしていない人)で別々に覚える
// (登録前に閉じても、登録したあとにログインしている人向けの吹き出しはもう一度出す)
const COUPON_TIP_KEY = "hokuma-coupon-tip-seen";
const GUEST_COUPON_TIP_KEY = "hokuma-coupon-tip-guest-seen";
const noopSubscribe = () => () => {};
function seenFlag(key: string) {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return true; // 覚えられないブラウザでは、毎回出さない
  }
}
const couponTipSeen = () => seenFlag(COUPON_TIP_KEY);
const guestCouponTipSeen = () => seenFlag(GUEST_COUPON_TIP_KEY);

// section: いまどのサービスの中か。クーポンのページでは "coupons" にして、フリマ用のタブなどを出さない
// (いまは運営だけの試作。一般の人にはこれまでどおりフリマのヘッダーを出す)
export default function Header({ section = "market" }: { section?: SectionKey } = {}) {
  const standalone = useIsStandalone();
  const { user, loading: authLoading } = useAuth();
  const isAdmin = isAdminEmail(user?.email);
  // クーポンの地図・☰ のホーム画面などの新しい画面を出すか(運営はいつでも、一般の人は公開日時から)
  const appsOpen = useAppsOpen(user?.email);
  const [showGuide, setShowGuide] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const notificationsRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [showCoupons, setShowCoupons] = useState(false);
  // ☰ から開くホーム画面(運営だけの試作)
  const [showLauncher, setShowLauncher] = useState(false);
  const closeLauncher = useCallback(() => setShowLauncher(false), []);
  // ログインしている人に、☰ からクーポンのページに行けることを一度だけ知らせる
  const tipSeenStored = useSyncExternalStore(noopSubscribe, couponTipSeen, () => true);
  const [tipClosed, setTipClosed] = useState(false);
  // 登録したばかりの人は、トップでホックマの紹介が先に出るので、紹介を閉じてから出す
  const waitingIntro = useSyncExternalStore(
    subscribeIntroClosed,
    () => !!user && pathname === "/" && introPending(user.id, user.created_at),
    () => true,
  );
  const showCouponTip = !!user && appsOpen && section === "market" && !tipSeenStored && !tipClosed && !waitingIntro;
  const closeCouponTip = () => {
    try { localStorage.setItem(COUPON_TIP_KEY, "1"); } catch { /* 覚えられなくても閉じる */ }
    setTipClosed(true);
  };
  // まだ登録していない人(ログインしていない人)には、× で消せる小さな吹き出しを出す
  const guestTipSeenStored = useSyncExternalStore(noopSubscribe, guestCouponTipSeen, () => true);
  const [guestTipClosed, setGuestTipClosed] = useState(false);
  const showGuestCouponTip =
    !authLoading && !user && appsOpen && showCoupons && section === "market" && !guestTipSeenStored && !guestTipClosed;
  const closeGuestCouponTip = () => {
    try { localStorage.setItem(GUEST_COUPON_TIP_KEY, "1"); } catch { /* 覚えられなくても閉じる */ }
    setGuestTipClosed(true);
  };
  // フリマ以外のサービス(クーポン・マイページ)では、フリマ用のタブを出さない
  const inCoupons = appsOpen && section !== "market";
  const homeHref = appsOpen ? SECTIONS[section].home : "/";
  const subtitle = appsOpen ? SECTIONS[section].subtitle : "北大生専用のフリマ";

  // 画面の右上から左下へなぞると、指の動きに合わせてホーム画面が広がる。離したときに十分広がっていれば開く(運営だけの試作)
  const [dragRadius, setDragRadius] = useState<number | null>(null);
  useEffect(() => {
    if (!appsOpen) return;
    let start: { x: number; y: number } | null = null;
    let radius = 0;
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0];
      start = t.clientX > window.innerWidth - 90 && t.clientY < 120 ? { x: t.clientX, y: t.clientY } : null;
      radius = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const t = e.touches[0];
      const dx = start.x - t.clientX; // 左へ動いた量
      const dy = t.clientY - start.y; // 下へ動いた量
      if (dx < 0 || dy < 0) { radius = 0; setDragRadius(null); return; }
      // 指の位置まで届く大きさ × 少し大きめにして、なぞった先が見えるようにする
      radius = Math.hypot(dx, dy) * 1.6;
      if (radius > 12) setDragRadius(radius);
    };
    const onEnd = () => {
      if (!start) return;
      start = null;
      const enough = radius > Math.min(window.innerWidth, window.innerHeight) * 0.35;
      setDragRadius(null);
      if (enough) setShowLauncher(true);
    };
    document.addEventListener("touchstart", onStart, { passive: true });
    document.addEventListener("touchmove", onMove, { passive: true });
    document.addEventListener("touchend", onEnd);
    document.addEventListener("touchcancel", onEnd);
    return () => {
      document.removeEventListener("touchstart", onStart);
      document.removeEventListener("touchmove", onMove);
      document.removeEventListener("touchend", onEnd);
      document.removeEventListener("touchcancel", onEnd);
    };
  }, [appsOpen]);

  useEffect(() => {
    hasVisibleCoupon().then(setShowCoupons);
  }, [user]);

  useEffect(() => {
    if (!showNotifications) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (notificationsRef.current && !notificationsRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showNotifications]);

  useEffect(() => {
    if (!showMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showMenu]);

  const fetchNotifications = async () => {
    if (!user) return;
    // 期限が近い自分の欲しい！があれば、お知らせを作ってから読み込む(1回の訪問につき1回)
    if (!remindersChecked) {
      remindersChecked = true;
      await supabase.rpc("send_demand_reminders");
    }
    const { data } = await supabase
      .from("notification")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(20);
    if (data) setNotifications(data);
  };

  useEffect(() => {
    fetchNotifications();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // 通知が増えたり既読になったりしたら、開いたままでも数を更新する(migration PART AL)。
  // スマホでアプリを切り替えて戻ってきたときも読み直す
  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`notifications-${user.id}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", {
        event: "*",
        schema: "public",
        table: "notification",
        filter: `user_id=eq.${user.id}`,
      }, () => { fetchNotifications(); })
      .subscribe();
    const onVisible = () => { if (document.visibilityState === "visible") fetchNotifications(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // サイトを見ている間は、1分ごとに「見ている」ことを記録する。見ている人には、
  // チャットのまとめメール(1時間おき)を送らないため(migration PART AO)
  useEffect(() => {
    if (!user) return;
    const touch = () => {
      if (document.visibilityState !== "visible") return;
      supabase.rpc("touch_site_presence").then(() => {});
    };
    touch();
    const timer = setInterval(touch, 60000);
    document.addEventListener("visibilitychange", touch);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [user]);

  const unreadCount = notifications.filter((n) => !n.read).length;
  // 取引相手から未読のメッセージが届いている取引の数(「取引中」タブのバッジに出す)。
  // 文言は DB の notify_on_new_message() が作るものと一致させること
  const unreadDealCount = new Set(
    notifications
      .filter((n) => !n.read && n.item_id && n.message.includes("取引相手からメッセージが届きました"))
      .map((n) => n.item_id),
  ).size;

  const handleOpenNotifications = () => {
    setShowNotifications((v) => !v);
    if (!showNotifications) fetchNotifications();
  };

  const markAllRead = async () => {
    if (!user) return;
    await supabase.from("notification").update({ read: true }).eq("user_id", user.id).eq("read", false);
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleNotificationClick = async (n: Notification) => {
    if (!n.read) {
      await supabase.from("notification").update({ read: true }).eq("id", n.id);
      setNotifications((prev) => prev.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    }
    setShowNotifications(false);
    // 運営からのお知らせ(規約の変更など)。外のサイトへは飛ばさないよう、"/" から始まるサイト内のパスだけ開く
    if (n.link && n.link.startsWith("/") && !n.link.startsWith("//")) { router.push(n.link); return; }
    if (n.demand_id && !n.item_id) { router.push(`/demands?mine=1&id=${n.demand_id}`); return; }
    if (!n.item_id) return;
    // 個別チャットの通知は、商品ページを経由せずチャット画面へ直接開く。
    // 文言は DB の notify_on_new_message() が作るものと一致させること。
    const isPrivateChat = n.message.includes("取引相手からメッセージが届きました");
    router.push(isPrivateChat ? `/items/${n.item_id}/chat` : `/items/${n.item_id}`);
  };

  const handleSearch = () => {
    const trimmed = query.trim();
    router.push(trimmed ? `/?q=${encodeURIComponent(trimmed)}` : "/");
  };

  return (
    <>
      <header className="sticky top-0 z-20 bg-orange-700 text-white shadow-md">
        <div className="relative max-w-6xl mx-auto flex justify-between items-center gap-2 sm:gap-4 px-3 sm:px-4 py-3.5">
          <Link href={homeHref} className="flex items-center gap-1.5 hover:opacity-90 transition-opacity shrink-0">
            <HokkumaMascot size={34} className="shrink-0 -my-1" />
            <span className="flex flex-col leading-tight">
              <span className="text-lg sm:text-xl font-extrabold tracking-tight">HOKUMA</span>
              <span className="text-[10px] sm:text-[13px] font-bold text-white whitespace-nowrap">{subtitle}</span>
            </span>
          </Link>
          {pathname === "/" && (
            <div className="flex-1 hidden sm:flex items-center gap-2">
              <div className="flex-1 max-w-md flex items-center bg-white rounded-full px-4 py-2">
                <IconSearch size={16} className="text-stone-400 mr-2" />
                <input
                  type="text"
                  maxLength={100}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                  placeholder="検索"
                  className="flex-1 outline-none text-sm text-stone-800"
                />
              </div>
              {user && (
                <Link
                  href="/mypage/items"
                  className="hidden md:inline-block text-xs font-bold px-3 py-2 rounded-full bg-white/10 hover:bg-white/30 transition-colors whitespace-nowrap shrink-0"
                >
                  出品・売れた商品
                </Link>
              )}
            </div>
          )}
          <nav className="flex items-center gap-1 sm:gap-2 shrink-0">
            {user ? (
              <>
                <div ref={notificationsRef}>
                  <button
                    onClick={handleOpenNotifications}
                    className="relative w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full hover:bg-white/25 transition-colors"
                    aria-label="通知"
                  >
                    <IconBell size={22} />
                    {unreadCount > 0 && (
                      <span className="absolute top-0.5 right-0.5 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-[16px] h-4 px-1 flex items-center justify-center">
                        {unreadCount > 9 ? "9+" : unreadCount}
                      </span>
                    )}
                  </button>
                  {showNotifications && (
                    <div className="absolute right-0 mt-2 w-72 max-w-[calc(100vw-1.5rem)] bg-white text-stone-800 rounded-2xl shadow-lg border border-stone-200 overflow-hidden z-30">
                      <div className="flex items-center justify-between px-4 py-2.5 border-b border-stone-100">
                        <p className="font-bold text-sm">通知</p>
                        {unreadCount > 0 && (
                          <button onClick={markAllRead} className="text-xs text-orange-700 font-bold hover:underline">
                            すべて既読にする
                          </button>
                        )}
                      </div>
                      <div className="max-h-80 overflow-y-auto">
                        {notifications.length === 0 ? (
                          <p className="text-center text-stone-400 text-sm py-8">通知はありません</p>
                        ) : (
                          notifications.map((n) => (
                            <button
                              key={n.id}
                              onClick={() => handleNotificationClick(n)}
                              className={`w-full text-left px-4 py-3 border-b border-stone-100 last:border-b-0 hover:bg-orange-100 transition-colors ${!n.read ? "bg-orange-50" : ""}`}
                            >
                              <p className="text-sm text-stone-700">{n.message}</p>
                              <p className="text-xs text-stone-400 mt-0.5">{timeAgo(n.created_at)}</p>
                            </button>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
                <Link
                  href={appsOpen ? "/me" : "/mypage"}
                  className="flex items-center gap-1.5 sm:gap-2 bg-white text-orange-700 pl-1.5 pr-1.5 sm:pl-2 sm:pr-4 py-1.5 rounded-full font-bold text-sm hover:bg-orange-100 transition-colors"
                >
                  {user.user_metadata?.avatar_url ? (
                    <img src={user.user_metadata.avatar_url} alt="" className="w-6 h-6 rounded-full object-cover" />
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-orange-700 text-white flex items-center justify-center text-xs font-bold">
                      {(user.user_metadata?.nickname || user.email || "?")[0]}
                    </span>
                  )}
                  <span className="hidden sm:inline">マイページ</span>
                </Link>
              </>
            ) : (
              <>
                <Link
                  href={loginPath(pathname)}
                  className="bg-white text-orange-700 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-full font-bold text-xs sm:text-sm hover:bg-orange-100 transition-colors whitespace-nowrap"
                >
                  ログイン
                </Link>
                <Link
                  href="/join"
                  className="border border-white/70 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-full text-xs sm:text-sm font-bold hover:bg-white/25 transition-colors whitespace-nowrap"
                >
                  新規登録
                </Link>
              </>
            )}
            <div ref={menuRef} className="relative">
              {appsOpen ? (
                // 目立つ家のマークで、画面いっぱいのホーム画面(フリマ・クーポン・マイページ)を開く
                <button
                  onClick={() => { if (showCouponTip) closeCouponTip(); if (showGuestCouponTip) closeGuestCouponTip(); setShowLauncher(true); }}
                  className="ml-0.5 w-11 h-11 flex items-center justify-center rounded-2xl bg-white text-orange-700 shadow-sm hover:bg-orange-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white transition-colors"
                  aria-label="HOKUMAのホーム画面(フリマ・クーポン・マイページ)を開く"
                >
                  <IconHome size={26} />
                </button>
              ) : null}
              {appsOpen && showGuestCouponTip && (
                <div className="absolute right-0 top-full mt-3 z-40 whitespace-nowrap bg-white text-stone-800 rounded-2xl shadow-lg border-2 border-orange-300 pl-4 pr-10 py-3.5 text-left">
                  <span className="absolute -top-1.5 right-3.5 w-3 h-3 bg-white border-l border-t border-orange-200 rotate-45" aria-hidden="true" />
                  <p className="text-base font-black text-orange-800 leading-snug">クーポンはこちら</p>
                  <button
                    onClick={closeGuestCouponTip}
                    className="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center text-stone-400 hover:bg-stone-100"
                    aria-label="閉じる"
                  >
                    <IconX size={14} />
                  </button>
                </div>
              )}
              {appsOpen && showCouponTip && (
                <div className="absolute right-0 top-full mt-3 z-40 whitespace-nowrap bg-white text-stone-800 rounded-2xl shadow-lg border-2 border-orange-300 pl-4 pr-10 py-3.5 text-left">
                  <span className="absolute -top-1.5 right-3.5 w-3 h-3 bg-white border-l border-t border-orange-200 rotate-45" aria-hidden="true" />
                  <p className="text-base font-black text-orange-800 leading-snug">クーポンはこちら</p>
                  <button
                    onClick={closeCouponTip}
                    className="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center text-stone-400 hover:bg-stone-100"
                    aria-label="閉じる"
                  >
                    <IconX size={14} />
                  </button>
                </div>
              )}
              {!appsOpen ? (
              <button
                onClick={() => setShowMenu((v) => !v)}
                className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full hover:bg-white/25 transition-colors"
                aria-label="メニュー"
              >
                <IconMenu size={18} />
              </button>
              ) : null}
              {showMenu && !appsOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-white text-stone-800 rounded-2xl shadow-lg border border-stone-200 overflow-hidden z-30">
                  {isAdmin && (
                    <>
                      <p className="px-4 pt-3 pb-1 text-[11px] font-bold text-stone-400">管理者メニュー</p>
                      <Link href="/admin/reports" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        通報一覧
                      </Link>
                      <Link href="/admin/users" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        ユーザー管理
                      </Link>
                      <Link href="/admin/items" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        商品/チャット
                      </Link>
                      <Link href="/admin/reviews" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        評価一覧
                      </Link>
                      <Link href="/admin/demands" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        欲しい！一覧
                      </Link>
                      <Link href="/admin/stats" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        集計
                      </Link>
                      <Link href="/admin/coupons" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        クーポン集計
                      </Link>
                      <Link href="/admin/log" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors">
                        操作ログ
                      </Link>
                      <Link href="/admin/backup" onClick={() => setShowMenu(false)} className="block w-full text-left px-4 py-2.5 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100">
                        データバックアップ
                      </Link>
                    </>
                  )}
                  {/* 「初めての方に」は未ログインの人だけ。「ホーム画面に追加」はホーム画面から開いているときは出さない */}
                  {!user && (
                  <button
                    onClick={() => { setShowMenu(false); setShowGuide(true); }}
                    className="w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    初めての方に
                  </button>
                  )}
                  {!standalone && (
                  <button
                    onClick={() => { setShowMenu(false); setShowInstall(true); }}
                    className="w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    ホーム画面に追加
                  </button>
                  )}
                  {/* フリマのタブとは分けて、メニューの中に置く(入口はトップのお知らせ・インスタ・お店の張り紙が中心) */}
                  {showCoupons && (
                  <Link
                    href="/coupons"
                    onClick={() => setShowMenu(false)}
                    className="block w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    提携店のクーポン
                  </Link>
                  )}
                  <a
                    href="https://www.instagram.com/hokuma.official/"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setShowMenu(false)}
                    className="block w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    公式Instagram：@hokuma.official
                  </a>
                  <a
                    href="mailto:hokuma.official639@gmail.com"
                    onClick={() => setShowMenu(false)}
                    className="block w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    お問い合わせはこちら
                  </a>
                  {/* 画面の下の案内(非公認の表示・規約)はマイページだけに置いたので、メニューからも開けるようにする */}
                  <Link
                    href="/terms"
                    onClick={() => setShowMenu(false)}
                    className="block w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    利用規約
                  </Link>
                  <Link
                    href="/privacy"
                    onClick={() => setShowMenu(false)}
                    className="block w-full text-left px-4 py-3 text-sm font-bold hover:bg-stone-100 transition-colors border-b border-stone-100"
                  >
                    プライバシーポリシー
                  </Link>
                  {user && (
                    <Link
                      href="/logout"
                      onClick={() => setShowMenu(false)}
                      className="block w-full text-left px-4 py-3 text-sm font-bold text-red-500 hover:bg-red-100 transition-colors"
                    >
                      ログアウト
                    </Link>
                  )}
                </div>
              )}
            </div>
          </nav>
        </div>
        {pathname === "/" && (
          <div className="sm:hidden px-3 pb-3">
            <div className="flex items-center bg-white rounded-full px-4 py-2">
              <IconSearch size={16} className="text-stone-400 mr-2" />
              <input
                type="text"
                maxLength={100}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSearch()}
                placeholder="検索"
                className="flex-1 outline-none text-sm text-stone-800"
              />
            </div>
          </div>
        )}
        {/* 未ログインでも「商品を探す」「みんなの欲しい！」は見られるのでタブを出す(クーポンの中ではフリマのタブは出さない) */}
        {!inCoupons && (
        <div className="border-t border-white/20">
          <div className="max-w-6xl mx-auto px-3 sm:px-4 flex gap-1 overflow-x-auto">
            {[
              { href: "/", label: "商品を探す" },
              ...(user ? [{ href: "/mypage/items", label: "出品・購入商品" }] : []),
              { href: "/demands", label: "みんなの欲しい！" },
              // 今まさに取引している商品だけの一覧へ直接飛ぶ
              ...(user ? [{ href: "/mypage/trading", label: "取引中" }] : []),
            ].map((tab) => {
              const isActive =
                tab.href === "/" ? pathname === "/"
                : tab.href === "/demands" ? pathname.startsWith("/demands")
                : tab.href === "/mypage/trading" ? pathname === "/mypage/trading"
                : pathname.startsWith("/mypage/") && pathname !== "/mypage/trading";
              return (
                <Link
                  key={tab.label}
                  href={tab.href}
                  className={`shrink-0 flex items-center gap-1 px-3 py-2 text-xs sm:text-sm font-bold border-b-2 transition-colors ${
                    isActive ? "border-white text-white" : "border-transparent text-white/70 hover:text-white hover:border-white/50"
                  }`}
                >
                  {tab.label}
                  {/* 取引相手から新しいメッセージが届いている取引の数 */}
                  {tab.href === "/mypage/trading" && unreadDealCount > 0 && (
                    <span
                      className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] leading-[18px] text-center ring-2 ring-white"
                      aria-label={`新着メッセージのある取引 ${unreadDealCount}件`}
                    >
                      {unreadDealCount > 9 ? "9+" : unreadDealCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </div>
        )}
      </header>

      {appsOpen && (
        <AppLauncher
          open={showLauncher}
          dragRadius={showLauncher ? null : dragRadius}
          onClose={closeLauncher}
          loggedIn={!!user}
          isAdmin={isAdmin}
          onShowGuide={() => setShowGuide(true)}
          onShowInstall={() => setShowInstall(true)}
        />
      )}

      <DemandBubbles />

      {showInstall && <InstallGuide onClose={() => setShowInstall(false)} />}

      {showGuide && (
        <div
          className="fixed inset-0 z-40 bg-black/40 flex items-center justify-center p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-lg max-w-lg w-full max-h-[85vh] overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowGuide(false)}
              className="text-orange-700 font-bold mb-3 flex items-center gap-1 hover:text-orange-800 transition-colors text-sm"
            >
              <span aria-hidden>←</span> 戻る
            </button>
            <div className="flex items-start justify-between mb-1">
              <div className="flex items-center gap-2">
                <HokkumaMascot size={32} />
                <h2 className="text-xl font-extrabold text-stone-700">初めての方に</h2>
              </div>
              <button onClick={() => setShowGuide(false)} className="text-stone-400 hover:text-stone-600 transition-colors" aria-label="閉じる">
                <IconX size={20} />
              </button>
            </div>
            <p className="text-sm text-stone-600 font-bold mb-2">北大生が開発した、北大生専用のフリマサイトです。</p>
            <p className="text-sm text-stone-500 mb-6">いらないが、誰かの「ちょうどいい」になる。HOKUMAの使い方はかんたん3ステップです。</p>

            <div className="flex flex-col gap-3">
              <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 flex gap-3">
                <IconCamera size={26} className="shrink-0 text-orange-600" />
                <div>
                  <p className="text-xs font-bold text-orange-700 mb-0.5">STEP 1</p>
                  <p className="font-bold text-sm mb-1">出品する</p>
                  <p className="text-xs text-stone-500 leading-relaxed">
                    写真を撮って、タイトル・価格・カテゴリを入れるだけ。状態や大まかな場所、ハッシュタグも追加できます。
                  </p>
                </div>
              </div>

              <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 flex gap-3">
                <IconMessage size={26} className="shrink-0 text-orange-600" />
                <div>
                  <p className="text-xs font-bold text-orange-700 mb-0.5">STEP 2</p>
                  <p className="font-bold text-sm mb-1">やりとりする</p>
                  <p className="text-xs text-stone-500 leading-relaxed">
                    公開の質問チャットで気軽に質問できます。購入後は個別チャットで待ち合わせ場所・日時を相談します。
                  </p>
                </div>
              </div>

              <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 flex gap-3">
                <IconCheckCircle size={26} className="shrink-0 text-orange-600" />
                <div>
                  <p className="text-xs font-bold text-orange-700 mb-0.5">STEP 3</p>
                  <p className="font-bold text-sm mb-1">受け渡し・評価</p>
                  <p className="text-xs text-stone-500 leading-relaxed">
                    人通りの多い、明るい場所で直接受け渡し。取引が終わったら「取引を完了する」からお互いを評価できます。
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 bg-orange-50 border border-orange-200 rounded-2xl p-4">
              <p className="font-bold text-xs mb-2 text-orange-800 flex items-center gap-1"><IconWarning size={13} /> 安全なお取引のために</p>
              <ul className="text-xs text-stone-600 list-disc pl-4 flex flex-col gap-1">
                <li>受け渡しは人通りが多く明るい場所で行いましょう</li>
                <li>個人情報（住所など）はやり取りしないようにしましょう</li>
                <li>おかしいと感じた出品・ユーザーは商品ページから通報できます</li>
              </ul>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
