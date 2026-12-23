"use strict";
// 外来・新患シミュレーション。時間は進まない。履歴から毎回計算し直すので、途中で閉じても続きから再開できる。
// 段階: 1 問診と診察 → 2 検査（何度でも追加できる）→ 3 大枠で捉える → 4 診断 → 5 治療 → 振り返り
// 大枠は、所見を束ねて「どこがどう傷んでいるか」「なぜ起きていそうか」を決める段階。
// ここで拾えなかった括りの鑑別は、次の画面に出てこない。検査でANCAを出していても同じである。
let O=[],opd=null;

const opdCase=id=>O.find(c=>c.id===id);
const opdById=(c,k,id)=>c[k].find(x=>x.id===id);

// 履歴から今の状態を作る。hist={hx:[ids], rounds:[[ids],...], dx:id, tx:[ids]}
function opdPlay(c,h){
  const s={hx:h.hx||[],rounds:h.rounds||[],fr:h.fr||null,dx:h.dx||null,tx:h.tx||[]};
  s.tests=s.rounds.flat();
  // 括りにないIDは無視する
  if(s.fr)s.fr=s.fr.filter(i=>opdById(c,"frames",i));
  // 選んだ括りから生える鑑別だけが、診断の画面に出る。
  s.dxs=s.fr?c.dxs.filter(d=>d.needs.every(k=>s.fr.includes(k))):[];
  // 鑑別にない、または今の括りからは生えない診断IDでは、治療に進ませない
  if(s.dx&&!s.dxs.some(d=>d.id===s.dx))s.dx=null;
  s.stage=s.dx?5:s.fr?4:h.todx?3:(s.tests.length||h.hxdone)?2:1;
  if(h.hxdone)s.hxdone=true;
  return s;
}
function opdScore(c,s){
  const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0);
  // 点になるのは、振り返りで「落としてはいけない」と挙げる項目だけ。
  // 枝葉の項目をいくつ足しても、重要項目の欠落は埋められない。
  // 満点に数える問診。枝葉を全部聞かなくても届くよう、重いものだけを数える。
  // 数える閾値は hxmax の作り方と揃えること（opdlib.py）。
  const hw=sum(s.hx,i=>{const x=opdById(c,"hx",i);return x&&x.w>=5?x.w:0});
  // 検査は「落としてはいけないもの」で満点が決まる。それ以外の役に立つ検査は上限つきの加点。
  // さらに、必須でない検査には1つあたりの費用をかける。でないと「地雷以外を全部出す」が最適になる。
  const tcore=sum(s.tests,i=>{const x=opdById(c,"tests",i);return x&&x.core?x.w:0});
  // 費用がかかるのは「決め手にならない検査」だけ。役に立つ補助検査（補体、抗GBM抗体など）は
  // 出しても損をしない。出しすぎを抑えたいのであって、考えて足した検査を罰したいのではない。
  const textra=s.tests.filter(i=>{const x=opdById(c,"tests",i);
    return x&&!x.core&&!x.wait&&!x.free&&x.w<=3}).length;
  const tp=tcore;
  const tharm=sum(s.tests,i=>Math.min(0,opdById(c,"tests",i)?.w||0));
  const tn=tharm-textra*(c.tcost||0);
  const dx=s.dx?opdById(c,"dxs",s.dx):null;
  // 主たる治療は互いに排他である。1つも選ばなければ寛解導入をしていないし、
  // 2つ以上選べば、互いに矛盾する方針を同時に指示したことになる。どちらも治療として成立しない。
  const mains=s.tx.filter(i=>c.txmeta[i]&&c.txmeta[i][0]==="主たる治療");
  // 「危ない」と判定するのは、患者が害を受けうる選択だけ。
  // 不要なだけの選択（この患者での血漿交換など）は点を引くにとどめる。
  const bad=s.tx.filter(i=>(opdById(c,"txs",i)?.w||0)<=-5);
  const xw=sum(s.tx,i=>opdById(c,"txs",i)?.w||0);
  // 治療を始める前に外しておくべきもの。症例ごとに must で決まる。
  // これを欠いたまま始めるのは、治療の手順として危ない。
  const safety=(c.must||[]).filter(i=>!s.tests.includes(i));
  // 待つことで取り返しのつかない変化が起きる症例では、点の引き算では足りない。
  // 腎機能が戻らなくなった経過は、ほかが何点でも最上位には置けない。
  // 待ちは2段。1週間の再評価は見極めの甘さ、1か月の放置は取り返しのつかない誤り。
  const waits=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&x.wait&&x.w<0);
  const waited=waits.filter(x=>x.w<=-10),waitmild=waits.filter(x=>x.w>-10);
  const pt=(v,max,cap)=>Math.max(0,Math.min(cap,Math.round(v/max*cap)));
  // 誤った診断のもとで選んだ治療は、中身が正しくても満点にはしない。
  // ただし専門科に送る・感染を防ぐといった手は、診断が外れていても価値が残るので0にはしない。
  const k=dx?(dx.ok===2?1:dx.ok===1?0.7:0.25):0;
  // 大枠。当てはまる括りを拾えば加点、当てはまらない括りを足せば引く。
  // 広げすぎは鑑別を無駄に増やし、狭めすぎは正解を画面から消す。どちらも代償がある。
  const fsel=s.fr||[];
  const fw=sum(fsel,i=>{const x=opdById(c,"frames",i);return x?(x.ok===2?2:x.ok===1?1:0):0});
  const fwrong=fsel.filter(i=>(opdById(c,"frames",i)?.ok||0)===0).length;
  const fmiss=c.frames.filter(x=>x.ok>0&&!fsel.includes(x.id));
  // この症例で外せない見立て。落とせば、診断が合っていても結末が変わる。
  const fmustmiss=(c.fmust||[]).filter(i=>!fsel.includes(i));
  // 鑑別の数を見ながら括りを総当たりできないよう、戻った回数にも代償を置く。
  // 大枠と鑑別の画面には、括りの見出しと病名そのものが並ぶ。
  // 戻って選び直せるなら、一度覗いてから答えを合わせられてしまう。
  // 代償は大枠の持ち点ではなく合計から直に引く。持ち点から引くと下限0で消える。
  const frback=opd&&opd.h?(opd.h.frback||0)+(opd.h.reopened||0)+(opd.h.tback||0):0;
  const backcost=frback*3;
  const cap=c.caps||{hx:20,tests:20,fr:15,dx:20,tx:25};
  const a=pt(hw,c.hxmax,cap.hx),
        f=pt(fw-fwrong*(c.fcost||0),c.fmax,cap.fr),
        d=dx?dx.ok===2?cap.dx:dx.ok===1?Math.round(cap.dx/2):0:0;
  // 「これを測らなければ判断できない」検査を落としていれば、ほかを何本出していても
  // 検査の段階は半分までしか認めない。本数ではなく、要るものを押さえたかで決まる。
  // 不要な検査の罰は、症例の満点ではなく検査の持ち点から直に引く。
  // 症例の満点で薄めると、項目が多い症例ほど「とりあえず全部出す」が得になってしまう。
  const tdull=textra*(c.tcost||0),tbad=Math.round(-tharm/2);
  let b=Math.max(0,pt(tp,c.tmax,cap.tests)-tdull-tbad);
  if(safety.length)b=Math.min(b,Math.round(cap.tests/2));
  // 寛解導入がない、または主たる治療を2つ以上選んだ経過は、添え物がどれだけ揃っていても治療としては立たない。
  const e=mains.length===1?Math.round(pt(xw,c.txmax,cap.tx)*k):Math.min(4,Math.round(pt(xw,c.txmax,cap.tx)*k));
  return{hx:a,tests:b,fr:f,dx:d,tx:e,total:Math.max(0,a+b+f+d+e-backcost),
         hw,tp,tn,tcore,textra,xw,k,backcost,
         fw,fwrong,fmiss,fsel,fmustmiss,mains,bad,safety,waited,waitmild,frback,ok:dx?dx.ok:null};
}
// 結末に見合う上限を合計点にかける。
// 患者が昏睡型の肝不全へ進んだ診療に90点台をつけるのは、点のつけ方のほうが間違っている。
const OPDLIM={unsafe:75, wide:80, waitmild:85, near:70, near_ok:80, good:90, missed_tx:72};
function opdFinal(c,s){
  const g=opdScore(c,s),end=opdEnd(c,s),grade=(c.ends[end]||[])[1];
  const lim=grade==="ng"?60:grade==="mid"?(OPDLIM[end]||85):100;
  return{...g,end,grade,raw:g.total,total:Math.min(g.total,lim),capped:g.total>lim};
}

function opdEnd(c,s){
  const g=opdScore(c,s);
  // 正解が見立てから生えていなければ、そもそも選べなかった。これは診断の誤りとは質が違う。
  if(g.waited.length)return "waited";
  if(!s.dxs.some(d=>d.ok===2))return "frame";
  if(g.ok===null||g.ok===0)return "miss";
  // 診断が合っていても、治療の組み立て方しだいでは最上位どころか「危ない」側に置く。
  // 寛解導入を欠く／矛盾する方針を同時に指示する／適応のない治療を混ぜる、はいずれも患者が害を受ける。
  // 待った結果すでに失われたものがあるなら、そのあと何を選んでも取り返せない。
  // 診断を外したかどうかより先に、ここを伝える。
  if(g.mains.length===0)return "notreat";
  if(g.mains.length>1||g.bad.length)return "danger";
  // 免疫抑制を始める前の確認を飛ばした経過は、たとえ点が高くても最上位にしない。
  // 危うさを見立てに入れていなければ、診断が合っていても帰すことになる。
  // 自分の手で診ていないものは、画像や見立てに肩代わりさせない。
  // 括りは所見がなくても選べてしまうので、所見そのものを取ったかどうかを別に見る。
  if((c.hxmust||[]).some(i=>!s.hx.includes(i)))return "missed_risk";
  if(g.fmustmiss.length)return "missed_risk";
  if(g.safety.length)return "unsafe";
  if(g.waitmild.length)return "waitmild";
  // 1本までの余計な検査で最上位を取り消すのは厳しすぎる。害のある検査は別で、
  // 負の重みが1つでもあれば tn はそれ以下に下がるので、ここを通らない。
  const clean=g.tn>=-1;
  if(g.ok===1)return g.total>=70?"near_ok":"near";
  // 当てはまらない括りを最後まで外せていなければ、最上位には置かない。
  if(g.fwrong)return "wide";
  // 要の検査を落としていれば、合計が足りていても最上位は出さない。
  // この症例の診断は「ほかを外す」ことに支えられている。外していない診療は最上位ではない。
  const keymiss=c.tests.filter(x=>x.core&&!s.tests.includes(x.id)).length;
  // 挙げたうえで外すことが求められる括り。落とせば、当てた病名が当て推量と見分けられない。
  const weighmiss=(c.fweigh||[]).filter(i=>!(s.fr||[]).includes(i)).length;
  // 診断が合い、手順も踏んでいても、主たる治療の中身が弱ければ最上位ではない。
  const cp=c.caps||{hx:20,tx:25};
  // 問診と診察が薄いまま最上位は出さない。合計点では、検査・大枠・診断・治療で
  // 埋め合わせがきいてしまう。病歴と身体所見は、ほかで代えられるものではない。
  if(g.hx<Math.round((cp.hx||20)*0.7))return "good";
  // この症例で欠かせない手当て。引き金を断つ、緊急の電解質異常を是正するといった手は、
  // 病名が合っていても打たなければならない。打っていない経過は「詰めが甘い」では済まない。
  if((c.txmust||[]).some(i=>!s.tx.includes(i)))return "missed_tx";
  return g.total>=85&&clean&&!keymiss&&!weighmiss&&(!c.mainbest||g.mains[0]===c.mainbest)&&g.tx>=Math.round(cp.tx*0.8)?"best":"good";
}

// ── 画面 ──────────────────────────────────────────────
function opdOpen(id){
  const c=opdCase(id);if(!c)return;const r=S.opdrun;
  const ok=r&&r.id===id&&r.rev===c.rev&&r.h&&typeof r.h==="object";
  opd={c,h:ok?r.h:{hx:[],rounds:[],fr:null,dx:null,tx:[],hxdone:false},sel:[],cat:"",q:"",intro:!ok,review:false};
  opdResetSel();   // 中断から戻ったとき、選びかけの括りを復元する
  opd.s=opdPlay(c,opd.h);view="opd";render(true);
}
function opdSave(){S.opdrun={id:opd.c.id,rev:opd.c.rev,h:opd.h};save()}
function opdBack(id){
  const c=opdCase(id),r=(S.opdlog||[]).filter(x=>x.id===id).at(-1);
  if(!c||!r||r.rev!==c.rev||!r.h){view="cases";return render(true)}
  opd={c,h:r.h,sel:[],cat:"",q:"",intro:false,review:true,s:opdPlay(c,r.h)};view="opd";render(true);
}
function opdFinish(){
  const{c,s}=opd,end=opdEnd(c,s);
  S.opdrun=null;
  S.opdlog=[...(S.opdlog||[]),{id:c.id,rev:c.rev,end,score:opdFinal(c,s).total,h:opd.h,t:Date.now()}];
  save();opd.review=true;render(true);
}

const opdPool=()=>{const{c,s}=opd;return s.stage===1?c.hx:s.stage===2?c.tests:[]};
function opdList(){
  const{c,s}=opd,q=norm(opd.q.trim()),ws=q.split(/\s+/).filter(Boolean),pool=opdPool();
  const used=s.stage===1?s.hx:s.tests;
  return pool.filter(x=>!used.includes(x.id)&&(ws.length?ws.every(w=>norm(x.label+" "+x.words).includes(w)):opd.cat&&x.cat===opd.cat));
}
function opdPick(){
  const{c,s}=opd,l=opdList(),box=document.getElementById("opditems");if(!box)return;
  box.innerHTML=l.map(x=>`<button class="chip" data-opd="${x.id}" aria-pressed="${opd.sel.includes(x.id)}">${esc(x.label)}</button>`).join("")
    ||(opd.q.trim()?`<p class="sub">その名前では見つかりません。言葉を変えるか、分類から選んでください。</p>`:`<p class="sub">分類を選ぶか、言葉で探してください。</p>`);
  document.querySelectorAll("[data-ocat]").forEach(b=>b.setAttribute("aria-pressed",!opd.q.trim()&&b.dataset.ocat===opd.cat));
  const sel=document.getElementById("opdsel"),pool=opdPool();
  sel.innerHTML=opd.sel.map(i=>{const x=pool.find(y=>y.id===i);return `<button class="chip on" data-opd="${i}" aria-label="${esc(x.label)}を取り消す">${esc(x.label)} ×</button>`}).join("");
  const g=document.getElementById("opdgo");
  g.disabled=!opd.sel.length;
  g.textContent=opd.sel.length?(s.stage===1?`${opd.sel.length}項目を聞く・診る`:`${opd.sel.length}項目を提出する`):"項目を選んでください";
}
function opdGo(){
  const{c,s}=opd;if(!opd.sel.length)return;
  if(s.stage===1)opd.h.hx=[...s.hx,...opd.sel];
  else opd.h.rounds=[...s.rounds,opd.sel];
  opd.sel=[];opd.q="";opd.cat="";opd.s=opdPlay(c,opd.h);opdSave();render(true);
}
function opdNext(){ // 問診を終えて検査へ
  opd.h.hxdone=true;opd.sel=[];opd.q="";opd.cat="";opd.s=opdPlay(opd.c,opd.h);opdSave();render(true);
}
function opdReopen(){ // 検査の段階から問診に戻る
  opd.h.reopened=(opd.h.reopened||0)+1;opd.h.hxdone=false;opd.sel=[];opd.q="";opd.cat="";
  opd.s=opdPlay(opd.c,opd.h);opdSave();render(true);
}
function opdToDx(){opd.h.todx=true;opd.sel=[];opd.q="";opd.cat="";opd.s=opdPlay(opd.c,opd.h);opdSave();render(true)}
function opdSetFr(){ // 大枠を決めて鑑別へ
  if(!opd.fsel||!opd.fsel.length)return;
  opd.h.fr=[...opd.fsel];opd.sel=[];opd.s=opdPlay(opd.c,opd.h);opdSave();render(true);
}
function opdBackFr(){ // 鑑別から大枠に戻る（まだ診断は選んでいないので戻れる）
  opd.fsel=[...(opd.h.fr||[])];opd.h.fr=null;opd.h.frback=(opd.h.frback||0)+1;
  opd.s=opdPlay(opd.c,opd.h);opdSave();render(true);
}
function opdBackTest(){ // 大枠から検査に戻って追加する
  opd.h.todx=false;opd.h.tback=(opd.h.tback||0)+1;opd.sel=[];opd.q="";opd.cat="";
  opd.s=opdPlay(opd.c,opd.h);opdSave();render(true);
}
function opdSetDx(id){opd.h.dx=id;opd.sel=[];opd.s=opdPlay(opd.c,opd.h);opdSave();render(true)}
function opdResetSel(){opd.fsel=[...(opd.h.fr||[])]}
function opdSetTx(){if(!opd.sel.length)return;opd.h.tx=opd.sel;opd.sel=[];opd.s=opdPlay(opd.c,opd.h);opdFinish()}

// ── 所見まとめ ────────────────────────────────────────
// 検査の画像。診療中は画像だけを出し、読み方と出典は振り返りで開く。
// 読み方を先に見せると、自分で読む練習にならない。
function opdFig(m,reveal){
  if(!m)return "";
  return `<figure class="opdfig"><button class="pic" data-ozoom="${esc(m.src)}" aria-label="画像を拡大する">
  <img src="${esc(m.src)}" width="${m.w}" height="${m.h}" alt="${esc(m.alt)}" loading="lazy"></button>
  <figcaption>${esc(m.alt)}<span>タップで拡大</span></figcaption>
  ${reveal?`<div class="read"><h3>画像の読み方</h3><p>${esc(m.read)}</p>
  <p class="sub">${m.credit
    ?`画像：${esc(m.credit)}（<a href="${esc(m.lic)}" target="_blank" rel="noopener">${esc(m.licname)}</a>）。${esc(m.mod)}。<a href="${esc(m.url)}" target="_blank" rel="noopener">出典を開く</a><br>この症例は創作で、画像の患者さんとは別の方です。`
    :esc(m.own)}</p></div>`:""}</figure>`;
}
function opdZoom(src){
  const d=document.createElement("dialog");d.className="zoom";
  d.innerHTML=`<button class="btn ghost" autofocus>閉じる</button><div><img src="${esc(src)}" alt=""></div>`;
  d.addEventListener("close",()=>d.remove());
  d.querySelector("button").onclick=()=>d.close();
  d.querySelector("img").onclick=e=>e.target.classList.toggle("big");
  document.body.append(d);d.showModal();
}
function opdSheet(c,s,open){
  const rows=(ids,key,get)=>ids.map(i=>{const x=opdById(c,key,i);
    return x?`<tr><th>${esc(x.label)}</th><td>${esc(get(x))}${key==="tests"?opdFig(x.img,false):""}</td></tr>`:""}).join("");
  const hx=s.hx.length?`<h3>問診と診察で分かったこと</h3><table class="sheet">${rows(s.hx,"hx",x=>x.text)}</table>`:`<p class="sub">まだ何も聞いていません。</p>`;
  const te=s.rounds.map((r,n)=>`<h3>検査の結果（${n+1}回目）</h3><table class="sheet">${rows(r,"tests",x=>x.result)}</table>`).join("");
  return `<details class="sheet-wrap"${open?" open":""}><summary>これまでに分かったこと（${s.hx.length+s.tests.length}項目）</summary>${hx}${te}</details>`;
}

function opdView(){
  const{c,s}=opd;
  if(opd.intro){
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">症例の一覧に戻る</button></div>
    <h1>${esc(c.title)}</h1><p class="sub">${esc(c.level)}</p>
    <p class="stem">${esc(c.place)}。${esc(c.intro)}</p>
    <h2>進め方</h2><ul>
    <li>まず<strong>問診と診察</strong>を、分類か検索から好きなだけ選びます。</li>
    <li>次に<strong>検査</strong>を選びます。結果を見て、足りなければ何度でも追加できます。</li>
    <li>次に<strong>大枠で捉えます</strong>。得られた所見を束ねて、どこがどう傷んでいるか、なぜ起きていそうかを選びます。<strong>ここで拾えなかった括りの鑑別は、次の画面に出てきません。</strong></li>
    <li>そのあと<strong>診断</strong>を1つ選び、最後に<strong>治療</strong>を選びます。</li>
    <li>急変はしません。時間も進みません。途中で閉じても、続きから再開できます。</li>
    <li>判定は、問診（20）・検査（20）・大枠（15）・診断（20）・治療（25）の合計100点で決まります。<strong>この場面で必要のない検査は点を引きます。</strong></li></ul>
    <button class="btn" id="opdstart">診察を始める</button>`;return;
  }
  if(opd.review)return opdReview();

  const stage=s.stage,
    bar=["問診と診察","検査","大枠","診断","治療"].map((n,i)=>`<span class="step${i+1===stage?" now":i+1<stage?" done":""}">${n}</span>`).join("");

  if(stage===1||stage===2){
    const cats=stage===1?c.hxcats:c.tcats,pool=opdPool(),left=pool.filter(x=>!(stage===1?s.hx:s.tests).includes(x.id)).length;
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
    <div class="steps">${bar}</div>
    <h1>${stage===1?"問診と診察":"検査"}</h1>
    <p class="sub">${stage===1?"聞きたいこと・診たいことを選びます。選んだぶんだけ答えが返ります。":`結果を見て、足りなければ追加できます。これまでに${s.rounds.length}回提出しました。`+(c.tcats.includes("時間を置いて見る")?`<br>「時間を置いて見る」を選ぶと、1点の値ではなく推移が返ります。待つあいだに何が変わるかを考えてから選んでください。`:"")}</p>
    ${opdSheet(c,s,stage===2&&s.rounds.length>0)}
    <h2>選ぶ</h2>
    <label class="sub" for="opdq">言葉で探す</label><input id="opdq" type="search" placeholder="${esc(c.ph)}" value="${esc(opd.q)}" autocomplete="off">
    <div class="cats">${cats.map(n=>`<button class="chip cat" data-ocat="${esc(n)}">${esc(n)}</button>`).join("")}</div>
    <div id="opditems" class="chips"></div>
    <div id="opdsel" class="chips sel"></div>
    <button class="btn" id="opdgo"></button>
    <p class="sub">残り${left}項目</p>
    <div class="row">${stage===1
      ?`<button class="btn ghost" id="opdnext"${s.hx.length?"":" disabled"}>問診と診察を終えて、検査へ</button>`
      :`<button class="btn ghost" id="opdreopen">問診と診察に戻って、聞き直す</button><button class="btn ghost" id="opdtodx"${s.tests.length?"":" disabled"}>検査を終えて、大枠を捉える</button>`}</div>`;
    opdPick();
    return;
  }
  if(stage===3){
    const sel=opd.fsel||(opd.fsel=[]);
    const why=sel.some(i=>opdById(c,"frames",i)?.cat===c.fcats.at(-1));
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
    <div class="steps">${bar}</div><h1>大枠で捉える</h1>
    <p class="sub">集めた所見を束ねます。当てはまると思うものを選んでください（いくつでも）。</p>
    <p class="sub"><strong>ここで選んだ括りから生える鑑別だけが、次の画面に出ます。</strong>外した括りの病気は、検査でその所見を出していても選べません。</p>
    ${opdSheet(c,s,false)}
    ${c.fcats.map(cat=>`<h2>${esc(cat)}</h2><div class="chips">${
      c.frames.filter(x=>x.cat===cat).map(x=>`<button class="chip" data-ofr="${x.id}" aria-pressed="${sel.includes(x.id)}">${esc(x.label)}</button>`).join("")}</div>`).join("")}
    <div class="row"><button class="btn ghost" id="opdbacktest">検査に戻って、追加する</button>
    <button class="btn" id="opdfr"${why?"":" disabled"}>この見立てで鑑別に進む</button></div>
    ${why?"":`<p class="sub">「${esc(c.fcats.at(-1))}」から、少なくとも1つ選んでください。成り立ちを決めないまま病名だけを選ぶことはできません。</p>`}`;
    return;
  }
  if(stage===4){
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
    <div class="steps">${bar}</div><h1>診断</h1>
    <p class="sub">あなたの見立てから挙がる鑑別です。もっとも考えられるものを1つ選びます。選んだあとは変えられません。</p>
    <p class="sub">${s.dxs.length?"見立てを変えたいときは、ひとつ前に戻ってください。":"この見立てからは、鑑別が1つも挙がりません。ひとつ前に戻って見立てを立て直してください。"}</p>
    ${opdSheet(c,s,false)}
    <div class="start">${s.dxs.map(d=>`<button class="opt go" data-odx="${d.id}"><span>${esc(d.label)}</span></button>`).join("")}</div>
    <button class="btn ghost" id="opdbackfr">大枠に戻って、見立てを変える</button>`;
    return;
  }
  // stage 5 治療
  const dx=opdById(c,"dxs",s.dx);
  $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
  <div class="steps">${bar}</div><h1>治療</h1>
  <p class="verdict">あなたの診断：${esc(dx.label)}</p>
  <p class="sub">この診断にもとづいて、今日この場で始めることを選びます（いくつでも）。選び終えると診療は終わり、振り返りに入ります。</p>
  ${opdSheet(c,s,false)}
  ${c.txcats.filter(n=>Object.values(c.txmeta).some(v=>v[0]===n)).map(n=>`<h2>${esc(n)}</h2><div id="tx-${esc(n)}" class="chips">${
    Object.entries(c.txmeta).filter(([,v])=>v[0]===n).map(([id,v])=>`<button class="chip" data-otx="${id}" aria-pressed="false">${esc(v[1])}</button>`).join("")}</div>`).join("")}
  <button class="btn" id="opddone" disabled>この方針で診療を終える</button>`;
}

function opdReview(){
  const{c}=opd,s=opdPlay(c,opd.h),g=opdFinal(c,s),end=g.end,[head,kind]=c.ends[end];
  const ev=list=>list.length?`<span class="ev">${list.map(k=>esc(c.refs[k].name.split("（")[0])).join("、")}</span>`:"";
  const miss=c.hx.filter(x=>x.w>=3&&!s.hx.includes(x.id));
  const got=c.hx.filter(x=>x.w>=4&&s.hx.includes(x.id));
  // 出した検査は、ひとつ残らず評価を返す。黙って点だけ引くと、なぜ引かれたのか分からない。
  // 時間を置く判断は、検査の出し入れとは別に扱う。待つこと自体は外来の基本であり、
  // 問われるのは「待つ間に不可逆な変化が起きるか」を読めたかどうかである。
  const waitsel=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&x.wait);
  const badt=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&x.w<0&&!x.wait);
  // free は「出しても損にならない」検査。採点でも textra から外してあるので、
  // ここで減点として並べると、取られていない点を取られたように見える。別の括りにする。
  const dull=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&!x.core&&!x.wait&&!x.free&&x.w>=0&&x.w<=3);
  const freet=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&!x.core&&!x.wait&&x.free);
  const extra=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&!x.core&&!x.wait&&x.w>=4);
  // 診療中に見た画像。読み方と出典は、ここで初めて開く。
  const shot=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&x.img);
  const keymiss=c.tests.filter(x=>x.core&&!s.tests.includes(x.id));
  const fsel=g.fsel;
  const frkeep=c.frames.filter(x=>x.ok===1&&fsel.includes(x.id)&&x.cat===c.fcats.at(-1));
  const frgot=c.frames.filter(x=>x.ok>0&&fsel.includes(x.id)&&!frkeep.includes(x));
  const frbad=c.frames.filter(x=>x.ok===0&&fsel.includes(x.id));
  const frhid=c.dxs.filter(d=>!d.needs.every(k=>fsel.includes(k)));
  // 挙げたうえで外した括り。これは誤りではなく、外来で踏むべき手順そのものである。
  // 当てはまる括りなのに最後まで選ばなかったもの。なぜそれが当てはまるのかを示す。
  const fdropped=c.frames.filter(x=>x.ok===2&&!fsel.includes(x.id));
  const frkept=frkeep;
  // 同時には成り立たない括りを両方選んでいれば、見立てそのものが自己矛盾している。
  const fclash=(c.fexcl||[]).filter(([x,y])=>fsel.includes(x)&&fsel.includes(y));
  // 当てはまらない括りを残したまま正解に届いた場合、そこを名指しで指摘する。
  // 「両方挙げておけば当たる」という当て方を、覚えさせないため。
  const wide=frbad.length&&s.dx&&opdById(c,"dxs",s.dx)?.ok===2
    ? `正解には届きましたが、${frbad.map(x=>x.label).join("と")}を最後まで外せていません。`
      +`鑑別を並べたまま治療に進むことは、実際には「どちらにも備える」ことにならず、`
      +`免疫抑制を始めてよいかどうかの判断を先送りにします。挙げた括りは、外す根拠をそろえて消すまでが一組です。`
    : "";
  const dx=s.dx?opdById(c,"dxs",s.dx):null;
  const right=c.dxs.find(d=>d.ok===2);
  const tx=s.tx.map(i=>opdById(c,"txs",i)).filter(Boolean);
  // 主たる治療は互いに排他なので、選ばなかったほうを「あわせて行いたかったこと」に出してはいけない。
  // リツキシマブとシクロホスファミドを併用せよ、と読めてしまう。
  const txmiss=c.txs.filter(x=>x.w>=5&&!s.tx.includes(x.id)&&c.txmeta[x.id][0]!=="主たる治療");
  const cap=c.caps||{hx:20,tests:20,fr:15,dx:20,tx:25};
  const row=(n,v,m,note)=>`<tr><th>${n}${note?`<br><span class="sub">${note}</span>`:""}</th><td class="num">${v} / ${m}</td></tr>`;
  $.innerHTML=`<h1>振り返り</h1>
  <p class="verdict ${kind}">${esc(head)}</p>
  <table class="sheet"><tbody>${row("問診と診察",g.hx,cap.hx,`落とせない項目 ${g.hw} / ${c.hxmax} 点ぶん`)}${row("検査",g.tests,cap.tests,`落とせない検査 ${g.tcore} / ${c.tmax} 点ぶん${g.tn?`、不要な検査と出しすぎで ${g.tn} 点`:""}`)}${row("大枠",g.fr,cap.fr,`当てはまる括り ${g.fw} / ${c.fmax} 点ぶん${g.fwrong?`、当てはまらない括り ${g.fwrong}個で −${g.fwrong*(c.fcost||0)}`:""}`)}${row("診断",g.dx,cap.dx,dx?dx.ok===2?"正しい":dx.ok===1?"方向は合っている":"誤り":"選んでいない")}${row("治療",g.tx,cap.tx,g.mains.length!==1?`主たる治療を${g.mains.length?"2つ以上選んだ":"1つも選んでいない"}ので、添えた手がどれだけ揃っていても上限まで`:`${Math.min(g.xw,c.txmax)} / ${c.txmax} 点ぶん${g.xw>c.txmax?`（添えるもので +${g.xw-c.txmax}、上限まで）`:""}${g.k<1?`、診断が${g.ok===1?"的を外した":"誤っていた"}ので ${Math.round(g.k*100)}% まで`:""}`)}
  <tr class="total"><th>合計${g.capped?`<br><span class="sub">結末に合わせて上限をかけています（内訳の合計は${g.raw}）</span>`:""}</th><td class="num">${g.total} / 100</td></tr></tbody></table>
  <p class="sub">検査は${s.rounds.length===1?"1回で":`${s.rounds.length}回に分けて`}提出しました${s.rounds.length>2?"（回数が増えるほど、患者は再診と採血を重ねることになります）":""}。${opd.h.reopened?`検査を出したあとで${opd.h.reopened}回、問診に戻りました。先に聞いておけた内容がないか確かめてください。`:""}</p>

  <h2>この症例の答え</h2>
  <p class="verdict ${dx&&dx.ok===2?"ok":"ng"}">${esc(right.label)}</p>
  <p>${esc(right.why)}</p>
  ${dx&&dx.ok!==2?`<h3>あなたが選んだ「${esc(dx.label)}」について</h3><p>${esc(dx.why)}</p>`:""}

  <h2>大枠の捉え方</h2>
  <p class="sub">ここから下の説明は、この患者に実際にあったことを書いています。あなたが出していない検査の所見も含みます。見ていないものが出てきたら、それは「出していれば見えたもの」です。</p>
  ${frgot.length?`<h3>束ねられたもの</h3><ul>${frgot.map(x=>`<li class="g"><strong>${esc(x.label)}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${fclash.length?`<p class="note">同時には成り立たない括りを、両方選んでいます：${fclash.map(([x,y])=>`「${esc(opdById(c,"frames",x).label)}」と「${esc(opdById(c,"frames",y).label)}」`).join("、")}。どちらかに決めないかぎり、次の一手は決まりません。</p>`:""}
  ${g.frback?`<p class="sub">見立てを${g.frback}回、立て直しました（合計から −${g.backcost}点）。大枠と鑑別の画面には答えの候補が並ぶので、覗いてから戻る形には代償を置いています。</p>`:""}
  ${(c.hxmust||[]).filter(i=>!opd.s.hx.includes(i)).length?`<p class="note">この症例で外せない問診・診察は「${(c.hxmust||[]).filter(i=>!opd.s.hx.includes(i)).map(i=>esc(opdById(c,"hx",i).label)).join("」「")}」でした。
  検査や画像が同じ答えに届くことはあります。それでも、自分の手で確かめていないものは、確かめたことになりません。</p>`:""}
  ${g.fmustmiss.length?`<p class="note">この症例で外せない見立ては「${g.fmustmiss.map(i=>esc(opdById(c,"frames",i).label)).join("」「")}」でした。
  ここを束ねないまま治療に進むと、診断が合っていても患者を帰すことになります。</p>`:""}
  ${fdropped.length?`<h3>挙げられたのに、外した括り</h3>
  <p class="sub">これらは、この患者に当てはまる括りでした。外した理由が言えるかどうかが分かれ目になります。</p>
  <ul>${fdropped.map(x=>`<li class="b"><strong>${esc(x.label)}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${g.fmiss.length?`<h3>束ねられなかったもの</h3><ul>${g.fmiss.map(x=>`<li class="b"><strong>${esc(x.label)}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${frbad.length?`<h3>当てはまらない括りまで広げたもの（−${frbad.length*(c.fcost||0)}点）</h3>
  <p class="sub">鑑別を広く持つことは安全に見えますが、広げたぶんだけ検査と時間と費用がかかります。外来では、挙げた括りを一つずつ外していく作業が診療そのものです。</p>
  <ul>${frbad.map(x=>`<li class="b"><strong>${esc(x.label)}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${frhid.length?`<h3>この見立てからは挙がらなかった鑑別（${frhid.length}個）</h3>
  <p class="sub">これらは、必要な括りを選んでいなかったため、診断の画面に出ていません。検査でその所見を出していても同じです。見立てが、見える鑑別を決めます。</p>
  <ul>${frhid.map(d=>`<li><strong>${esc(d.label)}</strong><br><span class="sub">${d.needs.map(k=>esc(opdById(c,"frames",k).label)).join("、")}を選んでいれば挙がりました。</span></li>`).join("")}</ul>`:""}
  ${frkept.length?`<h3>挙げたうえで外した括り</h3>
  <p class="sub">正解の括りと並べて最後まで残していました。これは誤りではなく、むしろ外来で踏むべき手順です。ただし「両方挙げておけば当たる」で終わらせず、何を根拠に外したのかを言えるかどうかが分かれ目になります。</p>
  <ul>${frkept.map(x=>`<li class="g"><strong>${esc(x.label)}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${wide?`<p class="note">${esc(wide)}</p>`:""}
  ${(c.reason||[]).length?`<h2>討論者はこう絞った</h2>
  <p class="sub">この症例は ${esc((c.refs[c.reasonsrc]||{}).name||"")} に載った症例検討会をもとにしています。壇上の医師が、どの順で何を束ね、どこで何を外したのかを、下に段で並べました。読んだうえで自分の言葉に直したもので、原文ではありません。</p>
  <ol class="reason">${c.reason.map((st,i)=>{
    const pick=(st.frames||[]).filter(k=>(opd.s.fr||[]).includes(k));
    const miss=(st.frames||[]).filter(k=>!(opd.s.fr||[]).includes(k));
    const tdid=(st.tests||[]).filter(k=>(opd.s.tests||[]).includes(k));
    const tnot=(st.tests||[]).filter(k=>!(opd.s.tests||[]).includes(k));
    return `<li><strong>${esc(st.label)}</strong><p>${esc(st.text)}</p>${
      (st.frames||[]).length?`<p class="sub">あなたの見立て：${
        pick.length?`「${pick.map(k=>esc(opdById(c,"frames",k).label)).join("」「")}」を挙げていました`:""}${
        pick.length&&miss.length?"。":""}${
        miss.length?`「${miss.map(k=>esc(opdById(c,"frames",k).label)).join("」「")}」は挙げていません`:""}。</p>`:""}${
      (st.tests||[]).length?`<p class="sub">あなたの選択：${
        tdid.length?`「${tdid.map(k=>esc(opdById(c,"tests",k).label)).join("」「")}」を出していました`:""}${
        tdid.length&&tnot.length?"。":""}${
        tnot.length?`「${tnot.map(k=>esc(opdById(c,"tests",k).label)).join("」「")}」は出していません`:""}。</p>`:""}</li>`;
  }).join("")}</ol>`:""}

  <h2>問診と診察</h2>
  ${got.length?`<h3>押さえられたこと</h3><ul>${got.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${miss.length?`<h3>聞けていないこと</h3><ul>${miss.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}<br><span class="sub">返ってきたはずの答え：${esc(x.text)}</span></li>`).join("")}</ul>`:`<p>重要な項目はすべて押さえられていました。</p>`}

  <h2>検査</h2>
  ${shot.length?`<h3>見た画像</h3>
  <p class="sub">診療中は画像だけを出していました。ここで読み方と出典を開きます。自分がどこを見たか、見落としがなかったかを確かめてください。</p>
  ${shot.map(x=>`<p><strong>${esc(x.label)}</strong></p>${opdFig(x.img,true)}`).join("")}`:""}
  ${keymiss.length?`<h3>出すべきだったもの</h3><ul>${keymiss.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}<br><span class="sub">結果：${esc(x.result)}</span>${opdFig(x.img,true)}</li>`).join("")}</ul>`:`<p>診断に要る検査は出せていました。</p>`}
  ${waitsel.length?`<h3>時間を置いた判断（${waitsel.reduce((n,x)=>n+x.w,0)}点）</h3>
  <p class="sub">多くの検査値は、1点の値より推移のほうが多くを語ります。だから「待って推移を見る」は、外来では正しい手でもあります。分かれ目は、待つ間に取り返しのつかない変化が起きるかどうかです。</p>
  <ul>${waitsel.map(x=>`<li class="${x.w<0?"b":"g"}"><strong>${esc(x.label)}</strong>（${x.w>0?"+":""}${x.w}点）：${esc(x.note)}${ev(x.ev)}<br><span class="sub">返ってきた推移：${esc(x.result)}</span></li>`).join("")}</ul>`:""}
  ${badt.length?`<h3>出すべきでなかったもの（${badt.reduce((n,x)=>n+x.w,0)}点）</h3><ul>${badt.map(x=>`<li class="b"><strong>${esc(x.label)}</strong>（${x.w}点）：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${dull.length?`<h3>誤りではないが、この場面の決め手にはならなかったもの（${-dull.length*(c.tcost||0)}点）</h3>
  <p class="sub">外来では、1つ出すごとに費用と時間と、偽陽性を追いかける手間がかかります。だから「害がないなら出しておく」は、それ自体が判断の甘さになります。</p>
  <ul>${dull.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${freet.length?`<h3>出しても損にならなかった検査（減点していません）</h3><p class="sub">この筋を追うなら調べる価値がある検査、あるいは確かめるだけで新しいことは分からない検査です。出したこと自体は責めません。ただし、なぜ出したのかは言えるようにしておきます。</p><ul>${freet.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${extra.length?`<h3>役に立った補助の検査（費用はかけていません）</h3><p class="sub">落とせない検査ではありませんが、鑑別を外すのに実際に働いた検査です。考えて足した検査に罰は与えていません。</p><ul>${extra.map(x=>`<li class="g"><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}

  <h2>治療</h2>
  ${tx.length?`<ul>${tx.map(x=>`<li class="${x.w>0?"g":"b"}"><strong>${esc(c.txmeta[x.id][1])}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:`<p>治療を選んでいません。</p>`}
  ${txmiss.length?`<h3>あわせて行いたかったこと</h3><ul>${txmiss.map(x=>`<li><strong>${esc(c.txmeta[x.id][1])}</strong>：${esc(x.why)}${ev(x.ev)}</li>`).join("")}</ul>`:""}

  <h2>まとめ</h2>${c.tail.split("\n\n").map(p=>`<p>${esc(p)}</p>`).join("")}
  <h2>出典</h2><ul class="refs">${Object.values(c.refs).map(r=>`<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a><br><span class="sub">${esc(r.check)}</span></li>`).join("")}</ul>
  <div class="row"><button class="btn" id="opdagain">もう一度この症例を診る</button><button class="btn ghost" id="opdhome">症例の一覧に戻る</button></div>`;
}

function opdClick(b){
  const d=b.dataset;
  if(d.opd){const i=opd.sel.indexOf(d.opd);if(i>=0)opd.sel.splice(i,1);else opd.sel.push(d.opd);opdPick();return true}
  if(d.ocat){opd.cat=opd.cat===d.ocat?"":d.ocat;opd.q="";const q=document.getElementById("opdq");if(q)q.value="";opdPick();return true}
  if(d.oc){ckind="opd";opdOpen(d.oc);return true}
  if(d.oback){opdBack(d.oback);return true}
  if(d.ozoom){opdZoom(d.ozoom);return true}
  if(d.ofr){
    opd.fsel=opd.fsel||[];
    const i=opd.fsel.indexOf(d.ofr);if(i>=0)opd.fsel.splice(i,1);else opd.fsel.push(d.ofr);
    b.setAttribute("aria-pressed",i<0);
    render(true);return true;
  }
  if(d.odx){opdSetDx(d.odx);return true}
  if(d.otx){
    const i=opd.sel.indexOf(d.otx);if(i>=0)opd.sel.splice(i,1);else opd.sel.push(d.otx);
    document.querySelectorAll("[data-otx]").forEach(x=>x.setAttribute("aria-pressed",opd.sel.includes(x.dataset.otx)));
    document.getElementById("opddone").disabled=!opd.sel.length;return true;
  }
  const f={opdstart(){opd.intro=false;render(true)},opdgo:opdGo,opdnext:opdNext,opdreopen:opdReopen,opdtodx:opdToDx,opdfr:opdSetFr,opdbackfr:opdBackFr,opdbacktest:opdBackTest,
    opddone:opdSetTx,opdagain(){S.opdrun=null;save();opdOpen(opd.c.id)},
    opdquit(){view="cases";render(true)},opdhome(){view="cases";render(true)}}[b.id];
  if(!f)return false;f();return true;
}
document.addEventListener("input",e=>{if(e.target.id==="opdq"){opd.q=e.target.value;opdPick()}});
