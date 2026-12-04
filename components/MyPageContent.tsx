"use client";
import { PageSkeleton } from "@/components/Skeleton";
import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthProvider";
import { ITEM_COLUMNS } from "@/lib/itemColumns";
import { isReservedNickname } from "@/lib/nickname";
import { validateImageFile } from "@/lib/resizeImage";
import { makeImagePath } from "@/lib/uploadPath";
import Header from "@/components/Header";
import HokkumaMascot from "@/components/HokkumaMascot";
import StarRating from "@/components/StarRating";
import ImageCropper from "@/components/ImageCropper";
import MyDemandsCard from "@/components/MyDemandsCard";
import { AVATAR_PRESETS } from "@/lib/avatarPresets";
import { IconPencil, IconPackage } from "@/components/icons";
import { loginPath, goBack } from "@/lib/nav";
import { toast } from "@/lib/toast";
import ItemThumb from "@/components/ItemThumb";

type Item = {
  id: number;
  title: string;
  price: number;
  category: string;
  nickname: string;
  image_url: string | null;
  image_urls: string[] | null;
  sold: boolean;
  received: boolean; // 受け渡しが終わったか(取引中の判定に使う)
};

type Review = {
  id: number;
  reviewer_nickname: string;
  rating: number;
  comment: string | null;
  created_at: string;
};

type BlockedUser = {
  blocked_id: string;
  nickname: string | null;
};

// マイページの中身。view で出す範囲を変える(app/mypage/*/page.tsx から使う)
//   all: プロフィール・ブロック・退会・評価・商品(/mypage)
//   items: 購入した商品・出品中・売れた商品だけ(/mypage/items。ヘッダーの「出品・購入商品」)
//   trading / selling / purchased / sold: その一覧だけ(HOKUMAのマイページのフリマの各項目から)
//   取引中 = 売れた(買った)けれど、まだ受け渡しが終わっていない商品(自分が出品したもの・買ったものの両方)
export type MyPageView = "all" | "items" | "trading" | "selling" | "purchased" | "sold";
const VIEW_TITLE: Record<Exclude<MyPageView, "all">, string> = {
  items: "出品・購入商品",
  trading: "取引中の商品",
  selling: "出品中の商品",
  purchased: "購入した商品",
  sold: "売れた商品",
};

export default function MyPageContent({ view = "all" }: { view?: MyPageView }) {
  const showTrading = view === "all" || view === "items" || view === "trading";
  const showPurchased = view === "all" || view === "items" || view === "purchased";
  const showSelling = view === "all" || view === "items" || view === "selling";
  const showSold = view === "all" || view === "items" || view === "sold";
  const [items, setItems] = useState<Item[]>([]);
  const [purchases, setPurchases] = useState<Item[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarCropFile, setAvatarCropFile] = useState<File | null>(null);
  const [bio, setBio] = useState("");
  const [gender, setGender] = useState("");
  const [age, setAge] = useState("");
  const [profileAvailable, setProfileAvailable] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  // null の間はアカウントに保存されているニックネームをそのまま表示する
  const [nicknameDraft, setNicknameDraft] = useState<string | null>(null);
  const [savingNickname, setSavingNickname] = useState(false);
  const [blockedUsers, setBlockedUsers] = useState<BlockedUser[]>([]);
  const [unblockingId, setUnblockingId] = useState<string | null>(null);
  const [unreadChatItems, setUnreadChatItems] = useState<Set<number>>(new Set());
  const { user, loading: authLoading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.push(loginPath());
      return;
    }

    const uid = user.id;
    const fetchData = async () => {
      // 以前は下の読み込みを1つずつ順番に待っていて(データベースはシンガポールにあり1回0.1〜0.6秒)、
      // マイページが出るまで合計1.5〜3秒かかっていた。順番に関係ないので、全部同時に読む
      const [itemsRes, reviewsRes, purchasedRes, unreadRes, blockedRes, profileRes] = await Promise.all([
        supabase
          .from("item")
          .select(ITEM_COLUMNS)
          .eq("user_id", uid)
          .order("created_at", { ascending: false }),
        supabase
          .from("review")
          .select("*")
          .eq("seller_id", uid)
          .order("created_at", { ascending: false }),
        // buyer_id は購入(mark_item_sold)時にセットされ、cancel_purchase等の
        // キャンセルで null に戻る。以前はメッセージ履歴から算出していたため、
        // キャンセル済みの取引が「購入した商品」に残り続けるバグがあった。
        // buyer_id は一般ユーザーが直接読めないため、自分の購入分だけ返す関数を使う
        supabase.rpc("my_purchased_items"),
        // 個別チャットの未読: 「取引相手からメッセージが届きました」の未読の通知がある取引
        // (文言は DB の notify_on_new_message() が作るものと一致させること)
        supabase
          .from("notification")
          .select("item_id")
          .eq("user_id", uid)
          .eq("read", false)
          .like("message", "%取引相手からメッセージが届きました%"),
        supabase
          .from("blocked_user")
          .select("blocked_id")
          .eq("blocker_id", uid)
          .order("created_at", { ascending: false }),
        supabase
          .from("profile")
          .select("bio,gender,age")
          .eq("user_id", uid)
          .maybeSingle(),
      ]);

      if (itemsRes.data) setItems(itemsRes.data);
      if (reviewsRes.data) setReviews(reviewsRes.data);
      if (purchasedRes.data) setPurchases(purchasedRes.data);
      setUnreadChatItems(new Set((unreadRes.data ?? []).map((r) => r.item_id).filter((id): id is number => id !== null)));

      // ブロックした人のニックネームは、ブロックした人の一覧がわかってから読む
      const blockedRows = blockedRes.data;
      if (blockedRows && blockedRows.length > 0) {
        const ids = blockedRows.map((r) => r.blocked_id);
        const { data: blockedItems } = await supabase.from("item").select("user_id,nickname").in("user_id", ids);
        const nicknameById = new Map((blockedItems ?? []).map((i) => [i.user_id, i.nickname]));
        setBlockedUsers(ids.map((id) => ({ blocked_id: id, nickname: nicknameById.get(id) ?? null })));
      }

      const { data: profileData, error: profileError } = profileRes;
      if (profileError) {
        setProfileAvailable(false);
      } else if (profileData) {
        setBio(profileData.bio || "");
        setGender(profileData.gender || "");
        setAge(profileData.age != null ? String(profileData.age) : "");
      }

      setDataLoading(false);
    };
    fetchData();
    // user そのものではなく user?.id で見る(同じ人のまま、ログイン情報が裏で更新されたときに読み直さない)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authLoading, user?.id, router]);

  const loading = authLoading || dataLoading;

  // 読み込みが終わってから中身が表示されるため、#purchased や #selling で開かれたときは
  // 表示後にその欄までスクロールする
  useEffect(() => {
    if (loading) return;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [loading]);
  const avgRating = reviews.length > 0 ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length : 0;
  const nothingYet = !loading && items.length === 0 && reviews.length === 0 && purchases.length === 0;

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user) return;

    const validationError = validateImageFile(file);
    if (validationError) { toast(validationError); return; }
    setAvatarCropFile(file);
  };

  const applyAvatarUrl = async (url: string) => {
    if (!user) return false;
    const { error: updateError } = await supabase.auth.updateUser({
      data: { avatar_url: url },
    });
    if (updateError) { toast("アイコンの更新に失敗しました"); return false; }
    // プロフィールテーブルにも保存し、チャットなど他の利用者からもアイコンが見えるようにする
    const { error: profileError } = await supabase.from("profile").upsert({
      user_id: user.id,
      avatar_url: url,
      updated_at: new Date().toISOString(),
    });
    if (profileError) { toast("アイコンの公開設定に失敗しました"); return false; }
    return true;
  };

  const handleAvatarCropConfirm = async (cropped: File) => {
    setAvatarCropFile(null);
    if (!user) return;
    setUploadingAvatar(true);
    const fileName = makeImagePath(`avatars/${user.id}_`);
    const { error: uploadError } = await supabase.storage.from("images").upload(fileName, cropped);
    if (uploadError) {
      toast(`アイコンのアップロードに失敗しました: ${uploadError.message}`);
      setUploadingAvatar(false);
      return;
    }
    const { data: urlData } = supabase.storage.from("images").getPublicUrl(fileName);
    await applyAvatarUrl(urlData.publicUrl);
    setUploadingAvatar(false);
  };

  const handleSelectPresetAvatar = async (url: string) => {
    setUploadingAvatar(true);
    await applyAvatarUrl(url);
    setUploadingAvatar(false);
  };

  const currentNickname: string = user?.user_metadata?.nickname || "";
  const nicknameInput = nicknameDraft ?? currentNickname;

  const handleSaveNickname = async () => {
    if (!user) return;
    const next = nicknameInput.trim();
    if (!next) { toast("ニックネームを入力してください"); return; }
    if (next === currentNickname) return;
    if (isReservedNickname(next)) { toast("このニックネームは使用できません（「運営」「公式」などを含む名前は使えません）"); return; }
    if (!confirm(`ニックネームを「${next}」に変更しますか？\n次に変更できるのは1週間後です。`)) return;
    setSavingNickname(true);
    // 出品・メッセージ・評価に保存されている名前もまとめて書き換える
    const { error } = await supabase.rpc("update_own_nickname", { p_nickname: next });
    if (error) {
      setSavingNickname(false);
      // 1週間の制限などは DB 側の文言(次に変更できる日時を含む)をそのまま出す
      toast(error.message || "ニックネームの変更に失敗しました");
      return;
    }
    const { error: updateError } = await supabase.auth.updateUser({ data: { nickname: next } });
    setSavingNickname(false);
    if (updateError) { toast("ニックネームの変更に失敗しました"); return; }
    setNicknameDraft(null);
    setItems((prev) => prev.map((i) => ({ ...i, nickname: next })));
    toast("ニックネームを変更しました");
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    if (age && (!Number.isFinite(Number(age)) || Number(age) < 0 || Number(age) > 120)) {
      toast("年齢には0〜120の数値を入力してください");
      return;
    }
    setSavingProfile(true);
    const { error } = await supabase.from("profile").upsert({
      user_id: user.id,
      bio: bio.trim() || null,
      gender: gender || null,
      age: age ? Number(age) : null,
      updated_at: new Date().toISOString(),
    });
    setSavingProfile(false);
    if (error) {
      setProfileAvailable(false);
      toast("プロフィールの保存に失敗しました。この機能は準備中の可能性があります。");
      return;
    }
    toast("プロフィールを保存しました");
  };

  const [deleteTarget, setDeleteTarget] = useState<Item | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showDeleteAccount, setShowDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);

  const handleUnblock = async (blockedId: string) => {
    if (!user) return;
    setUnblockingId(blockedId);
    const { error } = await supabase.from("blocked_user").delete().eq("blocker_id", user.id).eq("blocked_id", blockedId);
    setUnblockingId(null);
    if (error) { toast("ブロック解除に失敗しました"); return; }
    setBlockedUsers((prev) => prev.filter((b) => b.blocked_id !== blockedId));
  };

  const handleDeleteAccount = async () => {
    setDeletingAccount(true);
    const { error } = await supabase.rpc("delete_own_account");
    if (error) {
      setDeletingAccount(false);
      toast(`退会処理に失敗しました: ${error.message}`);
      return;
    }
    await supabase.auth.signOut();
    router.push("/");
  };

  const handleDelete = async () => {
    if (!deleteTarget || !user) return;
    setDeleting(true);
    const { data, error } = await supabase
      .from("item")
      .delete()
      .eq("id", deleteTarget.id)
      .eq("user_id", user.id)
      .select("id");
    setDeleting(false);
    if (error) { toast("削除に失敗しました"); return; }
    if (!data || data.length === 0) {
      toast("取引が成立した商品や、通報を受けている商品は削除できません。運営にお問い合わせください。");
      setDeleteTarget(null);
      return;
    }
    setItems(items.filter((item) => item.id !== deleteTarget.id));
    setDeleteTarget(null);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-stone-50">
        <PageSkeleton />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-stone-50">
      <Header />

      <main className="max-w-4xl mx-auto px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <button onClick={() => goBack(router)} className="text-orange-700 font-bold flex items-center gap-1 hover:text-orange-800 transition-colors">
            <span aria-hidden>←</span> 戻る
          </button>
          {view === "all" && (
          <div className="flex items-center gap-3 text-xs font-bold text-stone-500">
            <a href="#purchased" className="hover:text-orange-700 transition-colors">購入した商品へ</a>
            <a href="#selling" className="hover:text-orange-700 transition-colors">出品中の商品へ</a>
            <a href="#sold" className="hover:text-orange-700 transition-colors">売れた商品へ</a>
          </div>
          )}
        </div>
        {view !== "all" && <h2 className="text-2xl font-bold mb-6">{VIEW_TITLE[view]}</h2>}
        {view === "all" && (
        <>
        <div className="flex items-center gap-4 mb-8">
          <div className="relative shrink-0">
            {user?.user_metadata?.avatar_url ? (
              <img
                src={user.user_metadata.avatar_url}
                alt="アイコン"
                className="w-16 h-16 rounded-full object-cover border border-stone-200"
              />
            ) : (
              <div className="w-16 h-16 rounded-full bg-orange-700 text-white flex items-center justify-center text-xl font-bold">
                {(user?.user_metadata?.nickname || user?.email || "?")[0]}
              </div>
            )}
            <label className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-white border border-stone-300 shadow-sm flex items-center justify-center text-xs cursor-pointer hover:bg-stone-100 transition-colors">
              {uploadingAvatar ? "…" : <IconPencil size={11} />}
              <input type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} disabled={uploadingAvatar} />
            </label>
          </div>
          <div>
            <h2 className="text-xl font-bold mb-1">マイページ</h2>
            <p className="text-sm text-stone-500">{user?.user_metadata?.nickname || user?.email}</p>
            <div className="flex items-center gap-2 mt-2">
              <span className="text-xs text-stone-400">アイコン：</span>
              {AVATAR_PRESETS.map((url) => (
                <button
                  key={url}
                  type="button"
                  onClick={() => handleSelectPresetAvatar(url)}
                  disabled={uploadingAvatar}
                  className="w-8 h-8 rounded-full overflow-hidden border border-stone-200 hover:border-orange-400 transition-colors disabled:opacity-50"
                >
                  <img src={url} alt="アイコン" className="w-full h-full object-cover" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 広い画面ではプロフィールと欲しいものを横に並べる */}
        <div className="mb-8 grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6 items-start">
        <section className="bg-white rounded-2xl border border-stone-200 shadow-sm p-5">
          <h3 className="font-bold mb-3">プロフィール</h3>
          {!profileAvailable && (
            <p className="text-xs text-stone-400 mb-3">この機能は現在準備中です。保存できない場合があります。</p>
          )}
          <div className="flex flex-col gap-3">
            <div>
              <label className="block text-xs font-bold text-stone-500 mb-1">ニックネーム</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={30}
                  value={nicknameInput}
                  onChange={(e) => setNicknameDraft(e.target.value)}
                  placeholder="ニックネーム"
                  className="flex-1 min-w-0 border border-stone-200 rounded-xl px-4 py-2 text-sm outline-none focus:border-orange-600 transition-colors"
                />
                <button
                  onClick={handleSaveNickname}
                  disabled={savingNickname || !nicknameInput.trim() || nicknameInput.trim() === currentNickname}
                  className="shrink-0 bg-orange-700 text-white px-4 py-2 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-orange-800 transition-colors"
                >
                  {savingNickname ? "変更中..." : "変更"}
                </button>
              </div>
              <p className="text-[11px] text-stone-400 mt-1">
                ニックネームの変更は1週間に1回までです。変更すると、これまでの出品・メッセージ・評価の表示名も新しい名前になります。
              </p>
            </div>
            <div>
              <label className="block text-xs font-bold text-stone-500 mb-1">一言メッセージ</label>
              <textarea
                maxLength={300}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="よろしくお願いします！など"
                className="w-full border border-stone-200 rounded-xl px-4 py-2 text-sm outline-none h-20 resize-none focus:border-orange-600 transition-colors"
              />
            </div>
            <div className="flex gap-3">
              <div className="flex-1">
                <label className="block text-xs font-bold text-stone-500 mb-1">性別（任意）</label>
                <select value={gender} onChange={(e) => setGender(e.target.value)} className="w-full border border-stone-200 rounded-xl px-3 py-2 text-sm outline-none bg-white focus:border-orange-600 transition-colors">
                  <option value="">未設定</option>
                  <option value="男性">男性</option>
                  <option value="女性">女性</option>
                  <option value="その他">その他</option>
                </select>
              </div>
              <div className="flex-1">
                <label className="block text-xs font-bold text-stone-500 mb-1">年齢（任意）</label>
                <input
                  type="number" inputMode="numeric"
                  min="0"
                  max="120"
                  value={age}
                  onChange={(e) => setAge(e.target.value.replace("-", ""))}
                  placeholder="未設定"
                  className="w-full border border-stone-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-orange-600 transition-colors"
                />
              </div>
            </div>
            <button
              onClick={handleSaveProfile}
              disabled={savingProfile}
              className="self-start bg-orange-700 text-white px-5 py-2 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-orange-800 transition-colors"
            >
              {savingProfile ? "保存中..." : "プロフィールを保存"}
            </button>
          </div>
        </section>

        <MyDemandsCard />
        </div>

        {blockedUsers.length > 0 && (
          <section className="mb-8 bg-white rounded-2xl border border-stone-200 shadow-sm p-5">
            <h3 className="font-bold mb-3">ブロック中のユーザー（{blockedUsers.length}人）</h3>
            <div className="flex flex-col gap-2">
              {blockedUsers.map((b) => (
                <div key={b.blocked_id} className="flex items-center justify-between">
                  <Link href={`/users/${b.blocked_id}`} className="text-sm text-orange-700 hover:underline">
                    {b.nickname || "ユーザー"}
                  </Link>
                  <button
                    onClick={() => handleUnblock(b.blocked_id)}
                    disabled={unblockingId === b.blocked_id}
                    className="text-xs font-bold border border-stone-300 text-stone-500 px-3 py-1 rounded-full hover:bg-stone-100 transition-colors disabled:opacity-50"
                  >
                    {unblockingId === b.blocked_id ? "処理中..." : "解除する"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="mb-8 bg-white rounded-2xl border border-stone-200 shadow-sm p-5">
          <h3 className="font-bold mb-2 text-red-600">退会</h3>
          <p className="text-xs text-stone-500 mb-3">
            退会すると、あなたの個人ページ・出品中の商品・購入した商品は他のユーザーから見られなくなり、ログインもできなくなります。この操作は元に戻せません。
          </p>
          <button
            onClick={() => setShowDeleteAccount(true)}
            className="text-xs font-bold border border-red-300 text-red-500 px-4 py-1.5 rounded-full hover:bg-red-50 transition-colors"
          >
            アカウントを削除する
          </button>
        </section>

        </>
        )}

        {view === "all" && nothingYet ? (
          <div className="text-center py-20 bg-white rounded-2xl border border-stone-200 shadow-sm">
            <HokkumaMascot size={88} className="mx-auto mb-3 opacity-90" />
            <p className="text-stone-400 mb-4">評価がありません。出品してみましょう！</p>
            <button onClick={() => router.push("/sell")} className="bg-orange-700 text-white px-6 py-3 rounded-full font-bold hover:bg-orange-800 transition-colors shadow-sm">
              ＋ 出品する
            </button>
          </div>
        ) : (
          <>
            {showTrading && (() => {
              // 取引中: 買ったもの・売れたもののうち、まだ受け渡しが終わっていないもの
              const trading = [
                ...purchases.filter((i) => !i.received).map((i) => ({ item: i, role: "購入" as const })),
                ...items.filter((i) => i.sold && !i.received).map((i) => ({ item: i, role: "出品" as const })),
              ].sort((a, b) => Number(unreadChatItems.has(b.item.id)) - Number(unreadChatItems.has(a.item.id))); // 新着メッセージのある取引を先に
              return (
                <section id="trading" className="mb-10 scroll-mt-24">
                  <h3 className="font-bold mb-4">取引中の商品（{trading.length}件）</h3>
                  {trading.length === 0 ? (
                    <p className="text-center text-stone-400 bg-white rounded-2xl border border-stone-200 shadow-sm py-10">
                      いま取引中の商品はありません
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                      {trading.map(({ item, role }) => (
                        <div key={`${role}-${item.id}`} className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm">
                          <Link href={`/items/${item.id}`} className="relative block">
                            {(item.image_urls?.[0] ?? item.image_url) ? (
                              <ItemThumb src={(item.image_urls?.[0] ?? item.image_url)!} alt={item.title} loading="lazy" decoding="async" className="w-full h-32 object-cover" />
                            ) : (
                              <div className="bg-orange-50 h-32 flex items-center justify-center text-orange-200"><IconPackage size={32} /></div>
                            )}
                            <span className="absolute left-2 top-2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-bold text-orange-700">{role}</span>
                          </Link>
                          <div className="p-3">
                            <p className="font-bold mb-1 text-sm truncate text-stone-900">{item.title}</p>
                            <p className="text-orange-700 font-bold text-sm mb-2">{item.price === 0 ? "無料" : `¥${item.price.toLocaleString()}`}</p>
                            <button
                              onClick={() => router.push(`/items/${item.id}/chat`)}
                              className="relative w-full bg-orange-700 text-white py-1.5 rounded-full text-xs font-bold hover:bg-orange-800 transition-colors"
                            >
                              {unreadChatItems.has(item.id) ? "新着メッセージあり" : "チャットを見る"}
                              {unreadChatItems.has(item.id) && (
                                <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500 ring-2 ring-white" aria-hidden />
                              )}
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })()}

            {showPurchased && (
<section id="purchased" className="mb-10 scroll-mt-24">
              <h3 className="font-bold mb-4">購入した商品（{purchases.length}件）</h3>
              {purchases.length === 0 ? (
                <p className="text-center text-stone-400 bg-white rounded-2xl border border-stone-200 shadow-sm py-16">
                  まだ購入した商品がありません
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {purchases.map((item) => (
                    <div key={item.id} className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm">
                      <Link href={`/items/${item.id}`}>
                        {(item.image_urls?.[0] ?? item.image_url) ? (
                          <ItemThumb src={(item.image_urls?.[0] ?? item.image_url)!} alt={item.title} loading="lazy" decoding="async" className="w-full h-32 object-cover" />
                        ) : (
                          <div className="bg-orange-50 h-32 flex items-center justify-center text-orange-200"><IconPackage size={32} /></div>
                        )}
                      </Link>
                      <div className="p-3">
                        <p className="text-xs text-orange-700 font-bold mb-1">{item.category}</p>
                        <p className="font-bold mb-1 text-sm truncate text-stone-900">{item.title}</p>
                        <p className="text-orange-700 font-bold text-sm mb-2">{item.price === 0 ? "無料" : `¥${item.price.toLocaleString()}`}</p>
                        <p className="text-xs text-stone-400 truncate mb-2">出品者：{item.nickname}</p>
                        <button
                          onClick={() => router.push(`/items/${item.id}/chat`)}
                          className="relative w-full bg-orange-700 text-white py-1.5 rounded-full text-xs font-bold hover:bg-orange-800 transition-colors"
                        >
                          {unreadChatItems.has(item.id) ? "新着メッセージあり" : "個別チャットを見る"}
                          {unreadChatItems.has(item.id) && (
                            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500 ring-2 ring-white" aria-hidden />
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}

            {view === "all" && (
<section className="mb-10">
              <h3 className="font-bold mb-3">評価（{reviews.length}件）</h3>
              {reviews.length === 0 ? (
                <p className="text-stone-400 bg-white rounded-2xl border border-stone-200 shadow-sm px-4 py-6 text-center text-sm">
                  まだ評価がありません
                </p>
              ) : (
                <div>
                  <div className="flex items-center gap-2 mb-4">
                    <StarRating value={Math.round(avgRating)} size={18} />
                    <p className="text-sm text-stone-600">
                      {avgRating.toFixed(1)}（{reviews.length}件）
                    </p>
                  </div>
                  <div className="flex flex-col gap-3">
                    {reviews.map((review) => (
                      <div key={review.id} className="bg-white border border-stone-200 rounded-2xl p-4 shadow-sm">
                        <div className="flex justify-between items-center mb-1.5">
                          <StarRating value={review.rating} size={14} />
                          <span className="text-xs text-stone-400">{new Date(review.created_at).toLocaleDateString()}</span>
                        </div>
                        <p className="text-xs text-stone-500 mb-1">{review.reviewer_nickname}</p>
                        {review.comment && <p className="text-sm text-stone-700">{review.comment}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
            )}

            {showSelling && (
<section id="selling" className="scroll-mt-24">
              <h3 className="font-bold mb-4">出品中の商品（{items.filter((item) => !item.sold).length}件）</h3>
              {items.filter((item) => !item.sold).length === 0 ? (
                <p className="text-center text-stone-400 bg-white rounded-2xl border border-stone-200 shadow-sm py-16">
                  現在出品中の商品はありません
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {items.filter((item) => !item.sold).map((item) => (
                    <div key={item.id} className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm">
                      <Link href={`/items/${item.id}`} className="relative block">
                        {(item.image_urls?.[0] ?? item.image_url) ? (
                          <ItemThumb src={(item.image_urls?.[0] ?? item.image_url)!} alt={item.title} loading="lazy" decoding="async" className="w-full h-32 object-cover" />
                        ) : (
                          <div className="bg-orange-50 h-32 flex items-center justify-center text-orange-200"><IconPackage size={32} /></div>
                        )}
                      </Link>
                      <div className="p-3">
                        <p className="text-xs text-orange-700 font-bold mb-1">{item.category}</p>
                        <p className="font-bold mb-1 text-sm truncate text-stone-900">{item.title}</p>
                        <p className="text-orange-700 font-bold text-sm mb-2">{item.price === 0 ? "無料" : `¥${item.price.toLocaleString()}`}</p>
                        <div className="flex flex-col gap-1.5">
                          <button
                            onClick={() => router.push(`/items/${item.id}/edit`)}
                            className="w-full border border-orange-300 text-orange-700 py-1.5 rounded-full text-xs font-bold hover:bg-orange-100 transition-colors"
                          >
                            編集する
                          </button>
                          <button
                            onClick={() => setDeleteTarget(item)}
                            className="w-full border border-red-300 text-red-500 py-1.5 rounded-full text-xs font-bold hover:bg-red-100 transition-colors"
                          >
                            削除する
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}

            {showSold && (
<section id="sold" className="mt-10 scroll-mt-24">
              <h3 className="font-bold mb-4">売れた商品（{items.filter((item) => item.sold).length}件）</h3>
              {items.filter((item) => item.sold).length === 0 ? (
                <p className="text-center text-stone-400 bg-white rounded-2xl border border-stone-200 shadow-sm py-16">
                  まだ売れた商品がありません
                </p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {items.filter((item) => item.sold).map((item) => (
                    <div key={item.id} className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm">
                      <Link href={`/items/${item.id}`} className="relative block">
                        {(item.image_urls?.[0] ?? item.image_url) ? (
                          <ItemThumb src={(item.image_urls?.[0] ?? item.image_url)!} alt={item.title} loading="lazy" decoding="async" className="w-full h-32 object-cover opacity-50" />
                        ) : (
                          <div className="bg-orange-50 h-32 flex items-center justify-center text-orange-200 opacity-50"><IconPackage size={32} /></div>
                        )}
                        <div className="absolute top-2 right-2 bg-red-600 text-white text-xs font-extrabold text-center px-2.5 py-1 rounded-full shadow-md tracking-wider">
                          SOLD OUT
                        </div>
                      </Link>
                      <div className="p-3">
                        <p className="text-xs text-orange-700 font-bold mb-1">{item.category}</p>
                        <p className="font-bold mb-1 text-sm truncate text-stone-900">{item.title}</p>
                        <p className="text-orange-700 font-bold text-sm mb-2">{item.price === 0 ? "無料" : `¥${item.price.toLocaleString()}`}</p>
                        <button
                          onClick={() => router.push(`/items/${item.id}/chat`)}
                          className="relative w-full bg-orange-700 text-white py-1.5 rounded-full text-xs font-bold hover:bg-orange-800 transition-colors"
                        >
                          {unreadChatItems.has(item.id) ? "新着メッセージあり" : "個別チャットを見る"}
                          {unreadChatItems.has(item.id) && (
                            <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500 ring-2 ring-white" aria-hidden />
                          )}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            )}
          </>
        )}
      </main>

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="bg-white rounded-2xl shadow-lg max-w-sm w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="font-bold text-sm mb-1 text-center">この商品を削除しますか？</p>
            <p className="text-center text-stone-900 font-bold text-sm mb-4 truncate">{deleteTarget.title}</p>
            <p className="text-xs text-stone-400 text-center mb-4">削除すると元に戻せません。</p>
            <div className="flex gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="flex-1 border border-gray-300 text-gray-600 py-2.5 rounded-full text-sm font-bold bg-white hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="flex-1 bg-red-500 text-white py-2.5 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-red-600 transition-colors"
              >
                {deleting ? "削除中..." : "削除する"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showDeleteAccount && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onClick={() => !deletingAccount && setShowDeleteAccount(false)}
        >
          <div
            className="bg-white rounded-2xl shadow-lg max-w-sm w-full p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="font-bold text-sm mb-1 text-center">本当に退会しますか？</p>
            <p className="text-xs text-stone-400 text-center mb-4">
              個人ページ・出品商品・購入履歴が他のユーザーから見られなくなります。元に戻せません。
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setShowDeleteAccount(false)}
                disabled={deletingAccount}
                className="flex-1 border border-gray-300 text-gray-600 py-2.5 rounded-full text-sm font-bold bg-white hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                キャンセル
              </button>
              <button
                onClick={handleDeleteAccount}
                disabled={deletingAccount}
                className="flex-1 bg-red-500 text-white py-2.5 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-red-600 transition-colors"
              >
                {deletingAccount ? "処理中..." : "退会する"}
              </button>
            </div>
          </div>
        </div>
      )}

      {avatarCropFile && (
        <ImageCropper
          file={avatarCropFile}
          title="アイコン画像を調整"
          round
          onConfirm={handleAvatarCropConfirm}
          onCancel={() => setAvatarCropFile(null)}
        />
      )}
    </div>
  );
}
