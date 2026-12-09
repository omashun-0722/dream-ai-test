夢占いアプリ OpenRouter連携・合言葉なしデモ版

1. CloudflareのWorkerのSettingsでOPENROUTER_API_KEYをSecret登録（登録済みなら変更不要）。
2. worker.js全文をEdit codeで置き換え、Deploy。CloudflareのLogsをオフにする。
3. frontendのindex.html、script.js、style.cssの3ファイルだけを既存のdream-shortcut-testのmain直下に上書き。接続先URLは設定済み。
4. GitHub Pagesで「架空の睡眠データで試す」→同意→生成でテスト。
5. 実際の睡眠集計情報を使う前に、OpenRouter・モデル提供元の規約、プライバシー設定、保持条件を確認。確認できない場合は架空データのみを利用。

合言葉は不要。無料モデルopenrouter/freeのみ、単価0・データ収集拒否・ZDR条件を指定。条件に合うモデルがない場合は停止。有料モデルには切り替えない。
簡易レート制限はWorkerの実行インスタンスごとに60秒あたり同一IP3件、全体10件。複数インスタンスや地域を横断した厳密な制限ではなく、再起動でリセットされる。IPはその時間枠のカウント用にメモリで扱う。公開APIの無断利用は完全には防げない。一般公開する場合はTurnstileや正式なレート制限等を追加すること。
OpenRouterの無料枠は有限。APIキーはGitHubにアップロードしない。Cloudflareの無料プランを維持し、自動チャージは不要。
元データ・日付・時刻は外部AIに送らない。集計値も健康情報に該当し得るため注意。夢は創作であり実際の夢・健康状態・心理を推定するものではない。
画像は素材がなければCSSの仮画像。画像生成未実装。
