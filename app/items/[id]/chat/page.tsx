"use client";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthProvider";
import Header from "@/components/Header";
import Skeleton, { LoadingLabel, PageSkeleton } from "@/components/Skeleton";
import StarRating from "@/components/StarRating";
import { TELECOM_SAFE_MODE } from "@/lib/featureFlags";
import { IconCheck, IconWarning, IconStar } from "@/components/icons";
import { loginPath } from "@/lib/nav";
import ItemThumb from "@/components/ItemThumb";
import { toast } from "@/lib/toast";
import { formatChatTime } from "@/lib/chatTime";

type Item = {
  id: number;
  title: string;
  price: number;
  condition: string | null;
  image_url: string | null;
  image_urls: string[] | null;
  nickname: string;
  user_id: string;
  sold: boolean;
  buyer_id: string | null;
  received: boolean;
};

type Message = {
  id: number;
  item_id: number;
  buyer_id: string;
  seller_id: string;
  user_id: string;
  nickname: string;
  content: string;
  created_at: string;
};

type Conversation = {
  buyer_id: string;
  buyer_nickname: string;
  last_message: string;
  last_created_at: string;
};

export default function ItemChat() {
  const params = useParams();
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [item, setItem] = useState<Item | null>(null);
  // undefined = 読み込み中、"" = ニックネームが取れなかった
  const [buyerNickname, setBuyerNickname] = useState<string | undefined>(undefined);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [selectedBuyerId, setSelectedBuyerId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [avatarMap, setAvatarMap] = useState<Record<string, string | null>>({});
  const [input, setInput] = useState("");
  const [receiving, setReceiving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [checkedItems, setCheckedItems] = useState({ received: false, paid: false, condition: false });
  const [alreadyReviewed, setAlreadyReviewed] = useState(false);
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState("");
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reportingMessage, setReportingMessage] = useState<Message | null>(null);
  const [messageReportReason, setMessageReportReason] = useState("");
  const [reportingMessageBusy, setReportingMessageBusy] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  useEffect(() => {
    const ids = Array.from(new Set(messages.map((m) => m.user_id))).filter((id) => !(id in avatarMap));
    if (ids.length === 0) return;
    const fetchAvatars = async () => {
      const { data } = await supabase.from("profile").select("user_id,avatar_url").in("user_id", ids);
      setAvatarMap((prev) => {
        const next = { ...prev };
        for (const id of ids) next[id] = null;
        for (const row of data || []) next[row.user_id] = row.avatar_url;
        return next;
      });
    };
    fetchAvatars();
  }, [messages, avatarMap]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) { router.push(loginPath()); return; }

    const fetchItem = async () => {
      const { data } = await supabase.from("item").select("id,title,price,condition,image_url,image_urls,nickname,user_id,sold,received").eq("id", params.id).single();
      if (!data) return;
      // 購入者は本人・出品者にだけ返る(それ以外は null)
      const { data: buyerId } = await supabase.rpc("get_item_buyer", { p_item_id: data.id });
      setItem({ ...data, buyer_id: buyerId ?? null });
      // 出品者には、誰が買ったかをニックネームで見せる
      if (buyerId && data.user_id === user.id) {
        const { data: nickname } = await supabase.rpc("get_nickname", { p_user_id: buyerId });
        setBuyerNickname(nickname ?? "");
      }
    };
    fetchItem();
  }, [authLoading, user, params.id, router]);

  useEffect(() => {
    if (!item || !user || item.buyer_id !== user.id) return;
    const checkReview = async () => {
      const { data } = await supabase
        .from("review")
        .select("id")
        .eq("item_id", item.id)
        .eq("reviewer_id", user.id)
        .maybeSingle();
      setAlreadyReviewed(!!data);
    };
    checkReview();
  }, [item, user]);

  const handleSubmitReview = async () => {
    if (!user || !item) return;
    setSubmittingReview(true);
    const { error } = await supabase.from("review").insert({
      item_id: item.id,
      seller_id: item.user_id,
      reviewer_id: user.id,
      reviewer_nickname: user.user_metadata?.nickname || "匿名ユーザー",
      rating: reviewRating,
      comment: reviewComment.trim() || null,
    });
    setSubmittingReview(false);
    if (error) {
      console.error("review insert failed:", error);
      toast(`評価の投稿に失敗しました: ${error.message}`);
      return;
    }
    toast("評価を投稿しました！");
    setShowReviewForm(false);
    setAlreadyReviewed(true);
  };

  const allChecked = checkedItems.received && checkedItems.paid && checkedItems.condition;

  const handleReceived = async () => {
    if (!item || !user || !allChecked) return;
    setReceiving(true);
    const { error } = await supabase.rpc("mark_item_received", { p_item_id: item.id });
    setReceiving(false);
    if (error) { toast("受け取り確認に失敗しました"); return; }
    setItem({ ...item, received: true });
    await supabase.from("notification").insert({
      user_id: user.id,
      message: `「${item.title}」の取引が完了しました。出品者を評価しましょう。`,
      item_id: item.id,
    });
    toast("取引完了を記録しました！");
  };

  const handleCancel = async () => {
    if (!item) return;
    if (!confirm("この取引をキャンセルしますか？\n相手にはチャットで一言伝えましょう。キャンセルすると、出品は「販売中」に戻ります。")) return;
    setCancelling(true);
    const { error } = await supabase.rpc("cancel_purchase", { p_item_id: item.id });
    setCancelling(false);
    if (error) { toast(`キャンセルに失敗しました: ${error.message}`); return; }
    toast("取引をキャンセルしました");
    router.push(`/items/${item.id}`);
  };

  const handleReportMessage = async () => {
    if (!user || !item || !reportingMessage) return;
    if (!messageReportReason.trim()) { toast("通報理由を入力してください"); return; }
    setReportingMessageBusy(true);
    const { error } = await supabase.from("report").insert({
      item_id: item.id,
      message_id: reportingMessage.id,
      reporter_id: user.id,
      reason: messageReportReason.trim(),
    });
    setReportingMessageBusy(false);
    if (error) {
      if (error.code === "42501" || error.message?.includes("row-level security")) {
        toast("通報は1分に1回までです。しばらく待ってから再度お試しください。");
      } else {
        toast("通報に失敗しました");
      }
      return;
    }
    toast("通報しました。ご協力ありがとうございます。");
    setReportingMessage(null);
    setMessageReportReason("");
  };

  const isSeller = !!item && !!user && item.user_id === user.id;
  const buyerId = isSeller ? selectedBuyerId : user?.id ?? null;

  // このチャットを見ている間は、30秒ごとに「見ている」ことを記録する。
  // 見たあとのメッセージは、1時間おきのまとめメールに載せない(migration PART AO)
  const itemId = item?.id;
  useEffect(() => {
    if (!itemId || !buyerId || !user) return;
    const touch = () => {
      if (document.visibilityState !== "visible") return;
      supabase.rpc("touch_chat_presence", { p_item_id: itemId, p_buyer_id: buyerId }).then(() => {});
    };
    touch();
    const timer = setInterval(touch, 30000);
    document.addEventListener("visibilitychange", touch);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", touch);
    };
  }, [itemId, buyerId, user]);

  useEffect(() => {
    if (isSeller && item?.sold && item.buyer_id && !selectedBuyerId) {
      setSelectedBuyerId(item.buyer_id);
    }
  }, [isSeller, item, selectedBuyerId]);

  useEffect(() => {
    if (!item || !isSeller) return;

    const loadConversations = async () => {
      setConversationsLoading(true);
      const { data } = await supabase
        .from("message")
        .select("buyer_id, user_id, nickname, content, created_at")
        .eq("item_id", item.id)
        .order("created_at", { ascending: false });

      if (data) {
        const lastByBuyer = new Map<string, (typeof data)[number]>();
        const nicknameByBuyer = new Map<string, string>();
        for (const m of data) {
          if (!m.buyer_id) continue;
          if (!lastByBuyer.has(m.buyer_id)) lastByBuyer.set(m.buyer_id, m);
          if (m.user_id === m.buyer_id && !nicknameByBuyer.has(m.buyer_id)) {
            nicknameByBuyer.set(m.buyer_id, m.nickname);
          }
        }
        setConversations(
          Array.from(lastByBuyer.entries()).map(([id, m]) => ({
            buyer_id: id,
            buyer_nickname: nicknameByBuyer.get(id) || "取引相手",
            last_message: m.content,
            last_created_at: m.created_at,
          }))
        );
      }
      setConversationsLoading(false);
    };
    loadConversations();
  }, [item, isSeller]);

  // このチャットを開いている間は、この商品の「取引相手からメッセージが届きました」の通知を既読にする
  // (マイページの「新着メッセージあり」とヘッダーの通知の数を消すため。新しいメッセージが届いたときもやり直す)
  useEffect(() => {
    if (!item || !user) return;
    const markRead = async () => {
      await supabase
        .from("notification")
        .update({ read: true })
        .eq("user_id", user.id)
        .eq("item_id", item.id)
        .eq("read", false)
        .like("message", "%取引相手からメッセージが届きました%");
    };
    markRead();
  }, [item, user, messages.length]);

  useEffect(() => {
    if (!item || !buyerId) { setMessages([]); return; }

    const fetchMessages = async () => {
      const { data } = await supabase
        .from("message")
        .select("*")
        .eq("item_id", item.id)
        .eq("buyer_id", buyerId)
        .order("created_at");
      if (data) setMessages(data);
    };
    fetchMessages();

    const channel = supabase
      .channel(`item-chat-${item.id}-${buyerId}`)
      .on("postgres_changes", {
        event: "INSERT",
        schema: "public",
        table: "message",
        filter: `item_id=eq.${item.id}`,
      }, (payload) => {
        const incoming = payload.new as Message;
        if (incoming.buyer_id !== buyerId) return;
        setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [item, buyerId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);


  const sendMessage = async () => {
    if (!input.trim() || !user || !item || !buyerId) return;

    const content = input;
    setInput("");

    const { data, error } = await supabase
      .from("message")
      .insert({
        item_id: item.id,
        buyer_id: buyerId,
        seller_id: item.user_id,
        user_id: user.id,
        nickname: user.user_metadata?.nickname || "匿名ユーザー",
        content,
      })
      .select()
      .single();

    if (error) {
      toast(error.message?.includes("多すぎます") ? error.message : "メッセージの送信に失敗しました");
      setInput(content);
      return;
    }
    if (data) {
      setMessages((prev) => (prev.some((m) => m.id === data.id) ? prev : [...prev, data as Message]));
      if (isSeller) {
        setConversations((prev) => {
          const others = prev.filter((c) => c.buyer_id !== buyerId);
          const current = prev.find((c) => c.buyer_id === buyerId);
          return [
            { buyer_id: buyerId, buyer_nickname: current?.buyer_nickname || "取引相手", last_message: content, last_created_at: data.created_at },
            ...others,
          ];
        });
      }
    }
  };

  if (authLoading || !item) {
    return (
      <div className="min-h-screen bg-stone-50">
        <Header />
        <PageSkeleton />
      </div>
    );
  }


  const chatPanel = TELECOM_SAFE_MODE ? (
    <div className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm p-4 text-center text-sm text-stone-500">
      現在、個別の自由記述チャットは停止しています。
    </div>
  ) : (
    <div className="border border-stone-200 rounded-2xl overflow-hidden bg-white shadow-sm flex flex-col h-[28rem]">
      <div className="p-4 flex-1 overflow-y-auto flex flex-col gap-3 bg-stone-50">
        {!buyerId ? (
          <p className="text-center text-stone-400 text-sm m-auto">左の一覧から会話を選んでください</p>
        ) : messages.length === 0 ? (
          <p className="text-center text-stone-400 text-sm m-auto leading-relaxed">
            まだメッセージがありません。<br />
            最初は、取引できる日時の候補を3つほど送るのがおすすめです。
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className={`flex gap-2 ${msg.user_id === user?.id ? "flex-row-reverse" : "flex-row"}`}>
              <Link href={`/users/${msg.user_id}`} className="w-8 h-8 rounded-full flex-shrink-0 overflow-hidden block">
                {avatarMap[msg.user_id] ? (
                  <img src={avatarMap[msg.user_id]!} alt={msg.nickname} className="w-8 h-8 rounded-full object-cover" />
                ) : (
                  <div className="w-8 h-8 bg-orange-700 rounded-full flex items-center justify-center text-white text-xs font-bold">
                    {msg.nickname?.[0] || "?"}
                  </div>
                )}
              </Link>
              <div className={`max-w-xs ${msg.user_id === user?.id ? "items-end" : "items-start"} flex flex-col`}>
                <p className="text-xs text-stone-500 mb-1 flex items-center gap-1">
                  <Link href={`/users/${msg.user_id}`} className="hover:underline">{msg.nickname}</Link>
                  {msg.user_id === item.user_id && (
                    <span className="bg-orange-100 text-orange-700 text-[10px] font-bold px-1.5 py-0.5 rounded-full">出品者</span>
                  )}
                </p>
                <div className={`px-4 py-2 rounded-2xl text-sm whitespace-pre-wrap ${msg.user_id === user?.id ? "bg-orange-700 text-white" : "bg-white border border-stone-200 text-stone-700"}`}>
                  {msg.content}
                </div>
                <div className={`flex items-center gap-2 mt-0.5 ${msg.user_id === user?.id ? "flex-row-reverse" : "flex-row"}`}>
                  {/* 送った時刻（例：14:05、昨日 14:05、11/5 14:05） */}
                  <time dateTime={msg.created_at} className="text-[11px] text-stone-400">
                    {formatChatTime(msg.created_at)}
                  </time>
                  {user && msg.user_id !== user.id && (
                    <button
                      onClick={() => { setReportingMessage(msg); setMessageReportReason(""); }}
                      className="text-[11px] text-stone-400 hover:text-red-500 transition-colors"
                    >
                      通報
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        <div ref={bottomRef} />
      </div>
      <div className="flex border-t border-stone-200">
        <textarea
          ref={inputRef}
          rows={1}
          maxLength={500}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              sendMessage();
            }
          }}
          placeholder={
            !buyerId
              ? "会話を選んでください"
              : messages.length === 0
                ? "例：明日12時、明後日16時、金曜15時はどうですか？"
                : "メッセージを入力...(Shift+Enterで改行)"
          }
          className="flex-1 px-4 py-3 outline-none text-sm resize-none overflow-hidden"
          disabled={!buyerId}
        />
        <button onClick={sendMessage} disabled={!buyerId} className="bg-orange-700 text-white px-6 font-bold text-sm disabled:opacity-50 hover:bg-orange-800 transition-colors">
          送信
        </button>
      </div>
      <p className="px-4 py-2 text-[11px] text-stone-400 border-t border-stone-100 leading-relaxed">
        見ていない間にメッセージが届くと、登録したメールアドレスにお知らせが届きます（1時間ごとにまとめて送ります）。
      </p>
    </div>
  );

  return (
    <div className="min-h-screen bg-stone-50">
      <Header />
      <main className="max-w-3xl mx-auto px-4 py-8">
        <button onClick={() => router.replace(`/items/${item.id}`)} className="text-orange-700 font-bold mb-3 flex items-center gap-1 hover:text-orange-800 transition-colors">
          <span aria-hidden>←</span> 商品ページへ戻る
        </button>

        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 mb-3 text-[11px] text-amber-900 leading-snug flex items-start gap-1.5">
          <IconWarning size={13} className="shrink-0 mt-px" />
          <div>
            <p className="font-bold">取引のときの注意</p>
            <ul className="list-disc pl-4">
              <li>受け渡しは人目のある場所で。当日は確認の連絡を入れ、「30分待って来なければキャンセル」などを決めておくと安心です</li>
              <li>連絡なしで来なかった場合は運営に報告してください。困ったときは公式Instagram（@hokuma.official）のDMかメール（hokuma.official639@gmail.com）へ</li>
            </ul>
          </div>
        </div>

        {/* 商品の写真・名前・値段・状態。商品ページに戻らなくても確認できるように */}
        <Link href={`/items/${item.id}`} className="flex items-center gap-3 mb-1 group">
          {(item.image_urls?.[0] ?? item.image_url) && (
            <ItemThumb
              src={(item.image_urls?.[0] ?? item.image_url)!}
              alt={item.title}
              className="w-14 h-14 rounded-lg object-cover bg-stone-100 shrink-0"
            />
          )}
          <div className="min-w-0">
            <h2 className="text-xl font-bold text-stone-900 leading-tight group-hover:underline">{item.title}</h2>
            <p className="text-sm text-stone-600 mt-0.5">
              <span className="font-bold text-orange-700">{item.price === 0 ? "無料" : `¥${item.price.toLocaleString()}`}</span>
              {item.condition && <span className="ml-2 text-stone-500">{item.condition}</span>}
            </p>
          </div>
        </Link>
        <p className="text-sm text-stone-500 mb-6">
          {isSeller ? (
            item.sold && item.buyer_id ? (
              <>
                <Link href={`/users/${item.buyer_id}`} className="text-orange-700 font-bold hover:underline transition-colors">
                  {buyerNickname === undefined ? <Skeleton className="inline-block h-3.5 w-16 align-middle" /> : buyerNickname || "購入者"}
                </Link>
                さんとのチャット
              </>
            ) : "問い合わせ一覧"
          ) : (
            <>
              <Link href={`/users/${item.user_id}`} className="text-orange-700 font-bold hover:underline transition-colors">
                {item.nickname}
              </Link>
              さんとのチャット
            </>
          )}
        </p>

        {isSeller ? (
          item.sold && item.buyer_id ? (
            <>
              {chatPanel}
              {!item.received && (
                <button
                  onClick={handleCancel}
                  disabled={cancelling}
                  className="w-full mt-4 border border-red-300 text-red-500 py-2.5 rounded-full text-sm font-bold hover:bg-red-100 transition-colors disabled:opacity-50"
                >
                  {cancelling ? "処理中..." : "この取引をキャンセルする"}
                </button>
              )}
            </>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-1 border border-stone-200 rounded-2xl bg-white shadow-sm overflow-hidden h-fit">
                {conversationsLoading ? (
                  <div className="p-4 space-y-2"><LoadingLabel /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /></div>
                ) : conversations.length === 0 ? (
                  <p className="p-4 text-sm text-stone-400 text-center">まだ問い合わせがありません</p>
                ) : (
                  conversations.map((c) => (
                    <button
                      key={c.buyer_id}
                      onClick={() => setSelectedBuyerId(c.buyer_id)}
                      className={`w-full text-left px-4 py-3 border-b border-stone-100 last:border-b-0 hover:bg-stone-100 transition-colors ${selectedBuyerId === c.buyer_id ? "bg-orange-50" : ""}`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <p className="font-bold text-sm truncate">{c.buyer_nickname}</p>
                        {c.last_created_at && (
                          <time dateTime={c.last_created_at} className="text-[11px] text-stone-400 flex-shrink-0">
                            {formatChatTime(c.last_created_at)}
                          </time>
                        )}
                      </div>
                      <p className="text-xs text-stone-400 truncate">{c.last_message}</p>
                    </button>
                  ))
                )}
              </div>
              <div className="sm:col-span-2">
                {chatPanel}
              </div>
            </div>
          )
        ) : (
          <>
            {chatPanel}
            {item.sold && item.buyer_id === user?.id && (
              <div className="mt-4 flex flex-col gap-3">
                {!item.received ? (
                  <div className="border border-orange-200 rounded-2xl p-4 bg-orange-50">
                    <p className="font-bold text-sm mb-3">取引完了の確認</p>
                    <div className="flex flex-col gap-2 mb-4">
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={checkedItems.received}
                          onChange={(e) => setCheckedItems((prev) => ({ ...prev, received: e.target.checked }))}
                          className="accent-orange-700 w-4 h-4"
                        />
                        商品を受け取った
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={checkedItems.paid}
                          onChange={(e) => setCheckedItems((prev) => ({ ...prev, paid: e.target.checked }))}
                          className="accent-orange-700 w-4 h-4"
                        />
                        代金を支払った
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={checkedItems.condition}
                          onChange={(e) => setCheckedItems((prev) => ({ ...prev, condition: e.target.checked }))}
                          className="accent-orange-700 w-4 h-4"
                        />
                        商品の状態に問題がなかった
                      </label>
                    </div>
                    <p className="text-xs text-stone-500 mb-3">取引を完了すると、返品・返金は原則できなくなります。</p>
                    <button
                      onClick={handleReceived}
                      disabled={receiving || !allChecked}
                      className="w-full bg-orange-700 text-white py-3 rounded-full font-bold hover:bg-orange-800 transition-colors shadow-sm disabled:opacity-50"
                    >
                      {receiving ? "処理中..." : "取引を完了する"}
                    </button>
                    <button
                      onClick={handleCancel}
                      disabled={cancelling}
                      className="w-full mt-2 border border-red-300 text-red-500 py-2.5 rounded-full text-sm font-bold hover:bg-red-100 transition-colors disabled:opacity-50"
                    >
                      {cancelling ? "処理中..." : "この取引をキャンセルする"}
                    </button>
                  </div>
                ) : (
                  <>
                    <p className="text-center text-sm font-bold text-orange-700 py-2 flex items-center justify-center gap-1"><IconCheck size={15} /> 取引完了しました</p>

                    {alreadyReviewed ? (
                      <p className="text-center text-xs text-stone-400">この出品者への評価は投稿済みです</p>
                    ) : !showReviewForm ? (
                      <button
                        onClick={() => setShowReviewForm(true)}
                        className="w-full border border-orange-300 text-orange-700 py-2.5 rounded-full font-bold text-sm hover:bg-orange-100 transition-colors flex items-center justify-center gap-1"
                      >
                        <IconStar size={14} /> 出品者を評価する
                      </button>
                    ) : (
                      <div className="border border-orange-200 rounded-2xl p-4 bg-orange-50">
                        <p className="font-bold text-sm mb-2">出品者の評価</p>
                        <div className="mb-3">
                          <StarRating value={reviewRating} onChange={setReviewRating} size={28} />
                        </div>
                        <textarea
                          maxLength={500}
                          value={reviewComment}
                          onChange={(e) => setReviewComment(e.target.value)}
                          placeholder="コメント（任意）"
                          className="w-full border border-stone-200 rounded-xl px-4 py-2 text-sm mb-3 outline-none h-20 resize-none bg-white focus:border-orange-600 transition-colors"
                        />
                        <div className="flex gap-2">
                          <button onClick={() => setShowReviewForm(false)} className="flex-1 border border-stone-300 text-stone-600 py-2 rounded-full text-sm font-bold bg-white hover:bg-stone-100 transition-colors">
                            キャンセル
                          </button>
                          <button onClick={handleSubmitReview} disabled={submittingReview} className="flex-1 bg-orange-700 text-white py-2 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-orange-800 transition-colors">
                            {submittingReview ? "送信中..." : "評価を送信"}
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}

        {reportingMessage && (
          <div
            className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
            onClick={() => !reportingMessageBusy && setReportingMessage(null)}
          >
            <div className="bg-white rounded-2xl shadow-lg max-w-sm w-full p-5" onClick={(e) => e.stopPropagation()}>
              <p className="font-bold text-sm mb-1 text-center">このメッセージを通報しますか？</p>
              <p className="text-center text-stone-500 text-sm mb-4 truncate">「{reportingMessage.content}」</p>
              <textarea
                value={messageReportReason}
                onChange={(e) => setMessageReportReason(e.target.value)}
                maxLength={500}
                placeholder="通報理由を入力してください"
                className="w-full border border-stone-200 rounded-xl px-4 py-2 text-sm mb-4 outline-none h-20 resize-none"
              />
              <div className="flex gap-2">
                <button
                  onClick={() => setReportingMessage(null)}
                  disabled={reportingMessageBusy}
                  className="flex-1 border border-stone-300 text-stone-600 py-2 rounded-full text-sm font-bold bg-white hover:bg-stone-100 transition-colors disabled:opacity-50"
                >
                  キャンセル
                </button>
                <button
                  onClick={handleReportMessage}
                  disabled={reportingMessageBusy}
                  className="flex-1 bg-red-500 text-white py-2 rounded-full text-sm font-bold disabled:opacity-50 hover:bg-red-600 transition-colors"
                >
                  {reportingMessageBusy ? "送信中..." : "通報する"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
