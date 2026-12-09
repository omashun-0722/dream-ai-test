// iPhone側で作成するショートカット名と一致させる。
const SHORTCUT_NAME = "夢占い睡眠取得AI";
// 作成・動作確認後に発行したiCloud共有リンクをここに貼り付ける。
const SHORTCUT_SHARE_URL = ""; // AI版ショートカットの共有リンクを発行後に設定
// CloudflareでWorkerをデプロイしたら、発行されたHTTPSのURLに変更する。
const API_ENDPOINT = "https://dream-fortune-api.shishamo034.workers.dev/api/dream";
const $ = id => document.getElementById(id);
const gateView = $("gate-view");
const homeView = document.querySelector("#home-view");
const loadingView = document.querySelector("#loading-view");
const resultView = document.querySelector("#result-view");
const homeStatus = document.querySelector("#home-status");
let sleepData = null;
let sleepSummary = null;
let sampleMode = false;
let requestController = null;
let generationId = 0;
const stageAliases = new Map(Object.entries({
  "コア":"core", "コア睡眠":"core", core:"core", "深い":"deep", "深い睡眠":"deep", deep:"deep",
  "レム":"rem", "レム睡眠":"rem", rem:"rem", "覚醒":"awake", "起きている":"awake", awake:"awake",
  "睡眠":"asleep", "睡眠中":"asleep", "睡眠（未分類）":"asleep", asleep:"asleep", asleepunspecified:"asleep",
  "ベッドにいる":"inBed", "就床中":"inBed", inbed:"inBed"
}));
const stageLabels = {core:"コア", deep:"深い", rem:"レム", awake:"覚醒", asleep:"睡眠（詳細なし）", inBed:"就床のみ", unknown:"未分類", conflict:"重複・判定不能"};

function showView(view) {
  [homeView, gateView, loadingView, resultView].forEach(section => {
    section.hidden = section !== view;
  });
}

function appendListItems(list, items) {
  list.replaceChildren(...items.map(text => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }));
}

// JSON配列を検証し、必要な3項目だけを保持する。
function parseSleepData(text) {
  const rows = JSON.parse(text);
  if (!Array.isArray(rows)) throw new Error("JSON配列ではありません。");
  if (!rows.length) throw new Error("睡眠記録がありません。ヘルスケアの記録と読み取り権限を確認してください。");
  if (rows.length > 2000) throw new Error("取得件数が多すぎます。");
  return rows.map((row, i) => {
    if (!row || typeof row.start !== "string" || typeof row.end !== "string" ||
        typeof row.stage !== "string" || !row.stage.trim()) {
      throw new Error(`${i + 1}件目のstart・end・stageが不正です。`);
    }
    const start = Date.parse(row.start), end = Date.parse(row.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
      throw new Error(`${i + 1}件目の日時が不正です。ISO 8601形式を確認してください。`);
    }
    return {start: row.start, end: row.end, stage: row.stage.trim()};
  }).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

// 重複時間を二重計上しない。詳細ステージと就床・未分類睡眠が重なる場合は詳細を優先。
function summarizeSleep(rows) {
  const intervals = rows.map(r => ({s: Date.parse(r.start), e: Date.parse(r.end),
    stage: stageAliases.get(r.stage.toLowerCase()) || "unknown"}));
  const points = [...new Set(intervals.flatMap(r => [r.s,r.e]))].sort((a,b)=>a-b);
  const span = points.at(-1)-points[0];
  if (span > 48*3600000) throw new Error("取得期間が長すぎます。一晩程度（最大48時間）に絞ってください。");
  const ms = Object.fromEntries(Object.keys(stageLabels).map(k=>[k,0]));
  let gap=0, overlap=0;
  for(let i=0;i<points.length-1;i++) {
    const a=points[i], b=points[i+1], d=b-a;
    const active=intervals.filter(r=>r.s<=a && r.e>=b);
    if(!active.length){gap+=d;continue;}
    if(active.length>1) overlap+=d;
    const set=new Set(active.map(r=>r.stage));
    const detailed=["core","deep","rem","awake"].filter(k=>set.has(k));
    let stage;
    if(detailed.length>1 || (detailed.length===1 && set.has("unknown")) || (detailed[0]==="awake" && set.has("asleep"))) stage="conflict";
    else if(detailed.length===1) stage=detailed[0];
    else if(set.has("asleep") && set.has("unknown")) stage="conflict";
    else if(set.has("asleep")) stage="asleep";
    else if(set.has("unknown")) stage="unknown";
    else stage="inBed";
    ms[stage]+=d;
  }
  const round=m=>Math.round(m/60000*10)/10;
  const sleep=ms.core+ms.deep+ms.rem+ms.asleep;
  const covered=span-gap;
  return {interval_count:rows.length, span_minutes:round(span), recorded_minutes:round(covered),
    sleep_minutes:round(sleep), gap_minutes:round(gap), overlap_minutes:round(overlap),
    stage_minutes:Object.fromEntries(Object.entries(ms).map(([k,v])=>[k,round(v)]))};
}

function renderSleepData(rows, isSample=false) {
  sleepData=rows;
  sleepSummary=summarizeSleep(rows);
  sampleMode=isSample;
  $("sleep-count").textContent=`${rows.length}区間を取得しました。睡眠と判定された時間：${sleepSummary.sleep_minutes}分。`;
  $("sleep-json").textContent=JSON.stringify(rows,null,2);
  $("sleep-prompt").value=JSON.stringify(sleepSummary,null,2);
  $("gate-summary").textContent=`${isSample ? "架空のデータ：" : "睡眠データ："}${rows.length}区間を取得しました。集計情報だけをAIに送信します。`;
  $("gate-status").textContent="";
  $("ai-consent").checked=false;
  showView(gateView);
  window.scrollTo({top:0,behavior:"smooth"});
}

function renderResult(result, model) {
  const s=sleepSummary;
  $("prediction-text").textContent=result.prediction;
  appendListItems($("advice-list"),result.advice);
  appendListItems($("evidence-list"),[
    `記録範囲：${s.span_minutes}分、睡眠と判定された時間：${s.sleep_minutes}分（覚醒・就床のみ・不明区間を除外）。`,
    `記録された区分別時間：${Object.entries(s.stage_minutes).filter(([,v])=>v>0).map(([k,v])=>`${stageLabels[k]} ${v}分`).join("、")}。`,
    ...result.evidence]);
  appendListItems($("caveats-list"),[
    `記録なし：${s.gap_minutes}分、重複があった時間：${s.overlap_minutes}分。重複は二重計上せず、矛盾する区分は判定不能としました。`,
    "ヘルスケアの計測値は推定値です。実際の夢・心理状態・健康状態を判定するものではありません。",
    "検索範囲内の記録を集計しています。一晩分とは限りません。表示値は小数第1位に丸めています。",
    ...result.caveats]);
  $("result-meta").textContent=`${sampleMode ? "架空データによるテスト ／ " : ""}生成モデル：${model || "OpenRouter"}`;
  showView(resultView);
  window.scrollTo({top:0,behavior:"smooth"});
}

async function generateDream(){
  if(!sleepSummary || requestController) return;
  if(!$("ai-consent").checked){$("gate-status").textContent="送信に同意してください。";return;}
  if(!API_ENDPOINT.startsWith("https://")){$("gate-status").textContent="AI接続先が未設定です。開発者がCloudflare WorkerのURLを設定してください。";return;}
  const id=++generationId;
  const ctrl=new AbortController();requestController=ctrl;
  const timeout=setTimeout(()=>ctrl.abort(),85000);
  $("loading-title").textContent="夢の物語を準備中";
  $("loading-message").textContent="睡眠データの取得が完了しました。AIが夢の物語を創作しています…";
  $("loading-caption").textContent="ゆっくり深呼吸してお待ちください";
  showView(loadingView);
  try {
    const response=await fetch(API_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({summary:sleepSummary}),signal:ctrl.signal,cache:"no-store",credentials:"omit",redirect:"error"});
    const body=await response.json();
    if(!response.ok) throw new Error(body.error || "AIへの接続に失敗しました。");
    if(id!==generationId) return;
    renderResult(body.result,body.model);
  } catch(e){
    if(id!==generationId) return;
    $("gate-status").textContent=e.name==="AbortError" ? "AIの応答が時間内にありませんでした。再度お試しください。" : (e instanceof TypeError ? "接続に失敗しました。通信状況やWorkerの設定を確認してください。" : e.message);
    showView(gateView);
  } finally {clearTimeout(timeout);if(requestController===ctrl)requestController=null;}
}

function receiveSleepData() {
  const hash = location.hash;
  if (!hash.startsWith("#sleep=")) return;
  // 健康データをURLに残さない（サーバーへはフラグメントを送信しない）。
  history.replaceState(null, "", location.pathname + location.search);
  try {
    if (hash.length > 300000) throw new Error("受信データが大きすぎます。");
    if(requestController) reset();
    renderSleepData(parseSleepData(decodeURIComponent(hash.slice(7))));
  } catch (error) {
    reset();
    homeStatus.textContent = `受信できませんでした：${error.message}`;
  }
}

function openShortcutSetup() {
  homeStatus.textContent = "";
  let url;
  try {
    url = new URL(SHORTCUT_SHARE_URL);
    if (url.origin !== "https://www.icloud.com" || !/^\/shortcuts\/[a-zA-Z0-9]+\/?$/.test(url.pathname)) throw new Error();
  } catch {
    homeStatus.textContent = "AI版の初期設定リンクは準備中です。今は「架空の睡眠データで試す」をご利用ください。";
    return;
  }
  location.assign(url.href);
}

function startShortcut() {
  homeStatus.textContent = "";
  if (!/^https?:$/.test(location.protocol)) {
    homeStatus.textContent = "HTTPまたはHTTPSで公開したページをiPhoneのSafariで開いてください。";
    return;
  }
  const returnUrl = new URL(location.href);
  returnUrl.hash = "";
  const shortcutUrl = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}&input=text&text=${encodeURIComponent(returnUrl.href)}`;
  document.querySelector("#loading-title").textContent = "睡眠データを取得中";
  document.querySelector("#loading-message").textContent = "ショートカットで睡眠データを取得し、このページに戻ります。";
  $("loading-caption").textContent="ショートカットの実行を完了してください";
  showView(loadingView);
  location.href = shortcutUrl;
}

function reset() {
  ++generationId;
  if(requestController) requestController.abort();
  requestController=null;
  sleepData = null;
  sleepSummary=null;
  sampleMode=false;
  $("ai-consent").checked=false;
  $("gate-status").textContent="";
  $("result-meta").textContent="";
  document.querySelector("#sleep-json").textContent = "";
  document.querySelector("#sleep-prompt").value = "";
  document.querySelector("#copy-status").textContent = "";
  document.querySelector("#sleep-count").textContent = "";
  document.querySelector("#prediction-text").textContent = "";
  for (const id of ["advice-list", "evidence-list", "caveats-list"]) document.getElementById(id).replaceChildren();
  homeStatus.textContent = "";
  showView(homeView);
  window.scrollTo({top: 0, behavior: "smooth"});
}

document.querySelector("#setup-button").addEventListener("click", openShortcutSetup);
document.querySelector("#start-button").addEventListener("click", startShortcut);
document.querySelector("#reset-button").addEventListener("click", reset);
document.querySelector("#cancel-button").addEventListener("click", reset);
document.querySelector("#copy-prompt").addEventListener("click", async () => {
  const prompt = document.querySelector("#sleep-prompt");
  const status = document.querySelector("#copy-status");
  try {
    await navigator.clipboard.writeText(prompt.value);
    status.textContent = "コピーしました。";
  } catch {
    prompt.focus();
    prompt.select();
    status.textContent = "自動コピーできませんでした。選択したテキストを手動でコピーしてください。";
  }
});
$("gate-back").addEventListener("click",reset);
$("generate-button").addEventListener("click",generateDream);
$("sample-button").addEventListener("click",()=>{
  // 架空のデータのみ。実際の利用者の記録はコードに含めない。
  const stages=[["コア",100],["深い",45],["コア",100],["レム",45],["覚醒",5],["コア",65],["レム",50]];
  let t=Date.parse("2026-01-01T00:00:00+09:00");
  const rows=stages.map(([stage,m])=>{const start=new Date(t).toISOString();t+=m*60000;return {start,end:new Date(t).toISOString(),stage};});
  renderSleepData(rows,true);
});
$("dream-image").addEventListener("load",()=>$("dream-image-frame").classList.add("has-image"));
$("dream-image").addEventListener("error",()=>$("dream-image-frame").classList.remove("has-image"));
$("dream-image").src="assets/dream_sample.png"; // なければCSSの仮イメージを表示
window.addEventListener("hashchange", receiveSleepData);
receiveSleepData();
