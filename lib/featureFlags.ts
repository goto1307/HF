// 電気通信事業法の届出要否の件は解決済みのため、デフォルトは通常モード
// (個別チャットの自由記述が使える)。
// 再び個別の自由記述チャットを停止したい場合は、Vercelの環境変数 NEXT_PUBLIC_TELECOM_SAFE_MODE を
// "true" にして再デプロイする(その場合、migrationファイルのPART Qに
// ある有効化SQLもあわせて実行すること)。
// 注意: 2026/12/04 に待ち合わせ(場所・日時)の欄をなくした。このモードにすると、取引相手と
// 待ち合わせを決める手段がなくなるので、使うときは待ち合わせの欄(PR #116 で削除)を戻すこと。
export const TELECOM_SAFE_MODE = process.env.NEXT_PUBLIC_TELECOM_SAFE_MODE === "true";
