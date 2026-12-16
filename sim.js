"use strict";
// 症例シミュレーション。経過は「指示の履歴」から毎回計算し直すので、途中で閉じても続きから再開できる（乱数は使わない）
const MAXSEL=4,SIMCAT=["問診","身体診察","検査","処置","薬と輸血","連絡"];
let C=[],sim=null;
const clock=(c,t)=>{const a=(c.clock+t)%1440;return `${String(Math.floor(a/60)).padStart(2,"0")}:${String(a%60).padStart(2,"0")}`};
const cap=(x,a,b)=>Math.min(b,Math.max(a,x));
// 検索用に、全角・半角、カタカナ・ひらがな、大文字・小文字の違いをなくす
const norm=s=>s.normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96)).replace(/[・（）()]/g,"");

// 症例ごとの経過。vol=循環血液量(mL) hbg=全身のHb(g) 出血、輸液、輸血で1分ごとに変わる
const RULES={"sim-001":{
  init:()=>({vol:3200,hbg:262,lac:4.6,plt:7.2,fib:168}),
  vit(s){
    const f=s.f,hb=s.hbg/s.vol*100,nad=f.nad?12:0,vp=f.vp?5:0,drop=s.t<(f.drop||0)?(f.nad?6:16):0,bb=f.bb?10:0;
    const sbp=Math.round(cap(125-.03*(4500-s.vol)+nad+vp-drop-bb-Math.max(0,6-hb)*15,30,150));
    const hr=Math.round(cap(80+(4500-s.vol)*.035+Math.max(0,7-hb)*5+(f.reb&&!f.stop?4:0)-(f.bb?18:0),72,158));
    const sp=Math.round(cap((f.tube?f.asp?94:99:f.asp?84:f.reb?92:96)+(f.o2&&!f.tube?4:0)-(s.vol<2600?4:0),70,99));
    const gcs=f.tube?"鎮静中":sbp<62||hb<5.3?"E1V2M4":f.reb||sbp<74||hb<6?"E3V4M6":"E4V4M6";
    return{sbp,dbp:Math.round(sbp*.58),hr,sp,rr:f.tube?16:f.asp?34:26,gcs,hb};
  },
  warm(s){const v=this.vit(s);return v.sbp>=95&&v.hb>=6.5&&s.vol>=3500},
  minute(s,log){
    const f=s.f,v=this.vit(s);
    let b=f.stop?0:18*cap(v.sbp/86,.6,1.3);
    if(f.oct&&s.t>=f.oct+8||f.vp&&s.t>=f.vp+8)b*=.6;
    if(f.sb)b*=.1;if(s.vol>4300)b*=1.4;
    s.hbg-=s.hbg*b/s.vol;s.vol-=b;
    if(f.stop&&s.vol<3900)s.vol+=8; // 止血後は組織から水分が戻る
    if(s.t===24&&!f.stop&&!f.sb){const n=f.oct||f.vp?180:320;s.hbg-=s.hbg*n/s.vol;s.vol-=n;f.reb=s.t;log("再び大量の赤い血を吐いた。"+(f.tube?"気道はチューブで守られている。":"うとうとして、呼びかけへの反応が鈍くなった。"),"turn")}
    const w=this.vit(s);
    s.lac+=(cap((4500-s.vol)*.0035+Math.max(0,6.5-w.hb)*4+(w.sbp<72?2:0),1.3,15)-s.lac)/22;
    if(f.tube&&f.drop&&s.t<f.drop)f.tb=Math.min(f.tb??999,w.sbp);
    if(s.t===f.drop&&!s.end)log("導入薬の影響が弱まってきた。");
    if(!f.low&&w.sbp<72){f.low=s.t;log(f.mon?"アラームが鳴った。血圧が下がり続けている。":"冷や汗が増え、脈が触れにくくなった。","turn")}
    if(w.sbp>=80)f.low=0;
    if(!f.ane&&w.hb<5.8){f.ane=s.t;log("顔色が真っ白になり、心電図のST部分が下がってきた。","turn")}
    if(f.sb&&!f.sbw&&s.t>=f.sb+60){f.sbw=1;log("看護師「圧迫を始めて1時間です。次の止血はどうしますか」")}
    if(s.vol<2250||w.sbp<45||w.hb<4.8)return"arrest";
    if(s.t>=240)return"timeout";
  },
  // 実行できないときの返事
  block(s,id){
    const f=s.f,v=this.vit(s);
    if(id==="rbc_x"&&s.seen.xmatch==null)return"交差適合試験が済んだ血液は、まだない。";
    if(["cryst","alb","rbc_o","rbc_x"].includes(id)&&s.inf.filter(i=>i.id===id&&i.to>s.t).length>1)return"前に頼んだ分が、まだ入り終わっていない。";
    if(id==="bb"&&(f.tube||f.reb))return"意識が悪く、内服できない。";
    if(id==="sb"&&f.stop)return"出血は止まっている。";
    if(["egd","evl","eis","clip","hse"].includes(id)){
      if(f.stop)return"出血は止まっている。";
      if(!f.call)return"内視鏡チームを呼んでいない。";
      if(s.t<f.call+20)return`内視鏡チームは到着前。あと${f.call+20-s.t}分ほどかかる。`;
      if(v.sbp<(id==="egd"?80:70)||!(f.cryst||f.alb||f.rbc))return"内視鏡医「この循環のままでは危険です。先に立て直しましょう」";
    }
    if(id==="icu"&&!f.stop)return"集中治療医「出血が続いています。止血を優先しましょう」";
    return"";
  },
  // 始めた時点の変化と一言
  start(s,id,log){
    const f=s.f,v=this.vit(s);
    if(id==="tube"){f.ta=v.sbp;f.unsafe=v.sbp<90&&!f.nad&&!s.begin.rbc_o&&!s.begin.rbc_x;if(f.unsafe)log("看護師「循環の支えがまだ十分ではありませんが、挿管の準備をします」")}
    if((id==="rbc_o"||id==="rbc_x")&&f.stop){if(s.hbk>=8&&this.warm(s)&&v.sbp>=100&&v.hr<110&&!f.nad)f.over??=s.hbk;else f.more??=s.t}
    if(id==="tube"&&f.nad&&s.t-f.nad<=1)log("昇圧薬が始まるのを待って、導入に移った。");
    if(id==="egd")f.egbp=v.sbp;
    if(id==="ct_abd")f.ctbp=v.sbp;
    if(id==="egd"&&f.sb){f.sb=0;log("バルーンをしぼめて抜き、内視鏡に備えた。")}
  },
  // 処置が終わった時点の変化
  done(s,id,log){
    const f=s.f,v=this.vit(s),inf=(ml,hb,min,wait=0)=>s.inf.push({id,ml:ml/min,hb:hb/min,from:s.t+wait,to:s.t+wait+min});
    if(["mon","o2","oct","vp","nad","bb","sb"].includes(id)&&!f[id])f[id]=s.t||1;
    if(id==="cryst"){inf(250,0,10);f.cryst=(f.cryst||0)+500}
    if(id==="alb"){inf(450,0,15);f.alb=(f.alb||0)+500}
    if(id==="rbc_o"||id==="rbc_x"){inf(300,56,10,id==="rbc_o"?8:0);f.rbc=(f.rbc||0)+2}
    if(id==="ffp")inf(480,0,20,25);
    if(id==="call_gi")f.call=s.t;
    if(id==="tube"){f.tube=s.t;f.drop=s.t+8;const w=this.vit(s);f.tb=w.sbp;if(f.unsafe&&v.sbp<72){log("導入の直後に血圧が測れなくなった。","turn");return"arrest"}if(v.sbp-w.sbp>10)log("導入の直後から血圧が下がった。","turn")}
    if(id==="egd"){if(f.tube){f.scope=s.t;s.pause=true}else{f.asp=s.t;s.undo=true;log("内視鏡の途中で大量に吐血し、血液を誤嚥した。SpO₂が急に下がり、内視鏡を中断した。","turn")}}
    if(id==="evl"||id==="eis"){f.stop=s.t;log("出血が止まった。","good")}
    if(id==="icu")return this.rest(s).length?"shock":"icu";
  },
  // 1分ごとの輸液・輸血。届いた時刻と終わった時刻を記録に残す
  infuse(s,log){
    const N={rbc_o:"O型赤血球",rbc_x:"同型の赤血球",ffp:"新鮮凍結血漿"};
    for(const i of s.inf)if(s.t>i.from&&s.t<=i.to){
      if(s.t===i.from+1){s.begin[i.id]??=s.t;if(i.id==="rbc_o"||i.id==="ffp")log(`${N[i.id]}が届き、投与を始めた。`)}
      const k=s.vol/(s.vol+i.ml);s.plt*=k;s.fib=i.id==="ffp"?(s.fib*s.vol+200*i.ml)/(s.vol+i.ml):s.fib*k;
      s.vol+=i.ml;s.hbg+=i.hb;if(s.t===i.to&&N[i.id])log(`${N[i.id]}を入れ終えた。`)}
  },
  text(s,x){
    const f=s.f,v=this.vit(s),n=(a,d=1)=>a.toFixed(d),w=this.warm(s),limb=w?"手足は温かく、脈はしっかり触れる。毛細血管再充満時間は2秒。":v.sbp<72?"手足は冷たく、脈はかろうじて触れる。毛細血管再充満時間は5秒以上。":"手足は冷たく湿り、脈は弱く速い。毛細血管再充満時間は4秒。";
    return({
      abc:()=>(f.tube?"気管チューブで換気できている。":f.asp?"呼吸が荒く、口から血液があふれる。":f.reb?"呼びかけにうなずくが、口の中に血液がたまっている。":"発語はある。口の中に赤い血が残る。")+limb,
      neuro:()=>f.tube?"鎮静中のため評価できない。瞳孔は左右とも3 mmで、対光反射がある。":`GCSは${v.gcs}。瞳孔は左右差なく、麻痺はない。${f.reb?"手を背屈させると、羽ばたくように揺れる。":"日付を言い間違え、手を背屈させるとわずかに揺れる。"}`,
      chest:()=>f.asp?"右肺に粗い断続性副雑音を聴く。心雑音はない。":f.tube?"人工呼吸の換気音は左右差なく聴こえる。副雑音と心雑音はない。":"呼吸は速いが、左右差や副雑音はない。心雑音もない。",
      lab:()=>`Hb ${n(v.hb)} g/dL、血小板 ${n(s.plt)}万/μL、PT-INR ${n(1.6*Math.pow(168/s.fib,.5))}、フィブリノゲン ${Math.round(s.fib)} mg/dL。BUN 38 mg/dL、Cr ${n(1+Math.max(0,s.t-30)*.002)} mg/dL、Na 134、K 4.1 mEq/L。総ビリルビン 2.8 mg/dL、AST 96、ALT 41 U/L、γ-GT 310 U/L、Alb 2.6 g/dL。`,
      gas:()=>`${f.tube?"人工呼吸中の動脈血":"動脈血"}。pH ${n(7.45-s.lac*.02,2)}、乳酸 ${n(s.lac)} mmol/L、Hb ${n(v.hb)} g/dL、イオン化Ca ${n(cap(1.14-(f.rbc||0)*.035+(s.n.ca||0)*.12,.8,1.25),2)} mmol/L。`,
      us:()=>`下大静脈は${s.vol<3500?"細く、呼吸でつぶれる":"径が保たれている"}。左室の収縮は良好で、心嚢液はない。肝臓の表面は凹凸があり、脾臓は大きい。腹水を少量認める。`,
      cxr:()=>(f.asp?"右下肺に新しい浸潤影がある。":"肺野に異常はない。縦隔気腫や胸水もない。")+(f.tube?"チューブの先端は気管分岐部の3 cm上にある。":""),
      egd:()=>f.tube?"食道下部に太く連なった静脈瘤があり、1か所から血液が噴き出している。胃と十二指腸に潰瘍はない。":"視野が血液で満たされ、出血源を確認できなかった。",
      wait:()=>`手足は${w?"温かくなってきた":"冷たく湿っている"}。${f.stop?"新たな吐血はない。":f.sb?"口からの出血は少ない。":"口から血液が少しずつ出ている。"}${f.tube?"":`GCSは${v.gcs}。`}`
    })[x]()
  },
  // 上級医のヒントを出す条件。trueなら済んでいる
  ok(s,k){const f=s.f,d=s.did,v=this.vit(s);return({mon:f.mon,iv:d.iv!=null,asp:!f.asp||f.tube,vol:f.cryst||f.alb||f.rbc,rbc:f.rbc,call:f.call,stop:f.stop||!f.scope||v.sbp<70,low:v.sbp>=80,airway:f.tube||!f.reb,
    cause:["hx_alc","ex_skin","ex_abd","us","ct_abd"].some(i=>s.seen[i]!=null),vaso:f.oct||f.vp,abx:d.abx!=null,xmatch:d.xmatch!=null,egd:f.stop||f.scope||!f.call||s.t<f.call+20,end:!f.stop})[k]},
  // 入室時に残った問題
  rest(s){const v=this.vit(s),o=[];if(v.sbp<90)o.push(`収縮期血圧が${v.sbp} mmHgと低い`);if(v.hr>130)o.push(`脈拍が${v.hr}/分と速い`);if(v.hb<7)o.push(`Hbが${v.hb.toFixed(1)} g/dLと低い`);return o},
  // 結末に響いたこと
  why(s){
    const f=s.f,o=s.end==="shock"?this.rest(s):[];if(s.end==="icu")return o;
    if(!s.begin.rbc_o&&!s.begin.rbc_x)o.push("赤血球の輸血が体に入らなかった");
    if(f.asp)o.push("気道を守る前に内視鏡を行い、血液を誤嚥した");
    if(f.unsafe)o.push("循環を支える前に挿管し、血圧がさらに下がった");
    if(s.end!=="shock"&&!f.call)o.push("内視鏡チームを呼ばなかった");
    else if(s.end!=="shock"&&!f.scope)o.push("出血源の確認まで進めなかった");
    return o},
  // 入室できたが、まだ支えが要るときの一言
  tail(s){const f=s.f;return s.end==="icu"&&(f.nad||!this.warm(s))?`${f.nad?"昇圧薬で血圧を支えている。":""}${this.warm(s)?"":"手足はまだ冷たい。"}入室後も、輸血の要否と再出血の評価を続ける。`:""},
  more(s,c){const o=[],f=s.f,v=this.vit(s),add=(g,k,a,b,t=null)=>{const[l,n,ev]=c.notes[k];o.push([g,l,n.replace("{a}",a).replace("{b}",b),ev,t])};
    if(f.unsafe)add("bad","unsafe",f.ta,s.end==="arrest"&&f.tube===s.t?"測定できない値":f.tb??f.ta,s.first.tube);
    if((f.cryst||0)>=2000)add("bad","fluid",f.cryst);
    if(f.over)add("bad","over",f.over.toFixed(1));else if(f.more!=null)add("mix","more","","",f.more);else if(f.stop&&v.hb>10)add("mix","high",v.hb.toFixed(1));
    const t=s.first?.ct_abd;if(t!=null)add(...(f.stop&&t>=f.stop?["ok","ct_ok"]:f.ctbp<90?["bad","ct_bad"]:["mix","ct_mix"]),"","",t);
    return o},
}};

function simNew(c){const r=RULES[c.id];return{t:0,f:{},first:{},did:{},seen:{},begin:{},n:{},inf:[],pend:[],log:[],trace:[],help:0,end:null,...r.init()}}
const simBusy=(s,id)=>s.pend.find(p=>p.x.id===id&&p.k!=="res");
const simEnd=p=>p.at+(p.k==="go"?p.x.min:0);
// 同時に選んだ処置は並行して進む。前提の処置（静脈路など）はその後に、solo同士は1つずつ順番に始める
function plan(c,s,ids){
  const it=ids.map(i=>c.items.find(x=>x.id===i)),at={};
  const go=x=>{if(at[x.id]!=null)return at[x.id];at[x.id]=0;let d=0;
    for(const n of[...(x.needs||[]),...(x.after||[])])if(s.did[n]==null){const p=it.find(y=>y.id===n),q=simBusy(s,n);if(p)d=Math.max(d,go(p)+p.min);else if(q)d=Math.max(d,simEnd(q)-s.t)}
    return at[x.id]=d};
  it.forEach(go);
  let free=Math.max(0,...s.pend.filter(p=>p.x.solo&&p.k!=="res").map(p=>simEnd(p)-s.t));
  for(const x of it.filter(x=>x.solo).sort((a,b)=>(b.id==="tube")-(a.id==="tube"))){at[x.id]=Math.max(at[x.id],free);free=at[x.id]+x.min}
  return{it,at,dur:Math.max(...it.map(x=>at[x.id]+x.min))};
}
function simStep(c,s,ids){
  if(s.end)return;
  const r=RULES[c.id],log=(text,kind="",id)=>s.log.push({t:s.t,text,kind,id}),n0=s.log.length;
  if(ids[0]==="help"){s.help++;const h=c.hints.find(h=>!r.ok(s,h[0]));log("上級医「"+(h?s.hint===h[0]?h[2]:h[1]:"今は効果を待つ時間だね。変化を見ながら、次に備えよう。")+"」","help");s.hint=h?.[0];ids=[]}
  else s.hint=null;
  // 出血点が見えたら、待機中の処置より止血を優先する
  if(ids.some(i=>c.items.find(x=>x.id===i).show))s.pend=s.pend.filter(p=>{const out=p.k==="go"&&p.x.solo&&!p.x.show;if(out)log(`${p.x.label}は取りやめ、止血を優先した。`);return!out});
  s.pause=false;
  const p=ids.length?plan(c,s,ids):{it:[],at:{},dur:1};
  for(const x of p.it)s.pend.push({at:s.t+p.at[x.id],x,k:"go"});
  const name=id=>c.items.find(y=>y.id===id).label;
  const why0=x=>{const miss=(x.needs||[]).find(n=>s.did[n]==null);return miss?`先に「${name(miss)}」が必要。`:x.show&&!s.f[x.show]?"今は行えない。":r.block(s,x.id)};
  // 断られた処置には1分しかかからない
  const fin=s.t+(p.it.length?Math.max(...p.it.map(x=>p.at[x.id]+(p.at[x.id]===0&&why0(x)?1:x.min))):p.dur);let stop=null;
  // 同じ時刻では「終わった処置」を先に片づけてから、次の処置を始める
  const next=()=>{for(const k of["done","res","go"]){const i=s.pend.findIndex(q=>q.k===k&&q.at<=s.t);if(i>=0)return s.pend.splice(i,1)[0]}};
  const run=()=>{let q;while(!stop&&!s.pause&&(q=next())){const x=q.x;
    if(q.k==="go"){const why=why0(x);
      if(why){log(`${x.label}：できなかった。${why}`,"no",x.id);continue}
      s.first[x.id]??=s.t;r.start(s,x.id,log);s.pend.push({at:s.t+x.min,x,k:"done"})}
    else if(q.k==="done"){
      s.did[x.id]??=s.t;s.n[x.id]=(s.n[x.id]||0)+1;
      const text=x.text[0]==="@"?r.text(s,x.text.slice(1)):x.text;
      if(x.delay){log(`${x.label}：提出した。結果は約${x.delay}分後。`,"",x.id);s.pend.push({at:s.t+x.delay,x,k:"res",text,from:s.t,hb:/^(lab|gas)$/.test(x.id)?r.vit(s).hb:null})}
      else{s.seen[x.id]??=s.t;log(`${x.label}：${text}`,"res",x.id)}
      stop=r.done(s,x.id,log);if(s.undo){s.undo=false;delete s.did[x.id];delete s.first[x.id]}}
    else{s.seen[x.id]??=s.t;if(q.hb)s.hbk=q.hb;log(`${x.label}の結果（${clock(c,q.from)}採取）：${q.text}`,"res",x.id)}
  }};
  const mark=()=>s.trace.push([s.t,r.vit(s).sbp]);
  if(!s.trace.length)mark();
  run();
  while(!stop&&s.t<fin){
    s.t++;r.infuse(s,log);
    stop=r.minute(s,log);if(!stop)run();mark();
    // 急変したときと出血点が見えたときは、続いている処置はそのままに、次の指示を選べるようにする
    if(s.pause||s.log.slice(n0).some(l=>l.kind==="turn"))break;
  }
  if(stop){s.end=stop;s.pend=[];if(stop==="arrest")log("脈が触れなくなった。心停止。","turn")}
}
const simPlay=(c,hist)=>{const s=simNew(c);for(const h of hist)simStep(c,s,h);return s};
const simCase=id=>C.find(c=>c.id===id);
const END={icu:["出血を止め、集中治療室へ入室","ok"],shock:["止血したが、ショックが残ったまま入室","mid"],arrest:["心停止となった","ng"],timeout:["止血に至らないまま4時間が経過","ng"]};

// ---- 画面 ----
// 症例の一覧。先入観を与えないよう、年齢と性別だけを見せる
function simHome(){$.innerHTML=`<h1>症例シミュレーション</h1><p class="sub">症例を開くと、状況が分かります。</p><div class="start">${C.map(c=>{const n=(S.simlog||[]).filter(x=>x.id===c.id).length,t=S.simrun?.id===c.id?"途中から続ける":n?`${n}回診療済み`:"";return `<button class="opt go" data-sim="${c.id}"><span>${esc(c.who)}${t?`<span class="sub">${t}</span>`:""}</span></button>`}).join("")}</div>`}
function simOpen(id){
  const c=simCase(id);if(!c)return;const r=S.simrun;
  const ok=r&&r.id===id&&r.rev===c.rev&&Array.isArray(r.hist)&&r.hist.every(h=>Array.isArray(h)&&h.length&&h.every(i=>i==="help"||c.items.some(x=>x.id===i)));
  sim={c,hist:ok?r.hist:[],sel:[],cat:"",q:"",from:ok?simPlay(c,r.hist.slice(0,-1)).log.length:0,intro:!ok,review:false};
  sim.s=simPlay(c,sim.hist);view="sim";render(true);
}
function simSave(){S.simrun={id:sim.c.id,rev:sim.c.rev,hist:sim.hist};save()}
function simGo(ids){
  if(!ids.length||sim.s.end)return;
  sim.from=sim.s.log.length;sim.hist.push(ids);simStep(sim.c,sim.s,ids);sim.sel=[];sim.q="";sim.cat="";
  if(sim.s.end){S.simrun=null;S.simlog=[...(S.simlog||[]),{id:sim.c.id,rev:sim.c.rev,end:sim.s.end,min:sim.s.t,help:sim.s.help,hist:sim.hist,t:Date.now()}];save()}else simSave();
  render(true);
}
function simList(){
  const {c,s}=sim,q=norm(sim.q.trim()),ws=q.split(/\s+/).filter(Boolean);
  return c.items.filter(x=>(!x.show||s.f[x.show])&&(ws.length?ws.every(w=>norm(x.label+" "+x.words).includes(w)):sim.cat&&x.cat===sim.cat));
}
function simPick(){
  const {c,s}=sim,l=simList(),p=sim.sel.length?plan(c,s,sim.sel):null,done=x=>simBusy(s,x.id)?"実施中":!x.again&&s.did[x.id]!=null?"実施済み":"";
  document.getElementById("simitems").innerHTML=l.map(x=>`<button class="chip" data-do="${x.id}" aria-pressed="${sim.sel.includes(x.id)}" ${done(x)?"disabled":""}>${esc(x.label)}<small>${done(x)||x.min+"分"}</small></button>`).join("")||(sim.q.trim()?`<p class="sub">今は選べない処置か、別の名前で登録されています。言葉を変えるか、分類から選んでください。</p>`:"");
  document.querySelectorAll("[data-cat]").forEach(b=>b.setAttribute("aria-pressed",!sim.q.trim()&&b.dataset.cat===sim.cat));
  document.getElementById("simsel").innerHTML=sim.sel.map(i=>`<button class="chip on" data-do="${i}" aria-label="${esc(c.items.find(x=>x.id===i).label)}を取り消す">${esc(c.items.find(x=>x.id===i).label)} ×</button>`).join("");
  const g=document.getElementById("simgo");g.disabled=!p;g.textContent=p?`指示を出す（${p.dur}分進む）`:"指示を選んでください";
}
const simLine=(c,l)=>`<li class="${l.kind}"><time>${clock(c,l.t)}</time><span>${esc(l.text)}</span></li>`;
function simView(){
  const {c,s}=sim;if(sim.review)return simReview();
  if(sim.intro){$.innerHTML=`<div class="top"><button class="link" id="simquit">症例一覧に戻る</button></div><h1>${esc(c.title)}</h1><p class="sub">${esc(c.level)}・${esc(c.about)}</p>
    <p class="stem" style="margin-top:16px">${esc(c.place)} ${clock(c,0)}。${esc(c.intro)}</p><h2>進め方</h2><ul><li>分類か検索から、聞くこと・調べること・行うことを選びます。</li><li>指示を出すと症例内の時間が進みます。同時に${MAXSEL}つまで頼めて、最も長いものの分だけ進みます。</li><li>急変や大事な発見があると、そこで時間が止まり、次の指示を選べます。始めた処置は続きます。</li><li>途中で正誤は出ません。終わってから振り返ります。</li><li>迷ったら「上級医に相談」を使えます。1分かかり、振り返りに残ります。</li></ul>
    <p class="sub">学習用の架空の症例です。経過と数値は計算によるもので、実際の患者さんの経過を予測するものではありません。</p><button class="btn start" id="simstart">診療を始める</button>`;return}
  const v=RULES[c.id].vit(s),m=s.f.mon,now=s.log.slice(sim.from),old=s.log.slice(0,sim.from),busy=s.pend.filter(p=>p.k!=="res"),wait=s.pend.filter(p=>p.k==="res");
  const cell=(l,x,bad)=>`<div class="${m&&bad?"bad":""}"><small>${l}</small><b>${m?x:"--"}</b></div>`;
  $.innerHTML=`<div class="simtop"><div class="top"><button class="link" id="simquit">中断する</button><b class="clock">${clock(c,s.t)}</b></div>
   <div class="vit">${cell("血圧",s.end==="arrest"?"0":`${v.sbp}/${v.dbp}`,v.sbp<90)}${cell("脈拍",s.end==="arrest"?"0":v.hr,v.hr>120)}${cell("SpO₂",s.end==="arrest"?"--":v.sp+"%",v.sp<92)}${cell("呼吸",s.end==="arrest"?"0":v.rr,v.rr>30)}</div></div>
   ${s.log.length?`<section role="status"><ol class="simlog now">${now.map(l=>simLine(c,l)).join("")}</ol></section>`:`<p class="stem">${esc(c.intro)}</p><p class="ask">何から始めますか？</p>`}
   ${busy.length?`<p class="sub">進行中・順番待ち：${busy.map(p=>`${esc(p.x.label)}（${clock(c,simEnd(p))}ごろまで）`).join("、")}</p>`:""}
   ${wait.length?`<p class="sub">結果待ち：${wait.map(p=>`${esc(p.x.label)}（${clock(c,p.at)}ごろ）`).join("、")}</p>`:""}
   ${s.end?`<p class="verdict ${END[s.end][1]}">${END[s.end][0]}</p>`:`<h2>次の指示</h2><label class="sub" for="simq">言葉で探す</label><input id="simq" type="search" autocomplete="off" placeholder="血圧、飲酒、輸血" value="${esc(sim.q)}"><div class="chips cats">${SIMCAT.map(k=>`<button class="chip" data-cat="${k}" aria-pressed="false">${k}</button>`).join("")}</div><div class="chips" id="simitems"></div><p class="sub" id="simmsg" role="alert"></p><button class="btn ghost" id="simhelp">上級医に相談（1分）</button>`}
   ${s.log.length?`<details class="paper hist"><summary>患者情報とこれまでの記録</summary><div class="src"><p style="padding-top:12px">${esc(c.intro)}</p><ol class="simlog">${old.slice().reverse().map(l=>simLine(c,l)).join("")}</ol></div></details>`:""}
   <div class="bar"><div>${s.end?`<button class="btn" id="simrev">振り返りへ進む</button>`:`<div class="chips" id="simsel"></div><button class="btn" id="simgo" disabled>指示を選んでください</button>`}</div></div>`;
  if(!s.end)simPick();
}
function simJudge(){
  const {c,s}=sim,g={ok:[],late:[],miss:[],bad:[],mix:[]},at=s.first,f=s.f;
  for(const k of c.checks){
    const ts=k.ids.map(i=>k.seen===2?s.begin[i]:k.seen?s.seen[i]:at[i]).filter(t=>t!=null),t=ts.length?Math.min(...ts):null;
    let late=k.by!=null&&t>k.by,x={...k,t};
    if(t!=null&&k.key==="airway"&&f.asp)late=true;
    if(t!=null&&(k.key==="abx"||k.key==="vaso")&&f.scope&&t>=f.scope){late=true;x.label+="（内視鏡のあとになった）"}
    if(t!=null&&k.key==="egd"&&f.egbp<90){late=true;x.label+="（循環の支えが不十分）"}
    if(t!=null&&k.key==="airway"&&f.unsafe)x.label+="（時期は「危険だったこと」を参照）";
    if(t==null&&k.key==="egd"&&f.asp)x.label+="（誤嚥のため中断）";
    if(t==null){if(k.key==="stop"&&!s.f.scope)continue;g.miss.push(x)}else(late?g.late:g.ok).push(x);
  }
  const ex=(o,a)=>Object.entries(o).forEach(([i,[label,note,ev]])=>{if(at[i]!=null&&!(i==="cv"&&f.stop&&at[i]>=f.stop))a.push({label,note,ev,t:at[i]})});
  ex(c.extra.ok,g.ok);ex(c.extra.bad,g.bad);ex(c.extra.mix,g.mix);
  for(const[k,label,note,ev,t]of RULES[c.id].more(s,c))g[k].push({label,note,ev,t});
  return g;
}
function simChart(){
  const {c,s}=sim,T=Math.max(10,s.t),W=340,H=150,x=t=>34+t/T*(W-44),y=v=>12+(150-v)/120*(H-40),tr=s.trace.filter(p=>p[1]>=30);
  const marks=s.log.filter(l=>l.kind==="turn"||l.kind==="good");
  return `<svg class="simchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="収縮期血圧の推移。開始時${s.trace[0][1]}、終了時${s.trace.at(-1)[1]} mmHg">${[60,90,120].map(v=>`<line x1="34" x2="${W-10}" y1="${y(v)}" y2="${y(v)}"/><text x="28" y="${y(v)+4}" text-anchor="end">${v}</text>`).join("")}<polyline points="${tr.map(p=>x(p[0]).toFixed(1)+","+y(p[1]).toFixed(1)).join(" ")}"/>${marks.map(l=>`<circle class="${l.kind}" cx="${x(l.t).toFixed(1)}" cy="${y(s.trace.find(p=>p[0]===l.t)?.[1]??60).toFixed(1)}" r="4.5"/>`).join("")}<text x="34" y="${H-6}">${clock(c,0)}</text><text x="${W-10}" y="${H-6}" text-anchor="end">${clock(c,s.t)}</text></svg>`;
}
function simReview(){
  const {c,s}=sim,g=simJudge(),used=new Set,turn=s.log.filter(l=>l.kind==="turn"||l.kind==="good");
  const row=x=>{(x.ev||[]).forEach(e=>used.add(e));return `<details class="paper"><summary><span>${esc(x.label)}<span class="sub">${x.t!=null?`${x.seen?x.seen===2?"投与開始":"判明":"開始"} ${clock(c,x.t)}${x.by!=null?`（目安 ${clock(c,x.by)}まで）`:""}`:x.by!=null?`目安 ${clock(c,x.by)}まで`:""}</span></span></summary><div class="src"><p style="padding-top:12px">${esc(x.note)}</p>${x.ev?.length?`<p class="sub">根拠：${x.ev.map(e=>esc(c.refs[e].name)).join("、")}</p>`:""}${x.q&&byId[x.q]?`<button class="link" data-rel="${x.q}">関連問題を解く：${esc(byId[x.q].title)}</button>`:""}</div></details>`};
  const sec=(k,h,none)=>g[k].length?`<h2 class="h-${k}">${h}（${g[k].length}）</h2>${g[k].map(row).join("")}`:none?`<h2>${h}</h2><p class="sub">${none}</p>`:"";
  const body=sec("ok","できたこと","今回はありません。")+sec("late","遅れたこと・不十分だったこと")+sec("miss","抜けたこと")+sec("bad","不要・危険だったこと")+sec("mix","判断が分かれること");
  const v=RULES[c.id].vit(s),why=RULES[c.id].why(s),rel=c.related.filter(i=>byId[i]);
  $.innerHTML=`<div class="top"><button class="link" id="simhome">症例一覧に戻る</button></div><h1>${esc(c.title)}</h1><p class="verdict ${END[s.end][1]}">${END[s.end][0]}</p>
   <p class="sub">経過 ${s.t}分・上級医への相談 ${s.help}回${s.end==="arrest"?"":`・終了時 血圧${v.sbp}/${v.dbp} mmHg、Hb ${v.hb.toFixed(1)} g/dL`}</p>
   ${RULES[c.id].tail(s)?`<p>${esc(RULES[c.id].tail(s))}</p>`:""}
   ${why.length?`<h2>結末に響いたこと</h2><ul>${why.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
   <h2>診断</h2><p>${esc(c.dx)}</p><div class="point">${esc(c.pearl)}</div>
   <h2>収縮期血圧の推移</h2>${simChart()}
   ${turn.length?`<h2>経過の分かれ目</h2><ol class="simlog">${turn.map(l=>simLine(c,l)).join("")}</ol>`:""}
   ${body}<p class="sub">時刻の目安は、この症例の経過に合わせて決めたものです。ガイドラインが定めた数値ではありません。</p>
   <h2>${s.f.stop?"止血のあとに考えること":"止血できた場合に考えること"}</h2><p>${esc(c.after)}</p>
   <h2>関連する問題</h2><button class="btn" data-rel="all">${rel.length}問をまとめて解く</button><div style="margin-top:8px">${rel.map(i=>`<button class="opt go" data-rel="${i}"><span>${esc(byId[i].title)}<span class="sub">${!S.card[i]?"未回答":S.card[i].ok?"前回は正解":"前回は不正解"}</span></span></button>`).join("")}</div>
   <h2>根拠</h2>${Object.entries(c.refs).filter(([k])=>used.has(k)).map(([,r])=>`<div class="src"><h4>${esc(r.name)}${r.name.includes(r.year)?"":`（${r.year}）`}</h4><p>${esc(r.text)}</p><p class="check">${CHECK[r.check]}</p>${link(r.url)}</div>`).join("")}<div class="latest">${esc(c.latest)}</div>
   <details class="paper"><summary>すべての記録</summary><div class="src"><ol class="simlog" style="padding-top:12px">${s.log.map(l=>simLine(c,l)).join("")}</ol></div></details>
   <p class="check">${c.verified?`検証日 ${esc(c.verified.date)}・3つのレベル（研修医・専門医・教授）のAIが診療して確認済み`:"検証中の症例です"}</p>
   <button class="btn ghost" id="simagain">最初からやり直す</button>`;
}
// 症例から関連問題へ。解いていた演習は取っておき、終わったら戻す
function simRel(id){
  const ids=id==="all"?sim.c.related.filter(i=>byId[i]):[id],old=S.session;
  S.session={ids,i:0,ok:0,done:0,sim:sim.c.id,prev:old?.sim?old.prev||null:old||null};save();openQ();
}
function simBack(id){ // 直近の診療の振り返りを開く
  const c=simCase(id),r=(S.simlog||[]).filter(x=>x.id===id).at(-1);
  if(!c||!r||r.rev!==c.rev||!Array.isArray(r.hist)){view="cases";return render(true)}
  sim={c,hist:r.hist,sel:[],cat:"",q:"",from:0,intro:false,review:true,s:simPlay(c,r.hist)};view="sim";render(true);
}
function simClick(b){
  const d=b.dataset;
  if(d.sim)simOpen(d.sim);
  else if(d.back)simBack(d.back);
  else if(d.rel)simRel(d.rel);
  else if(d.cat){sim.cat=sim.cat===d.cat?"":d.cat;sim.q="";document.getElementById("simq").value="";simPick()}
  else if(d.do){const i=sim.sel.indexOf(d.do),m=document.getElementById("simmsg");m.textContent="";if(i>=0)sim.sel.splice(i,1);else if(sim.sel.length>=MAXSEL)m.textContent=`同時に頼めるのは${MAXSEL}つまでです。`;else sim.sel.push(d.do);simPick()}
  else{const f={simstart(){sim.intro=false;render(true)},simgo(){simGo(sim.sel)},simhelp(){simGo(["help"])},simrev(){sim.review=true;render(true)},simagain(){S.simrun=null;save();simOpen(sim.c.id)},simquit(){view="cases";render(true)},simhome(){view="cases";render(true)}}[b.id];if(!f)return false;f()}
  return true;
}
document.addEventListener("input",e=>{if(e.target.id==="simq"){sim.q=e.target.value;simPick()}});
