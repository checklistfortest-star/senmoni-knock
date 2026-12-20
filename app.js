"use strict";
const SUBJ={gi:"消化器",icu:"集中治療",cardio:"循環器",resp:"呼吸器",renal:"腎・電解質",id:"感染症",rheum:"膠原病",endo:"内分泌・代謝",hema:"血液",neuro:"神経"};
const FILT={new:"未回答",due:"今日の復習",wrong:"前回まちがい",unsure:"自信なし",img:"画像問題",all:"すべて"};
const CHECK={A:"推奨の本文を確認済み",B:"論文要旨で確認済み",C:"文献の存在のみ確認。推奨文は原典で確認してください"};
// 外部サイトへのリンク。教材の文章や図は転載しない（VentLoop利用規約 第7条）
const VENT="https://vent.nodefield.jp",VENT_LINKS=[
  ["シミュレーターで練習する",[["/learn/basic-tutorial","画面の使い方","約12分・入門。最初に"],["/learn/basic-intubation","挿管直後の確認と初期設定","約15分・入門"],["/learn/basic-tube-position","挿管後の換気の確認","約8分・標準"],["/learn/basic-settings","VCとPCの違い","約15分・入門"]]],
  ["教科書で調べる",[["/reference/waveforms","波形の読み方","第1章"],["/reference/ventilation","一回換気量・呼吸回数とCO₂","第2章"],["/reference/oxygenation","FiO₂とPEEPの調整","第3章"],["/reference/lung-protection","肺保護換気と駆動圧","第4章"],["/reference/asynchrony","人工呼吸器との非同調","第5章"],["/reference/weaning","離脱と抜管","第6章"],["/reference","第7章以降を含む目次","PVループ、経肺圧、リクルートメント、画像"],["/glossary","用語集","略語や用語の意味を調べる"]]]];
const KEY="senmoni-quiz-v1",DAY=864e5,STEPS=[1,7,30];
const $=document.getElementById("app");
let Q=[],P=[],byId={},version="",view="home",ses=null,ready=false;
// savedは論文保存機能（将来）のための領域
const blank=()=>({schema:1,subj:"all",filt:"new",log:[],card:{},reports:[],saved:{},session:null,simlog:[],simrun:null,opdlog:[],opdrun:null});
let S=load();
function load(){try{const s=JSON.parse(localStorage.getItem(KEY));if(!valid(s))return blank();const n={...blank(),...s};if(!Array.isArray(n.simlog))n.simlog=[];if(!Array.isArray(n.opdlog))n.opdlog=[];return n}catch{return blank()}}
function valid(s){return !!s&&s.schema===1&&Array.isArray(s.log)&&!!s.card&&typeof s.card==="object"&&!Array.isArray(s.card)&&s.log.every(a=>a&&typeof a.id==="string"&&typeof a.ok==="boolean"&&Number.isFinite(a.t))&&Object.values(s.card).every(c=>c&&typeof c.ok==="boolean")}
function save(){try{localStorage.setItem(KEY,JSON.stringify(S));return true}catch{alert("記録を保存できませんでした。端末の空き容量を確認してください。");return false}}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const today=()=>{const d=new Date;d.setHours(0,0,0,0);return d.getTime()};
const addDays=n=>{const d=new Date(today());d.setDate(d.getDate()+n);return d.getTime()};
const inSubj=(q,s)=>s==="all"||(s==="im"?q.subj.some(x=>x!=="icu"):q.subj.includes(s));
const isDue=c=>!!c&&c.due!=null&&c.due<=today();
function inFilt(q,f){const c=S.card[q.id];return f==="all"||(f==="img"&&!!q.img)||(f==="new"&&!c)||(f==="due"&&isDue(c))||(f==="wrong"&&!!c&&!c.ok)||(f==="unsure"&&!!c&&c.unsure)}
const pick=(s,f)=>Q.filter(q=>inSubj(q,s)&&inFilt(q,f));
function shuffle(a){a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}

function statusLine(){return ready?`<div class="status ready">オフライン準備完了・${Q.length}問を保存済み</div>`:`<div class="status">${navigator.onLine?"オフライン用に保存しています":"オフライン保存は未確認です"}</div>`}
function home(){
  const n=pick(S.subj,S.filt).length,left=S.session&&S.session.ids.filter(i=>byId[i]).length-S.session.i;
  const chip=(k,l)=>{const c=Q.filter(q=>inSubj(q,k)).length;return `<button class="chip" data-subj="${k}" aria-pressed="${S.subj===k}" ${c?"":"disabled"}>${l}<small>${c||"準備中"}</small></button>`};
  $.innerHTML=`<h1>試験勉強</h1>${statusLine()}
  ${left>0?`<div class="start"><button class="btn ghost" id="resume">前回の続きから（残り${left}問）</button></div>`:""}
  <h2>科目</h2><div class="wide">${chip("all","全て")}${chip("im","内科")}</div><div class="chips">${Object.entries(SUBJ).map(([k,l])=>chip(k,l)).join("")}</div>
  <h2>出題する問題</h2><div class="chips">${Object.entries(FILT).map(([k,l])=>`<button class="chip" data-filt="${k}" aria-pressed="${S.filt===k}">${l}<small>${pick(S.subj,k).length}</small></button>`).join("")}</div>
  <div class="start"><button class="btn" id="go" ${n?"":"disabled"}>${n?`${n}問を始める`:"該当する問題はありません"}</button></div>
  ${n?"":`<p class="sub">別の科目か、「すべて」を選んでください。</p>`}
  <h2>手を動かして学ぶ</h2><button class="opt go" data-view="vent"><span>人工呼吸器の設定<span class="sub">無料のシミュレーターと教科書（外部サイト）</span></span></button>
  <h2>論文で学ぶ</h2><button class="opt go" data-view="papers"><span>おすすめ論文<span class="sub">集中治療医が紹介した${P.length}本の要点</span></span></button>`;
}
function papers(){$.innerHTML=`<div class="top"><button class="link" data-view="home">演習に戻る</button></div><h1>おすすめ論文</h1>
  <p>集中治療医の小谷祐樹先生（<a class="txt" href="https://x.com/YukiKotani5" target="_blank" rel="noopener noreferrer">@YukiKotani5</a>）が、ここ2年にXとnoteで紹介した論文から${P.length}本を選びました。要点はオフラインでも読めます。</p>
  <p class="sub">「まず読む」と解説は、このアプリのAIが付けたものです。先生ご本人の監修ではありません。</p>
  ${[...new Set(P.map(p=>p.area))].map(a=>`<h2>${esc(a)}</h2>${P.filter(p=>p.area===a).map(p=>`<details class="paper"><summary><span>${p.star?`<b class="star">まず読む</b>`:""}${esc(p.title)}<span class="sub">${esc(p.cite)}<br>${esc(p.kind)}</span></span></summary><div class="src"><h3>要点</h3><p>${esc(p.result)}</p><h3>読みどころと限界</h3><p>${esc(p.read)}</p><h3>試験勉強では</h3><p>${esc(p.exam)}</p>${p.note?`<p class="check">${esc(p.note)}</p>`:""}<p>${link(p.url,"論文をPubMedで開く")}</p><p>${link(p.src,`紹介元を開く（${esc(p.date)}）`)}</p></div></details>`).join("")}`).join("")}
  <h2>まとめ方</h2><p>数値はPubMedの要旨と照合しました。論文の全文は確認していません。2026年12月15日の時点で、PubMedに撤回の表示はありませんでした。</p><p class="sub">ログインなしで見つかった投稿だけが対象です。2年分のすべてではありません。</p>`}
function vent(){$.innerHTML=`<div class="top"><button class="link" data-view="home">演習に戻る</button></div><h1>人工呼吸器の設定</h1>
  <p class="sub">外部サイト「VentLoop」の無料範囲を開きます。ネット接続が必要です。</p><p class="latest off">いまはオフラインです。接続すると開けます。</p>
  ${VENT_LINKS.map(([h,l])=>`<h2>${h}</h2>${l.map(([u,t,d])=>`<a class="opt go" href="${VENT+u}" target="_blank" rel="noopener noreferrer"><span>${t}<span class="sub">${d}</span></span></a>`).join("")}`).join("")}
  <h2>使う前に</h2><p>仮想症例で学ぶ教育用の教材です。実際の患者さんの設定は、ガイドライン、施設の手順、患者さんの状態に沿って決めてください。</p><p class="sub">VentLoopの学習記録は、試験勉強の記録には入りません。無料の範囲は2026年12月15日に確認しました。今後変わることがあります。</p>`}
function start(){const ids=shuffle(pick(S.subj,S.filt)).map(q=>q.id);if(!ids.length)return;S.session={ids,i:0,ok:0,done:0};save();openQ()}
function openQ(){
  const s=S.session;while(s.i<s.ids.length&&!byId[s.ids[s.i]])s.i++;
  if(s.i>=s.ids.length)return finish();
  ses={q:byId[s.ids[s.i]],sel:null,unsure:false,answered:false,tab:"why",report:false};view="quiz";render(true);
}
function answer(){
  if(ses.sel===null||ses.answered)return;
  const q=ses.q,ok=ses.sel===q.ans,u=ses.unsure,old=S.card[q.id];let c={ok,unsure:u,step:old?.step??null,due:old?.due??null,n:(old?.n||0)+1};
  if(!ok||u){c.step=0;c.due=addDays(STEPS[0])}
  else if(old&&old.due!=null&&isDue(old)){c.step=old.step+1;c.due=c.step<STEPS.length?addDays(STEPS[c.step]):null}
  S.card[q.id]=c;S.log.push({id:q.id,ok,unsure:u,sel:ses.sel,t:Date.now()});S.session.done++;if(ok)S.session.ok++;S.session.i++;
  ses.answered=true;ses.card=c;save();render(true);
}
function link(u,label="原典を開く"){return /^https:\/\//.test(u||"")?`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${label}</a>`:""}
function panel(q){
  if(ses.tab==="why")return `<p>${esc(q.why)}</p><div class="point">${esc(q.point)}</div><h3>臨床での注意</h3><p>${esc(q.care)}</p>`;
  if(ses.tab==="ev")return `${q.guides.length?`<h3>ガイドライン</h3>${q.guides.map(g=>`<div class="src"><h4>${esc(g.name)}（${g.year}）</h4><p>${esc(g.rec)}</p>${g.strength?`<p class="sub">${esc(g.strength)}</p>`:""}<p class="check ${g.check}">${CHECK[g.check]}</p>${link(g.url)}</div>`).join("")}`:`<p class="sub">この問題では、確認できた主要論文を根拠にしています。対応するガイドラインの推奨は未照合です。</p>`}
   ${q.papers.length?`<h3>主な論文</h3>${q.papers.map(p=>`<div class="src"><h4>${esc(p.cite)}</h4><dl><dt>研究</dt><dd>${esc(p.design)}</dd><dt>対象</dt><dd>${esc(p.pop)}</dd>${p.comp!=="—"?`<dt>比較</dt><dd>${esc(p.comp)}</dd>`:""}<dt>結果</dt><dd>${esc(p.result)}</dd><dt>限界</dt><dd>${esc(p.limit)}</dd></dl>${link(p.url)}</div>`).join("")}`:""}${q.books?.length?`<h3>参考書籍</h3>${q.books.map(b=>`<div class="src"><h4>${esc(b.cite)}</h4><p>${esc(b.text)}</p></div>`).join("")}<p class="sub">要点だけを自分の言葉でまとめています。本文と図は、お手元の書籍をご覧ください。</p>`:""}`;
  return q.latest.length?`<div class="latest">試験では「解説」の答えを基本にしてください。以下は、根拠のガイドラインより新しい、または位置づけが定まっていない情報です。</div>${q.latest.map(l=>`<div class="src"><h4>${esc(l.cite)}</h4><p class="sub">${esc(l.kind)}</p><p>${esc(l.text)}</p><p><b>どう考えるか：</b>${esc(l.impact)}</p>${link(l.url)}</div>`).join("")}`:`<p>今回の検索範囲では、この問題の答えを変えうる主要な新しい研究は見つかりませんでした。</p>`;
}
// 画像。出典と診断名は、答えが分からないように解答後に出す
function figure(m,a){return m?`<figure><button class="pic" id="zoom" aria-label="画像を拡大する"><img src="${esc(m.src)}" width="${m.w}" height="${m.h}" alt="${esc(m.alt)}"></button><figcaption>${esc(m.alt)}<span>タップで拡大</span></figcaption>${a?`<div class="read"><h3>画像の読み方</h3><p>${esc(m.read)}</p><p class="sub">${m.credit?`画像：${esc(m.credit)}（${link(m.lic,esc(m.licname))}）。${esc(m.mod)}。${link(m.url,"出典を開く")}<br>問題文の症例は創作で、画像の患者さんとは別です。`:"画像：このアプリ用に、肺と気道の計算モデルから作図。実在の機種の画面や患者さんの記録ではありません。"}</p></div>`:""}</figure>`:""}
function zoom(){const m=ses?.q.img;if(!m)return;const d=document.createElement("dialog");d.className="zoom";d.innerHTML=`<button class="btn ghost" autofocus>閉じる</button><div><img src="${esc(m.src)}" alt="${esc(m.alt)}"></div>`;d.addEventListener("close",()=>d.remove());d.querySelector("button").onclick=()=>d.close();d.querySelector("img").onclick=e=>e.target.classList.toggle("big");document.body.append(d);d.showModal()}
function quiz(){
  const {q}=ses,s=S.session,a=ses.answered,num=a?s.i:s.i+1;
  const opts=q.opts.map((o,i)=>{const L="abcde"[i];
    if(!a)return `<button class="opt" data-opt="${i}" aria-pressed="${ses.sel===i}"><b>${L}</b><span>${esc(o)}</span></button>`;
    const ok=i===q.ans,ng=i===ses.sel&&!ok;return `<div class="opt ${ok?"ok":ng?"ng":""}"><b>${L}</b><span>${esc(o)}${ok||ng?`<span class="mark">${ok?"正解":"あなたの解答"}</span>`:""}<span>${esc(q.notes[i])}</span></span></div>`}).join("");
  const right=ses.sel===q.ans,due=ses.card?.due;
  $.innerHTML=`<div class="top"><button class="link" id="quit">中断する</button><span class="sub">${num} / ${s.ids.length}</span></div><div class="prog"><i style="width:${num/s.ids.length*100}%"></i></div>
  ${a?`<div role="status"><p class="verdict ${right?"ok":"ng"}">${right?"正解":"不正解"}（正答 ${"abcde"[q.ans]}）</p><p class="sub">${due!=null?`次の復習は${new Date(due).toLocaleDateString("ja-JP",{month:"long",day:"numeric"})}`:"復習の予定なし"}</p></div>`:""}
  <p class="meta">${q.subj.map(x=>SUBJ[x]).join("・")}｜${esc(q.diff)}</p>${a?`<h1 style="font-size:20px;margin-bottom:8px">${esc(q.title)}</h1>`:""}
  <p class="stem">${esc(q.stem)}</p>${figure(q.img,a)}<p class="ask">${esc(q.ask)}</p>${opts}
  ${a?`<div class="tabs" role="tablist">${[["why","解説"],["ev","根拠"],["new",`最新研究${q.latest.length?` ${q.latest.length}`:""}`]].map(([k,l])=>`<button role="tab" data-tab="${k}" aria-selected="${ses.tab===k}">${l}</button>`).join("")}</div><section role="tabpanel">${panel(q)}</section>
  <p class="check" style="margin-top:24px">${q.verified?`検証日 ${esc(q.verified.date)}・3つのレベル（研修医・専門医・教授）のAIによる解答と、引用文献の照合済み`:"検証中の問題です"}</p>
  ${simLinks(q)}
  ${ses.report==="sent"?`<p class="sub" role="status">指摘を保存しました。「記録」から書き出せます。</p>`:ses.report?`<label for="rep">気になった点</label><textarea id="rep"></textarea><button class="btn ghost" id="send">指摘を保存する</button>`:`<button class="link" id="report">この問題の疑問点を記録する</button>`}`:""}
  <div class="bar"><div>${a?`<button class="btn" id="next">${s.i<s.ids.length?"次の問題へ":"結果を見る"}</button>`:`<label class="unsure"><input type="checkbox" id="unsure" ${ses.unsure?"checked":""}>自信がない</label><button class="btn" id="answer" ${ses.sel===null?"disabled":""}>解答する</button>`}</div></div>`;
}
function simLinks(q){const l=S.session.sim?[]:C.filter(c=>c.links.includes(q.id));return l.length?`<h3>症例で実践する</h3>${l.map(c=>`<button class="opt go" data-sim="${c.id}"><span>${esc(c.who)}<span class="sub">演習は途中から再開できます</span></span></button>`).join("")}`:""}
function finish(){const s=S.session;S.session=s.prev||null;save();view="done";ses=null;$.innerHTML="";render(true,s)}
function done(s){const d=pick("all","due").length;$.innerHTML=`<h1>お疲れさまでした</h1><h2>${s.done}問中 ${s.ok}問正解</h2><p>間違えた問題と自信のない問題は、翌日、1週間後、1か月後に復習へ出ます。</p>${d?`<p class="sub">今日の復習が${d}問あります。</p>`:""}${s.sim?`<button class="btn start" data-back="${esc(s.sim)}">症例の振り返りに戻る</button><button class="btn ghost" style="margin-top:8px" id="tohome">演習に戻る</button>`:`<button class="btn start" id="tohome">演習に戻る</button>`}`}
function logView(){
  const rows=["all","im",...Object.keys(SUBJ)].map(k=>{const l=S.log.filter(a=>byId[a.id]&&inSubj(byId[a.id],k)),n=l.length,seen=new Set(l.map(a=>a.id)).size,t=Q.filter(q=>inSubj(q,k)).length;return t?`<tr><td>${k==="all"?"全て":k==="im"?"内科":SUBJ[k]}</td><td>${seen}/${t}</td><td>${n?Math.round(l.filter(a=>a.ok).length/n*100)+"%":"–"}</td></tr>`:""}).join("");
  $.innerHTML=`<h1>記録</h1><p class="sub">のべ${S.log.length}回解答</p><table><thead><tr><th>科目</th><th>解いた問題</th><th>正答率</th></tr></thead><tbody>${rows}</tbody></table>
  ${S.simlog.length?`<h2>症例シミュレーション</h2><table><thead><tr><th>症例</th><th>回数</th><th>前回</th></tr></thead><tbody>${C.map(c=>{const l=S.simlog.filter(x=>x.id===c.id);return l.length?`<tr><td>${esc(c.title)}</td><td>${l.length}</td><td>${esc(endOf(c,l.at(-1).end)[2])}</td></tr>`:""}).join("")}</tbody></table>`:""}
  ${(S.opdlog||[]).length?`<h2>外来・新患</h2><table><thead><tr><th>症例</th><th>回数</th><th>前回</th></tr></thead><tbody>${O.map(c=>{const l=S.opdlog.filter(x=>x.id===c.id);return l.length?`<tr><td>${esc(c.who)}</td><td>${l.length}</td><td>${l.at(-1).score}点</td></tr>`:""}).join("")}</tbody></table>`:""}
  <h2>バックアップ</h2><p>記録はこの端末だけに保存されます。機種変更の前に書き出してください。</p><div class="row"><button class="btn ghost" id="export">記録を書き出す</button><button class="btn ghost" id="import">記録を読み込む</button><input type="file" id="file" accept=".json,application/json" hidden></div>
  <h2>記録を消す</h2><p>試しに触ったぶんを消して、まっさらから始められます。消した記録は戻せません。</p>
  <div class="row"><button class="btn ghost danger" id="wipeq">問題の成績を消す</button><button class="btn ghost danger" id="wipec">症例の記録を消す</button></div>
  <p class="sub">記録した疑問点と、書き出したバックアップは消えません。</p>
  ${S.reports.length?`<h2>記録した疑問点</h2><ul>${S.reports.map(r=>`<li>${esc(byId[r.id]?.title||r.id)}：${esc(r.text)}</li>`).join("")}</ul>`:""}`;
}
function about(){$.innerHTML=`<h1>使い方</h1>
  <h2>ホーム画面への追加</h2><p>iPhoneではSafariの共有ボタンから「ホーム画面に追加」を選びます。Androidではブラウザのメニューから「アプリをインストール」または「ホーム画面に追加」を選びます。</p>
  <h2>飛行機の中で使う前に</h2><ol><li>ネットにつながる場所で、ホーム画面のアイコンから開きます。</li><li>「オフライン準備完了」と出ていることを確認します。</li><li>機内モードで一度開けるか試すと確実です。</li></ol>${statusLine()}
  <h2>根拠の表示</h2><ul>${Object.values(CHECK).map(x=>`<li>${x}</li>`).join("")}</ul>
  <h2>画像について</h2><p>内視鏡、CT、X線の画像は、再利用が許可された論文（CC BY）から引用し、出典を各問題に示しています。人工呼吸器の画面は、このアプリ用の作図です。</p>
  <h2>ご注意</h2><p>AIが作成したオリジナル問題で、過去問ではありません。別のAIでも検証していますが、誤りが残る可能性があります。診療の判断や最終確認には、最新の国内ガイドラインと添付文書を使ってください。</p><p class="sub">問題データ ${esc(version)}</p>`}
// 新しい版を取り込んだら読み直す。演習中は中断せず、演習を離れたときに行う。
let stale=false;function refresh(){if(stale&&view!=="quiz"&&view!=="sim"){stale=false;location.reload();return true}}
function render(top,arg){if(refresh())return;
  document.body.classList.toggle("quiz",view==="quiz"||view==="sim"&&!sim.review);document.body.classList.toggle("offline",!navigator.onLine);
  document.querySelectorAll("#nav button").forEach(b=>b.dataset.view===(view==="vent"||view==="papers"?"home":view==="sim"||view==="opd"?"cases":view)?b.setAttribute("aria-current","page"):b.removeAttribute("aria-current"));
  ({home,quiz,log:logView,about,done,vent,papers,cases:caseHome,sim:simView,opd:opdView})[view](arg);if(top){scrollTo(0,0);$.focus({preventScroll:true})}
}
function exportData(){const u=URL.createObjectURL(new Blob([JSON.stringify(S)],{type:"application/json"})),a=document.createElement("a");a.href=u;a.download=`shiken-benkyo-${new Date().toLocaleDateString("sv-SE")}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1e4)}
// 試験運用で適当に触ったぶんを捨てられるようにする。
// 消す範囲を2つに分けてあるのは、片方だけやり直したいことがあるため。
// 記録した疑問点（reports）は、適当なタップでできた成績と違って意図して書いたものなので残す。
function wipeQuiz(){
  const n=S.log.length,c=Object.keys(S.card).length;
  if(!n&&!c&&!S.session)return alert("消す成績がありません。");
  if(!confirm(`問題の成績を消します。\n\n・のべ${n}回の解答\n・復習に出る${c}問（まちがい・自信なし）\n・解いている途中の演習\n\n記録した疑問点は残ります。戻せません。よろしいですか？`))return;
  S.log=[];S.card={};S.session=null;
  if(save()){view="log";render(true);}
}
function wipeCases(){
  const sn=S.simlog.length,on=(S.opdlog||[]).length;
  if(!sn&&!on&&!S.simrun&&!S.opdrun)return alert("消す症例の記録がありません。");
  if(!confirm(`症例の記録を消します。\n\n・急変の対応 ${sn}回\n・外来の新患 ${on}回\n・診療の途中（再開できる分）\n\n記録した疑問点は残ります。戻せません。よろしいですか？`))return;
  S.simlog=[];S.simrun=null;S.opdlog=[];S.opdrun=null;
  if(save()){view="log";render(true);}
}
async function importData(f){try{const d=JSON.parse(await f.text());if(!valid(d))throw 0;if(!confirm(`この端末の記録（${S.log.length}回分）を、読み込む記録（${d.log.length}回分）で置き換えます。よろしいですか？`))return;S={...blank(),...d,reports:Array.isArray(d.reports)?d.reports:[],simlog:Array.isArray(d.simlog)?d.simlog:[],opdlog:Array.isArray(d.opdlog)?d.opdlog:[],session:null,simrun:null,opdrun:null};if(!["all","im",...Object.keys(SUBJ)].includes(S.subj))S.subj="all";if(!FILT[S.filt])S.filt="new";save();render(true)}catch{alert("読み込めませんでした。このアプリで書き出したファイルを選んでください。")}}
document.addEventListener("click",e=>{
  const b=e.target.closest("button");if(!b||b.disabled)return;const d=b.dataset;
  if(d.ckind||d.chome){simClick(b);return}
  if(view==="opd"||d.oc||d.oback){if(opdClick(b))return}else if(simClick(b))return;
  if(d.view){view=d.view;render(true)}else if(d.subj){S.subj=d.subj;save();render()}else if(d.filt){S.filt=d.filt;save();render()}
  else if(d.opt){ses.sel=+d.opt;document.querySelectorAll("[data-opt]").forEach(x=>x.setAttribute("aria-pressed",x===b));document.getElementById("answer").disabled=false}
  else if(d.tab){ses.tab=d.tab;const y=scrollY;render();scrollTo(0,y)}
  else({zoom,go:start,resume:openQ,answer,next:openQ,quit(){const s=S.session;if(s.sim){S.session=s.prev||null;save();return simBack(s.sim)}view="home";render(true)},tohome(){view="home";render(true)},report(){ses.report=true;render();document.getElementById("rep").focus()},send(){const t=document.getElementById("rep").value.trim();if(!t)return;S.reports.push({id:ses.q.id,text:t,t:Date.now()});save();ses.report="sent";render()},export:exportData,import(){document.getElementById("file").click()},wipeq:wipeQuiz,wipec:wipeCases})[b.id]?.();
});
document.addEventListener("change",e=>{if(e.target.id==="unsure")ses.unsure=e.target.checked;if(e.target.id==="file"&&e.target.files[0])importData(e.target.files[0])});
for(const ev of["online","offline"])addEventListener(ev,()=>document.body.classList.toggle("offline",!navigator.onLine));
async function checkReady(){try{const c=await caches.match("questions.json"),h=await caches.match("index.html"),j=await caches.match("app.js");ready=!!(c&&h&&j&&navigator.serviceWorker.controller)}catch{ready=false}if(view==="home"||view==="about")render()}
(async()=>{
  try{const r=await fetch("questions.json");if(!r.ok)throw 0;const d=await r.json();Q=d.questions;C=(d.cases||[]).filter(c=>RULES[c.id]);O=d.opd||[];P=d.papers||[];version=d.version;byId=Object.fromEntries(Q.map(q=>[q.id,q]));render()}
  catch{$.innerHTML=`<p class="loading">問題を読み込めませんでした。ネットに接続して、もう一度開いてください。</p>`;return}
  if("serviceWorker"in navigator){const sw=navigator.serviceWorker;let had=!!sw.controller;
    sw.addEventListener("controllerchange",()=>{if(had){stale=true;refresh()}had=true;checkReady()});
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="visible")sw.getRegistration().then(r=>r?.update()).catch(()=>{})});
    try{await sw.register("sw.js",{updateViaCache:"none"});await navigator.serviceWorker.ready}catch{}checkReady();navigator.storage?.persist?.()}
})();
