"use strict";
// 外来・新患シミュレーション。時間は進まない。履歴から毎回計算し直すので、途中で閉じても続きから再開できる。
// 段階: 1 問診と診察 → 2 検査（何度でも追加できる）→ 3 診断 → 4 治療 → 振り返り
let O=[],opd=null;

const opdCase=id=>O.find(c=>c.id===id);
const opdById=(c,k,id)=>c[k].find(x=>x.id===id);

// 履歴から今の状態を作る。hist={hx:[ids], rounds:[[ids],...], dx:id, tx:[ids]}
function opdPlay(c,h){
  const s={hx:h.hx||[],rounds:h.rounds||[],dx:h.dx||null,tx:h.tx||[]};
  s.tests=s.rounds.flat();
  // 鑑別にない診断IDでは治療に進ませない（進むと診断を選び直せなくなる）
  if(s.dx&&!opdById(c,"dxs",s.dx))s.dx=null;
  s.stage=s.dx?4:h.todx?3:(s.tests.length||h.hxdone)?2:1;
  if(h.hxdone)s.hxdone=true;
  return s;
}
function opdScore(c,s){
  const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0);
  // 点になるのは、振り返りで「落としてはいけない」と挙げる項目だけ。
  // 枝葉の項目をいくつ足しても、重要項目の欠落は埋められない。
  const hw=sum(s.hx,i=>{const x=opdById(c,"hx",i);return x&&x.w>=3?x.w:0});
  // 検査は「落としてはいけないもの」で満点が決まる。それ以外の役に立つ検査は上限つきの加点。
  // さらに、必須でない検査には1つあたりの費用をかける。でないと「地雷以外を全部出す」が最適になる。
  const tcore=sum(s.tests,i=>{const x=opdById(c,"tests",i);return x&&x.core?x.w:0});
  const tbon=Math.min(c.tbonus||0,sum(s.tests,i=>{const x=opdById(c,"tests",i);return x&&!x.core&&x.w>0?x.w:0}));
  const textra=s.tests.filter(i=>{const x=opdById(c,"tests",i);return x&&!x.core}).length;
  const tp=tcore+tbon;
  const tn=sum(s.tests,i=>Math.min(0,opdById(c,"tests",i)?.w||0))-textra*(c.tcost||0);
  const dx=s.dx?opdById(c,"dxs",s.dx):null;
  // 主たる治療は互いに排他である。1つも選ばなければ寛解導入をしていないし、
  // 2つ以上選べば、互いに矛盾する方針を同時に指示したことになる。どちらも治療として成立しない。
  const mains=s.tx.filter(i=>c.txmeta[i]&&c.txmeta[i][0]==="主たる治療");
  // 「危ない」と判定するのは、患者が害を受けうる選択だけ。
  // 不要なだけの選択（この患者での血漿交換など）は点を引くにとどめる。
  const bad=s.tx.filter(i=>(opdById(c,"txs",i)?.w||0)<=-5);
  const xw=sum(s.tx,i=>opdById(c,"txs",i)?.w||0);
  // 免疫抑制を始める前に外しておくべきもの。これを欠いたまま始めるのは、治療の手順として危ない。
  const safety=["bcx","viral","igra","chem"].filter(i=>!s.tests.includes(i));
  const pt=(v,max)=>Math.max(0,Math.min(25,Math.round(v/max*25)));
  // 誤った診断のもとで選んだ治療は、中身が正しくても満点にはしない。
  // ただし専門科に送る・感染を防ぐといった手は、診断が外れていても価値が残るので0にはしない。
  const k=dx?(dx.ok===2?1:dx.ok===1?0.7:0.25):0;
  const a=pt(hw,c.hxmax),b=pt(tp+tn,c.tmax),d=dx?dx.ok===2?25:dx.ok===1?12:0:0;
  // 寛解導入がない、または主たる治療を2つ以上選んだ経過は、添え物がどれだけ揃っていても治療としては立たない。
  const e=mains.length===1?Math.round(pt(xw,c.txmax)*k):Math.min(4,Math.round(pt(xw,c.txmax)*k));
  return{hx:a,tests:b,dx:d,tx:e,total:a+b+d+e,hw,tp,tn,tcore,tbon,textra,xw,k,
         mains,bad,safety,ok:dx?dx.ok:null};
}
function opdEnd(c,s){
  const g=opdScore(c,s);
  if(g.ok===null||g.ok===0)return "miss";
  // 診断が合っていても、治療の組み立て方しだいでは最上位どころか「危ない」側に置く。
  // 寛解導入を欠く／矛盾する方針を同時に指示する／適応のない治療を混ぜる、はいずれも患者が害を受ける。
  if(g.mains.length===0)return "notreat";
  if(g.mains.length>1||g.bad.length)return "danger";
  // 免疫抑制を始める前の確認を飛ばした経過は、たとえ点が高くても最上位にしない。
  if(g.safety.length)return "unsafe";
  const clean=g.tn===0;
  if(g.ok===1)return g.total>=75?"near_ok":"near";
  return g.total>=85&&clean?"best":"good";
}

// ── 画面 ──────────────────────────────────────────────
function opdOpen(id){
  const c=opdCase(id);if(!c)return;const r=S.opdrun;
  const ok=r&&r.id===id&&r.rev===c.rev&&r.h&&typeof r.h==="object";
  opd={c,h:ok?r.h:{hx:[],rounds:[],dx:null,tx:[],hxdone:false},sel:[],cat:"",q:"",intro:!ok,review:false};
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
  S.opdlog=[...(S.opdlog||[]),{id:c.id,rev:c.rev,end,score:opdScore(c,s).total,h:opd.h,t:Date.now()}];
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
function opdSetDx(id){opd.h.dx=id;opd.sel=[];opd.s=opdPlay(opd.c,opd.h);opdSave();render(true)}
function opdSetTx(){if(!opd.sel.length)return;opd.h.tx=opd.sel;opd.sel=[];opd.s=opdPlay(opd.c,opd.h);opdFinish()}

// ── 所見まとめ ────────────────────────────────────────
function opdSheet(c,s,open){
  const rows=(ids,key,get)=>ids.map(i=>{const x=opdById(c,key,i);return x?`<tr><th>${esc(x.label)}</th><td>${esc(get(x))}</td></tr>`:""}).join("");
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
    <li>そのあと<strong>診断</strong>を1つ選び、最後に<strong>治療</strong>を選びます。</li>
    <li>急変はしません。時間も進みません。途中で閉じても、続きから再開できます。</li>
    <li>判定は、問診・検査・診断・治療の4つの点数の合計（各25点、計100点）で決まります。<strong>この場面で必要のない検査は点を引きます。</strong></li></ul>
    <button class="btn" id="opdstart">診察を始める</button>`;return;
  }
  if(opd.review)return opdReview();

  const stage=s.stage,
    bar=["問診と診察","検査","診断","治療"].map((n,i)=>`<span class="step${i+1===stage?" now":i+1<stage?" done":""}">${n}</span>`).join("");

  if(stage===1||stage===2){
    const cats=stage===1?c.hxcats:c.tcats,pool=opdPool(),left=pool.filter(x=>!(stage===1?s.hx:s.tests).includes(x.id)).length;
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
    <div class="steps">${bar}</div>
    <h1>${stage===1?"問診と診察":"検査"}</h1>
    <p class="sub">${stage===1?"聞きたいこと・診たいことを選びます。選んだぶんだけ答えが返ります。":`結果を見て、足りなければ追加できます。これまでに${s.rounds.length}回提出しました。`}</p>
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
      :`<button class="btn ghost" id="opdreopen">問診と診察に戻って、聞き直す</button><button class="btn ghost" id="opdtodx"${s.tests.length?"":" disabled"}>検査を終えて、診断へ</button>`}</div>`;
    opdPick();
    return;
  }
  if(stage===3){
    $.innerHTML=`<div class="top"><button class="link" id="opdquit">中断する</button></div>
    <div class="steps">${bar}</div><h1>診断</h1>
    <p class="sub">もっとも考えられるものを1つ選びます。選んだあとは変えられません。</p>
    ${opdSheet(c,s,false)}
    <div class="start">${c.dxs.map(d=>`<button class="opt go" data-odx="${d.id}"><span>${esc(d.label)}</span></button>`).join("")}</div>`;
    return;
  }
  // stage 4 治療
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
  const{c}=opd,s=opdPlay(c,opd.h),g=opdScore(c,s),end=opdEnd(c,s),[head,kind]=c.ends[end];
  const ev=list=>list.length?`<span class="ev">${list.map(k=>esc(c.refs[k].name.split("（")[0])).join("、")}</span>`:"";
  const miss=c.hx.filter(x=>x.w>=3&&!s.hx.includes(x.id));
  const got=c.hx.filter(x=>x.w>=4&&s.hx.includes(x.id));
  const bad=s.tests.map(i=>opdById(c,"tests",i)).filter(x=>x&&x.w<0);
  const keymiss=c.tests.filter(x=>x.core&&!s.tests.includes(x.id));
  const dx=s.dx?opdById(c,"dxs",s.dx):null;
  const right=c.dxs.find(d=>d.ok===2);
  const tx=s.tx.map(i=>opdById(c,"txs",i)).filter(Boolean);
  // 主たる治療は互いに排他なので、選ばなかったほうを「あわせて行いたかったこと」に出してはいけない。
  // リツキシマブとシクロホスファミドを併用せよ、と読めてしまう。
  const txmiss=c.txs.filter(x=>x.w>=5&&!s.tx.includes(x.id)&&c.txmeta[x.id][0]!=="主たる治療");
  const row=(n,v,note)=>`<tr><th>${n}${note?`<br><span class="sub">${note}</span>`:""}</th><td class="num">${v} / 25</td></tr>`;
  $.innerHTML=`<h1>振り返り</h1>
  <p class="verdict ${kind}">${esc(head)}</p>
  <table class="sheet"><tbody>${row("問診と診察",g.hx,`落とせない項目 ${g.hw} / ${c.hxmax} 点ぶん`)}${row("検査",g.tests,`落とせない検査 ${g.tcore} / ${c.tmax} 点ぶん${g.tbon?`、ほかに +${g.tbon}`:""}${g.tn?`、不要な検査と出しすぎで ${g.tn} 点`:""}`)}${row("診断",g.dx,dx?dx.ok===2?"正しい":dx.ok===1?"方向は合っている":"誤り":"選んでいない")}${row("治療",g.tx,`${g.xw} / ${c.txmax} 点ぶん${g.k<1?`、診断が${g.ok===1?"的を外した":"誤っていた"}ので ${Math.round(g.k*100)}% まで`:""}`)}
  <tr class="total"><th>合計</th><td class="num">${g.total} / 100</td></tr></tbody></table>
  <p class="sub">検査は${s.rounds.length}回に分けて提出しました${s.rounds.length>2?"（回数が増えるほど、患者は再診と採血を重ねることになります）":""}。${opd.h.reopened?`検査を出したあとで${opd.h.reopened}回、問診に戻りました。先に聞いておけた内容がないか確かめてください。`:""}</p>

  <h2>この症例の答え</h2>
  <p class="verdict ${dx&&dx.ok===2?"ok":"ng"}">${esc(right.label)}</p>
  <p>${esc(right.why)}</p>
  ${dx&&dx.ok!==2?`<h3>あなたが選んだ「${esc(dx.label)}」について</h3><p>${esc(dx.why)}</p>`:""}

  <h2>問診と診察</h2>
  ${got.length?`<h3>押さえられたこと</h3><ul>${got.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}
  ${miss.length?`<h3>聞けていないこと</h3><ul>${miss.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}<br><span class="sub">返ってきたはずの答え：${esc(x.text)}</span></li>`).join("")}</ul>`:`<p>重要な項目はすべて押さえられていました。</p>`}

  <h2>検査</h2>
  ${keymiss.length?`<h3>出すべきだったもの</h3><ul>${keymiss.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}<br><span class="sub">結果：${esc(x.result)}</span></li>`).join("")}</ul>`:`<p>診断に要る検査は出せていました。</p>`}
  ${bad.length?`<h3>この場面では出さなくてよかったもの（${g.tn}点）</h3><ul>${bad.map(x=>`<li><strong>${esc(x.label)}</strong>：${esc(x.note)}${ev(x.ev)}</li>`).join("")}</ul>`:""}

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
  if(d.odx){opdSetDx(d.odx);return true}
  if(d.otx){
    const i=opd.sel.indexOf(d.otx);if(i>=0)opd.sel.splice(i,1);else opd.sel.push(d.otx);
    document.querySelectorAll("[data-otx]").forEach(x=>x.setAttribute("aria-pressed",opd.sel.includes(x.dataset.otx)));
    document.getElementById("opddone").disabled=!opd.sel.length;return true;
  }
  const f={opdstart(){opd.intro=false;render(true)},opdgo:opdGo,opdnext:opdNext,opdreopen:opdReopen,opdtodx:opdToDx,
    opddone:opdSetTx,opdagain(){S.opdrun=null;save();opdOpen(opd.c.id)},
    opdquit(){view="cases";render(true)},opdhome(){view="cases";render(true)}}[b.id];
  if(!f)return false;f();return true;
}
document.addEventListener("input",e=>{if(e.target.id==="opdq"){opd.q=e.target.value;opdPick()}});
