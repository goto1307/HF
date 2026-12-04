"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthProvider";
import { CLAIM_COLUMNS, COUPON_COLUMNS, type Coupon, type CouponClaim } from "@/lib/coupon";
import { loginPath } from "@/lib/nav";
import { isAdminEmail } from "@/lib/adminEmails";
import Header from "@/components/Header";
import Skeleton from "@/components/Skeleton";
import CouponBoxList from "@/components/CouponBoxList";
import { IconPencil } from "@/components/icons";

// HOKUMA のマイページ(フリマ・クーポンなど、HOKUMA 全体の自分の情報)。
// フリマの出品・購入は、フリマのマイページ(/mypage)にある。
// ※ いまは運営だけの試作(☰ のホーム画面から開く)。プロフィールの編集・退会は、まだフリマのマイページにある
export default function MePage() {
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();
  const [rows, setRows] = useState<{ claim: CouponClaim; coupon: Coupon }[] | null>(null);
  // 名前の横に出す、もらった評価(平均と件数)と一言
  const [rating, setRating] = useState<{ avg: number; count: number } | null>(null);
  const [bio, setBio] = useState("");

  useEffect(() => {
    if (!user) return;
    (async () => {
      const [{ data: rv }, { data: pf }] = await Promise.all([
        supabase.from("review").select("rating").eq("seller_id", user.id),
        supabase.from("profile").select("bio").eq("user_id", user.id).maybeSingle(),
      ]);
      const list = (rv as { rating: number }[] | null) ?? [];
      setRating(list.length ? { avg: list.reduce((t, r) => t + r.rating, 0) / list.length, count: list.length } : { avg: 0, count: 0 });
      setBio((pf as { bio: string | null } | null)?.bio ?? "");
    })();
  }, [user]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.replace(loginPath("/me")); return; }
    // 速く出すため: ① 前に開いたときの中身をブラウザに覚えておき、すぐに出す
    //               ② 自分の受け取り記録とクーポンを、順番に待たずに同時に読む(前は2回続けて待っていた)
    const cacheKey = `hokuma-me-coupons-${user.id}`;
    (async () => {
      try {
        const cached = sessionStorage.getItem(cacheKey);
        if (cached) setRows(JSON.parse(cached));
      } catch {
        // 覚えておけないブラウザでは、読み込みを待つだけ
      }
      const [{ data: claims }, { data: coupons }] = await Promise.all([
        supabase.from("coupon_claim").select(CLAIM_COLUMNS).eq("user_id", user.id),
        supabase.from("coupon").select(COUPON_COLUMNS),
      ]);
      const list = (claims as CouponClaim[] | null) ?? [];
      const byId = new Map(((coupons as Coupon[] | null) ?? []).map((c) => [c.id, c]));
      const next = list.filter((c) => byId.has(c.coupon_id)).map((claim) => ({ claim, coupon: byId.get(claim.coupon_id)! }));
      setRows(next);
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        // 何もしない
      }
    })();
  }, [authLoading, user, router]);

  const nickname: string = user?.user_metadata?.nickname || "ニックネーム未設定";
  const avatar: string | undefined = user?.user_metadata?.avatar_url;

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <Header section="account" />
      <main className="mx-auto max-w-md px-6 pb-16 pt-8">
        {/* 自分 */}
        <div className="flex items-center gap-4">
          {avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={avatar} alt="" className="h-16 w-16 rounded-full bg-white object-cover ring-2 ring-orange-100" />
          ) : (
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-orange-700 text-2xl font-extrabold text-white">
              {nickname.slice(0, 1)}
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate text-2xl font-extrabold leading-tight">{nickname}</p>
            {/* 評価と一言 */}
            {rating && (
              <Link href="/mypage/reviews" className="mt-0.5 flex items-center gap-1 text-sm text-stone-600 hover:underline">
                <span className="text-amber-500" aria-hidden>★</span>
                {rating.count > 0 ? (
                  <>
                    <span className="font-bold">{rating.avg.toFixed(1)}</span>
                    <span className="text-stone-400">（{rating.count}件）</span>
                  </>
                ) : (
                  <span className="text-stone-400">まだ評価はありません</span>
                )}
              </Link>
            )}
            {bio && <p className="mt-1 text-sm text-stone-600 line-clamp-2">{bio}</p>}
            {/* わかりやすいよう、枠つきのボタンにする */}
            <Link
              href="/mypage"
              className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-orange-700 px-3.5 py-1.5 text-sm font-bold text-orange-700 hover:bg-orange-50"
            >
              <IconPencil size={13} />
              プロフィールを編集
            </Link>
          </div>
        </div>

        {/* クーポンボックス */}
        <section className="mt-10" aria-labelledby="box-heading">
          <div className="flex items-baseline justify-between">
            <h2 id="box-heading" className="text-xl font-extrabold">クーポンボックス</h2>
            <Link href="/coupons/box" className="text-sm font-bold text-orange-700">すべて見る</Link>
          </div>
          <div className="mt-4">
            {rows === null ? <Skeleton className="h-24 rounded-2xl" /> : <CouponBoxList rows={rows.slice(0, 3)} compact theme="light" isAdmin={isAdminEmail(user?.email)} />}
          </div>
        </section>

        {/* フリマ */}
        <section className="mt-10" aria-labelledby="market-heading">
          <h2 id="market-heading" className="text-xl font-extrabold">フリマ</h2>
          <ul className="mt-4 divide-y divide-stone-100 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            {[
              // それぞれ、その一覧だけのページへ
              { href: "/mypage/trading", label: "取引中の商品" },
              { href: "/mypage/selling", label: "出品中の商品" },
              { href: "/mypage/purchased", label: "購入した商品" },
              { href: "/mypage/sold", label: "売れた商品" },
              { href: "/mypage/reviews", label: "評価" },
              { href: "/mypage/demands", label: "自分の「欲しい！」" },
            ].map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="flex items-center justify-between px-4 py-3.5 font-bold hover:bg-orange-50">
                  {l.label}
                  <span aria-hidden className="text-stone-400">›</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        {/* アカウント */}
        <section className="mt-10" aria-labelledby="account-heading">
          <h2 id="account-heading" className="text-xl font-extrabold">アカウント</h2>
          <ul className="mt-4 divide-y divide-stone-100 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm">
            <li><Link href="/mypage" className="block px-4 py-3.5 font-bold hover:bg-orange-50">プロフィール・ブロック・退会</Link></li>
            <li><Link href="/privacy" className="block px-4 py-3.5 font-bold hover:bg-orange-50">プライバシーポリシー</Link></li>
            <li><Link href="/logout" className="block px-4 py-3.5 font-bold text-red-600 hover:bg-orange-50">ログアウト</Link></li>
          </ul>
        </section>

        {/* 非公認の表示と規約(全ページの下に出していたものを、マイページだけに置く) */}
        <footer className="mt-12 border-t border-stone-200 pt-6 text-center text-xs text-stone-400">
          <p className="mb-2">HOKUMAは北海道大学非公認の、学生個人が運営する非公式サービスです。北海道大学とは関係ありません。</p>
          <div className="flex justify-center gap-4">
            <Link href="/terms" className="text-stone-500 hover:text-orange-700 underline transition-colors">利用規約</Link>
            <Link href="/privacy" className="text-stone-500 hover:text-orange-700 underline transition-colors">プライバシーポリシー</Link>
          </div>
        </footer>
      </main>
    </div>
  );
}
