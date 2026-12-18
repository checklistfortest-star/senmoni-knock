"use strict";
// 症例シミュレーション。経過は「指示の履歴」から毎回計算し直すので、途中で閉じても続きから再開できる（乱数は使わない）
const MAXSEL=4;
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
    if(id==="icu"&&!f.stop)return`集中治療医「出血が続いています（収縮期血圧 ${v.sbp} mmHg）。止血を優先しましょう」`;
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
  sum(s){const v=this.vit(s);return `終了時 血圧${v.sbp}/${v.dbp} mmHg、Hb ${v.hb.toFixed(1)} g/dL`},
  afterh:s=>s.f.stop?"止血のあとに考えること":"止血できた場合に考えること",
  mark(s,k,x){const f=s.f;
    if(x.t==null)return k.key==="stop"&&!f.scope?"skip":(k.key==="egd"&&f.asp&&(x.label+="（誤嚥のため中断）"),"");
    if(k.key==="airway"){if(f.unsafe)x.label+="（時期は「危険だったこと」を参照）";return f.asp?"late":""}
    if((k.key==="abx"||k.key==="vaso")&&f.scope&&x.t>=f.scope){x.label+="（内視鏡のあとになった）";return"late"}
    if(k.key==="egd"&&f.egbp<90){x.label+="（循環の支えが不十分）";return"late"}
    return""},
  skip:(s,id)=>id==="cv"&&s.f.stop&&s.first[id]>=s.f.stop,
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
}
,"sim-002":{
  init:()=>({m:58,vol:3719,ad:0,sw:10,bo:[],lac:1.4}),
  // β遮断薬を内服しており、アドレナリンの効きが落ちている。グルカゴンでいくらか戻る
  eff(s){return s.ad*(s.f.gluc!=null&&s.t>=s.f.gluc+5?.85:.45)},
  vit(s){
    const f=s.f,a=this.eff(s);
    const vq=s.vol>4900?4900+(s.vol-4900)*.25:s.vol;
    const sbp=Math.round(cap(125-(4800-vq)*.026-s.m*.36+a*.62+(f.nad?11:0)+(f.legs&&!f.up?5:0)-(f.up?20:0),20,200));
    const hr=Math.round(cap(86+s.m*.40+a*.30-15+(f.up?6:0)+(f.ivb!=null&&s.t-f.ivb<=3?60:0),45,180));
    const sp=Math.round(cap(97-s.m*.55*.22-s.sw*.16-((f.fl||0)>=3000?5:(f.fl||0)>=2000?2:0)+(f.o2?5:0)+(f.tube?7:0),45,99));
    const rr=f.tube?14:Math.round(cap(20+s.m*.16+s.sw*.06,12,40));
    const gcs=f.tube?"鎮静中":sbp<55||sp<70?"E1V2M4":sbp<70||sp<82?"E3V4M5":"E4V5M6";
    return{sbp,dbp:Math.round(sbp*.56),hr,sp,rr,gcs};
  },
  warm(s){const v=this.vit(s);return v.sbp>=100&&s.m<25},
  calm(s){const v=this.vit(s);return s.m<20&&v.sbp>=100&&s.sw<18&&!s.f.tube},
  // 病棟に戻すには、あと何が足りないか
  yet(s){const v=this.vit(s),o=[];
    if(v.sbp<100)o.push(`収縮期血圧が${v.sbp} mmHg`);
    if(s.m>=20)o.push("膨疹と喘鳴が残っている");
    if(s.sw>=18)o.push("のどの腫れが残っている");
    if(s.f.tube)o.push("気管チューブが入っている");
    return o.length?o:["まだ変化が落ち着いていません"]},
  minute(s,log){
    const f=s.f,b4=this.vit(s);
    for(const b of s.bo)if(s.t>b.from&&s.t<=b.to)s.ad+=b.per;
    s.ad*=.955;
    const a=this.eff(s);
    if(!f.stop&&s.t<24)s.m+=3.6;
    if(!f.stop&&s.t===24)log("点滴のボトルが空になり、自然に落ちきった。")                      // 原因が入り続けるかぎり症状は強くなる
    s.m=cap(s.m-((f.epi==null?.18:1.1)+a*.08),0,100);
    s.vol-=s.m*.40*(1-Math.min(.55,a*.012));          // 血管から水がもれる
    s.sw=cap(s.sw+(s.m>42?s.m/42:-1.5),0,100);        // のどの腫れ
    const v=this.vit(s);
    s.lac+=(cap(1.0+(110-v.sbp)*.035+s.m*.02,.8,12)-s.lac)/18;
    if(!f.worse&&s.m>=80){f.worse=s.t;log("全身がさらに赤くなり、息を吸うときに高い音が聞こえ始めた。","turn")}
    if(!f.swell&&s.sw>=55){f.swell=s.t;log("声がかすれ、のどの奥が腫れてきた。","turn")}
    if(f.up&&!f.sitev&&v.sbp<78){f.sitev=s.t;f.sa=b4.sbp;f.sb=v.sbp;log("上体を起こした直後、意識が遠のいて脈が触れにくくなった。","turn")}
    if(!f.better&&s.m<25&&s.t>3){f.better=s.t;log("膨疹が薄くなり、息苦しさが和らいできた。","good")}
    if(v.sbp<42||v.sp<62)return"arrest";
    if(s.sw>86&&!f.tube){log("のどが塞がり、息ができなくなった。","turn");return"arrest"}
    if(s.t>=120)return"timeout";
  },
  block(s,id){
    const f=s.f,v=this.vit(s);
    if(id==="obs"&&!this.calm(s))return`看護師「まだ落ち着いていません。${this.yet(s).join("、")}。このまま病棟で見るのは不安です」`;
    if(id==="obs"&&f.vt)return"循環器内科「心室期外収縮が連発しています。心電図が落ち着くまで、病棟には戻せません」";
    if(id==="icu"&&v.sbp<60)return`集中治療医「収縮期血圧が${v.sbp} mmHgでは、移動に耐えられません。先に立て直しましょう」`;
    if(id==="epi_drip"&&s.f.epi==null)return"看護師「まず筋肉内注射で反応を見ませんか」";
    if(["cryst","epi_drip","gluc","anti_h","steroid","nad"].includes(id)&&s.inf.some(i=>i.id===id&&i.to>s.t))return"前に頼んだ分が、まだ入り終わっていない。";
    if(id==="tube"&&f.tube)return"すでに挿管されている。";
    return"";
  },
  start(s,id,log){
    const f=s.f,v=this.vit(s);
    if(id==="epi_im"){s.bo.push({from:s.t,to:s.t+8,per:8.2});f.epi??=s.t;f.epiim??=s.t;s.n.epi=(s.n.epi||0)+1}
    if(id==="epi_im03"){s.bo.push({from:s.t,to:s.t+8,per:4.9});f.epi??=s.t;f.epiim??=s.t;s.n.epi=(s.n.epi||0)+1}
    if(id==="epi_sc"){s.bo.push({from:s.t+2,to:s.t+12,per:2.6});f.epi??=s.t;s.n.epi=(s.n.epi||0)+1}
    if(id==="epi_iv_bolus"){s.ad+=85;f.ivb??=s.t;f.vt=1;s.lac+=2.0;log("アドレナリン1 mgを静脈内に投与した直後、血圧が急に上がり、多源性の心室期外収縮が連発した。","turn")}
    if(id==="epi_drip"){f.drip??=s.t;s.bo.push({from:s.t+3,to:s.t+110,per:2.4})}
    if(id==="gluc")f.gluc??=s.t;
    if(id==="sit"){f.up=s.t||1;f.legs=0;log("上体を起こした。","")}
    if(id==="supine"){f.legs=s.t||1;f.up=0}
    if(id==="tube"){f.tsw=s.sw;if(s.sw>=55)log("のどの腫れが強く、声門が見えにくい。最も経験のある医師に交代した。","")}
    if((id==="anti_h"||id==="steroid")&&f.h2nd==null){f.h2nd=s.t;f.h2id=id}
  },
  done(s,id,log){
    const f=s.f,inf=(ml,min,wait=0)=>s.inf.push({id,ml:ml/min,from:s.t+wait,to:s.t+wait+min});
    for(const k of["mon","o2","nad","stop_drug","suction"])if(id===k&&f[k]==null)f[k]=s.t||1;
    if(id==="stop_drug")f.stop=s.t||1;
    if(id==="newline"||id==="keep_line")f.iv=s.t||1;
    if(id==="cryst"){inf(500,8);f.fl=(f.fl||0)+500}
    if(id==="tube"){f.tube=s.t||1;s.vol-=250;if(this.vit(s).sbp<80)log("鎮静と陽圧換気で、血圧がさらに下がった。","turn")}
    if(id==="obs")return s.f.epi==null?"icu":"obs";
    if(id==="icu"){const f=s.f,v=this.vit(s),settled=this.calm(s)||(f.tube&&f.tsw>=28&&s.m<20&&v.sbp>=100);
      return settled&&!f.vt&&f.epiim!=null&&f.epiim<=6?"icu_ok":"icu"}
  },
  infuse(s,log){for(const i of s.inf)if(s.t>i.from&&s.t<=i.to)s.vol+=i.ml},
  text(s,x){
    const f=s.f,v=this.vit(s),hot=s.m>=55,mid=s.m>=28;
    return({
      abc:()=>(f.tube?"気管チューブで換気できている。":s.sw>=45?"息を吸うときに高い音が混じり、肩で息をしている。":v.sp<90||s.m>=70?"呼吸が速く浅く、短い言葉しか話せない。":"呼吸は速いが、話はできる。")+
        (hot?`顔と首が赤く、皮膚が熱い。手足も温かいが、脈は弱い。${v.hr<100?"血圧の低さのわりに、脈は速くない。":"脈は速い。"}`:mid?"顔の赤みは残るが、先ほどより落ち着いている。":"皮膚の赤みは引き、脈は触れやすくなった。"),
      skin:()=>hot?"胸、背中、腹に、地図のように広がる膨疹がある。全体が赤く、かきむしった跡がある。":
        mid?"膨疹は残っているが、色が薄くなってきた。":"膨疹はほとんど消え、うっすらと赤みが残る程度である。",
      oral:()=>s.sw>=55?"口唇と舌が腫れ、のどの奥が狭い。声がかすれ、つばを飲み込みにくいと言う。":
        s.sw>=28?"口唇が腫れぼったく、のどに違和感があると言う。声はかすれていない。":"口唇と舌の腫れはなく、のどの奥もよく見える。",
      chest:()=>(s.m>=45?"両方の肺で、息を吐くときに笛のような音が聞こえる。":"呼吸音に左右差はなく、笛のような音も聞こえない。")+
        (f.tube?"人工呼吸の換気音は左右差なく入る。":"")+(f.ivb?"心音は速く、脈が飛ぶ。":"心雑音はない。"),
      neuro:()=>f.tube?"鎮静中のため評価できない。瞳孔は左右とも3 mmで、対光反射がある。":`GCSは${v.gcs}。麻痺はない。${v.sbp<80?"ぼんやりして、受け答えが遅い。":"受け答えははっきりしている。"}`,
      gas:()=>`${f.tube?"人工呼吸中の動脈血":"動脈血"}。pH ${(7.44-s.lac*.022).toFixed(2)}、PaCO₂ ${Math.round(cap(40-s.m*.12+(f.tube?4:0),26,52))} mmHg、乳酸 ${s.lac.toFixed(1)} mmol/L、Hb 12.8 g/dL、K 4.0 mEq/L。`,
      ecg:()=>f.ivb?"洞性頻脈に、多源性の心室期外収縮が頻発している。ST部分の明らかな上昇はない。":
        `心房細動。心拍数は${v.hr}/分で、${v.hr>110?"速い":"落ち着いている"}。虚血を疑うST変化はなく、QTcは428 msである。`,
      cxr:()=>`右下肺に、入院時からの肺炎の陰影が残る。${(f.fl||0)>=3000?"両側の肺門部にうっ血が出てきている。":"新しい浸潤影、気胸、肺水腫はない。"}${f.tube?"チューブの先端は気管分岐部の4 cm上にある。":""}`,
      us:()=>`下大静脈は${s.vol<3700?"細く、呼吸でつぶれる":"径が保たれている"}。左室はよく動き、右室の拡大と心嚢液はない。${(f.fl||0)>=3000?"肺にBラインが増えている。":"肺にBラインは目立たない。"}`,
      tube:()=>`気管挿管を終え、人工呼吸を始めた。チューブの位置を呼気CO₂で確認した。${f.tsw>=55?"のどの腫れが強く、難しい挿管だった。":""}`,
      wait:()=>`${hot?"膨疹は広がったままで、息苦しさが続く。":mid?"膨疹の色が薄くなってきた。":"膨疹はほとんど消えた。"}${s.sw>=55?"声のかすれが続いている。":""}${f.tube?"":`意識は${v.gcs}。`}`
    })[x]()
  },
  // 上級医のヒントを出す条件。trueなら済んでいる
  ok(s,k){const f=s.f,d=s.did,v=this.vit(s);return({
    stop:f.stop!=null, help:d.call_rrt!=null, mon:f.mon!=null,
    look:s.seen.ex_skin!=null||s.seen.ex_oral!=null,
    epi:f.epi!=null, pos:f.legs!=null&&!f.up, o2:f.o2!=null||f.tube,
    iv:f.iv!=null, fluid:f.fl>0,
    again:(s.n.epi||0)>=2||s.m<30,
    bb:f.gluc!=null||f.drip!=null||s.m<30||f.epi==null||s.did.hx_drug==null,
    air:f.tube||s.sw<45,
    tryp:d.tryptase!=null||s.t>180,
    end:!this.calm(s)})[k]},
  sum(s){const v=this.vit(s),f=s.f;return `アドレナリン筋注まで ${f.epiim==null?"（行わなかった）":f.epiim+"分"}・終了時 血圧${v.sbp}/${v.dbp} mmHg、SpO₂ ${v.sp}%、脈拍 ${v.hr}/分`},
  afterh:()=>"落ち着いたあとに考えること",
  mark(s,k,x){const f=s.f;
    if(k.key==="iv"&&x.t!=null&&s.did.newline==null)x.label+="（今のルートの輸液セットを交換して使った）";
    if(k.key==="o2"&&x.t!=null&&s.did.o2==null)x.label+="（挿管による）";
    if(k.key==="pos"&&x.t!=null&&f.sitev){x.label+="（そのあとに座らせた）";return"late"}
    return""},
  // 入室時や終了時に残った問題
  rest(s){const v=this.vit(s),o=[];
    if(v.sbp<90)o.push(`収縮期血圧が${v.sbp} mmHgと低い`);
    if(v.sp<92)o.push(`SpO₂が${v.sp}%と低い`);
    if(s.m>=30)o.push("膨疹と喘鳴が残っている");
    if(s.sw>=30)o.push("のどの腫れが残っている");
    return o},
  why(s){
    const f=s.f,fine=s.end==="obs"||s.end==="icu_ok",o=fine?[]:this.rest(s);
    if(fine){if(f.sitev)o.push("血圧が低いまま上体を起こした");if(f.stop==null)o.push("原因と思われる点滴を止めなかった");return o}
    if(f.epiim==null)o.push(f.epi!=null||f.ivb!=null?"アドレナリンを筋肉内注射しなかった":"アドレナリンを使わなかった");
    else if(f.epiim>6)o.push(`アドレナリンの筋注までに${f.epiim}分かかった`);
    if(f.stop==null)o.push("原因と思われる点滴を止めなかった");
    if(f.sitev)o.push("血圧が低いまま上体を起こした");
    if(f.ivb!=null)o.push("アドレナリン1 mgを静脈内に投与した");
    if(s.sw>86&&!f.tube)o.push("のどの腫れが進む前に気道を確保できなかった");
    if(!f.fl)o.push("急速輸液を行わなかった");
    return o},
  tail(s){const f=s.f;return s.end==="icu"||s.end==="icu_ok"?`${f.drip!=null||f.nad!=null?"薬で血圧を支えている。":""}入室後も、二相性反応に備えて観察を続ける。`:
    (s.end==="obs"||s.end==="icu_ok")&&(s.n.epi||0)>=2?"アドレナリンを複数回要した。二相性反応の危険因子にあたるため、観察を長めにとる。":""},
  more(s,c){const o=[],f=s.f,N=id=>c.items.find(x=>x.id===id).label,
    add=(g,k,a="",b="",t=null)=>{const[l,n,ev]=c.notes[k];o.push([g,l,n.replace("{a}",a).replace("{b}",b),ev,t])};
    if(f.epiim==null&&f.epi==null&&f.ivb==null)add("bad","none");
    else if(f.epiim!=null&&f.epiim>6)add("bad","slow",f.epiim,"",f.epiim);
    if(f.h2nd!=null&&(f.epiim==null||f.h2nd<f.epiim))add("bad","second",N(f.h2id),f.epiim==null?"":f.epiim-f.h2nd,f.h2nd);
    if(f.sitev)add("bad","sitdrop",f.sa,f.sb,s.first.sit);
    if((f.fl||0)>=2500)add("bad","fluidover",f.fl);
    if(f.gluc!=null)add(f.epiim!=null&&f.gluc>f.epiim?"ok":"mix",f.epiim!=null&&f.gluc>f.epiim?"glucok":"glucno","","",f.gluc);
    if(f.drip!=null)add((s.n.epi||0)>=2?"ok":"mix",(s.n.epi||0)>=2?"dripok":"dripno","","",f.drip);
    if(f.tube)add(f.tsw>=55?"mix":f.tsw>=28?"ok":"mix",f.tsw>=55?"tubelate":f.tsw>=28?"tubeok":"tubeearly","","",f.tube);
    else if(s.end!=="arrest")add("ok","tubeno");
    return o},
},
"sim-003":{
  // isch=腸管虚血の進み具合（0〜100、60で腹膜刺激症状）、vol=循環血液量、lac=乳酸
  init:()=>({isch:35,vol:3660,lac:2.6,fl:0}),
  vit(s){
    const f=s.f,i=s.isch;
    const vq=s.vol>3900?3900+(s.vol-3900)*.28:s.vol;
    const sbp=Math.round(cap(128-(4200-vq)*.030-i*.42+(f.nad?12:0),20,175));
    const hr=Math.round(cap(92+i*.35+(4200-s.vol)*.004,50,175));
    const sp=Math.round(cap(99-i*.05-((f.fl||0)>=2500?4:0)+(f.o2?2:0),60,99));
    const rr=Math.round(cap(18+i*.12+s.lac*.8,12,40));
    const gcs=sbp<55?"E1V2M4":sbp<72?"E3V4M5":"E4V5M6";
    const temp=(36.4+i*.028).toFixed(1);
    return{sbp,dbp:Math.round(sbp*.55),hr,sp,rr,gcs,temp};
  },
  warm(s){const v=this.vit(s);return v.sbp>=100&&s.isch<55},
  minute(s,log){
    const f=s.f;
    if(!f.reperf)s.isch=cap(s.isch+.55+(f.nad?.2:0)+((f.fl||0)>=2500?.15:0),0,100);
    s.vol-=1.2+s.isch*.14;
    if(!f.over&&(f.fl||0)>=2500){f.over=s.t;log("輸液が入るにつれ、お腹の張りが強くなってきた。","turn")}
    const v=this.vit(s);
    s.lac+=(cap(1.0+s.isch*.075,.8,14)-s.lac)/14;
    if(!f.perit&&s.isch>=60){f.perit=s.t;log("お腹全体が板のように硬くなり、手を触れただけで痛がるようになった。","turn")}
    if(!f.worse&&s.isch>=80){f.worse=s.t;log("顔色がさらに悪くなり、血圧が下がってきた。","turn")}
    if(!f.pained&&f.analg!=null&&s.t===f.analg+4){f.pained=1;log("痛みが少し和らぎ、呼吸が落ち着いた。","good")}
    if(v.sbp<42)return"arrest";
    if(s.t>=180)return"timeout";
  },
  block(s,id){
    const f=s.f,v=this.vit(s);
    const d=s.did;
    if(id==="revasc"||id==="ope"){
      if(!f.cta&&!(id==="ope"&&f.perit))return"画像がないままでは動けない。どこが詰まっているか分からない。";
      if(id==="revasc"&&d.call_ivr==null)return"血管内治療のできる医師を、まだ呼んでいない。";
      if(id==="ope"&&d.call_surg==null)return"外科医を、まだ呼んでいない。";
      if(s.seen.ex_abd==null)return"「お腹を診ていないのですか」と聞き返された。先に腹部を診察する。";
      if(f.iv==null)return"静脈路がない。このまま運ぶことはできない。";
    }
    if(id==="icu"&&(v.sbp<70||f.perit))return f.perit?"集中治療医「お腹が板のように硬い。入室させる前に、外科と相談してください」":`集中治療医「収縮期血圧が${v.sbp} mmHgです。先に立て直しましょう」`;
    if(id==="home"&&(v.sbp<100||f.perit||s.lac>=4))return"看護師「この状態で帰せますか」と確認された。歩いて帰れる状態ではない。";
    if((id==="revasc"||id==="ope")&&v.sbp<60)return`麻酔科医「収縮期血圧が${v.sbp} mmHgです。先に少し立て直しましょう」`;
    if(id==="ct_cta"&&f.cta)return"すでに造影CTを撮っている。";
    if(["cryst","analg","abx","hep","nad","buscopan","ppi"].includes(id)&&s.inf.some(x=>x.id===id&&x.to>s.t))return"前に頼んだ分が、まだ入り終わっていない。";
    return"";
  },
  start(s,id,log){
    const f=s.f,v=this.vit(s);
    if(id==="cryst")f.fl=(f.fl||0)+500;
    if(id==="analg")f.analg??=s.t;
    if(id==="abx")f.abx??=s.t;
    if(id==="hep")f.hep??=s.t;
    if(id==="nad")f.nad??=s.t;
    if((id==="ct_cta"||id==="ct_plain")&&!f.moved){f.moved=s.t;
      if(v.sbp<85&&!f.fl){f.unsafe=s.t;f.ua=v.sbp;log("立て直す前にCT室へ移動した。移動中も血圧は下がり続けている。","turn")}}
    if(id==="revasc"||id==="ope"){f.go=id;f.peritGo=f.perit??null;f.goAt=s.t}
  },
  done(s,id,log){
    const f=s.f,inf=(ml,min)=>s.inf.push({id,ml:ml/min,from:s.t,to:s.t+min});
    for(const k of["mon","o2","ngt","foley","iv"])if(id===k&&f[k]==null)f[k]=s.t||1;
    if(id==="cryst")inf(500,8);
    if(id==="ct_plain")f.ctp??=s.t;
    if(id==="ct_cta")f.cta??=s.t;
    if(id==="home")return"home";
    if(id==="icu")return"icu";
    if(id==="revasc"||id==="ope"){f.reperf=s.t;
      const pg=f.peritGo!=null;
      return id==="ope"?(pg?"ope":"ope_early"):(pg?"revasc_late":"revasc")}
  },
  infuse(s,log){for(const i of s.inf)if(s.t>i.from&&s.t<=i.to)s.vol+=i.ml},
  text(s,x){
    const f=s.f,v=this.vit(s),i=s.isch;
    return({
      abc:()=>`気道は保たれている。呼吸数${v.rr}/分、SpO₂ ${v.sp}%、体温${v.temp}℃。血圧${v.sbp}/${v.dbp} mmHg、脈拍${v.hr}/分で不整。意識は${v.gcs==="E4V5M6"?"清明":v.gcs==="E3V4M5"?"呼びかけで開眼するが受け答えがあいまい":"痛み刺激でわずかに反応するのみ"}（${v.gcs}）。`+
        (v.sbp<90?"手足は冷たく、毛細血管再充満時間は4秒。":"手足はやや冷たく、毛細血管再充満時間は3秒。")+`体温${v.temp}℃。`,
      abd:()=>f.perit?"お腹全体が板のように硬い。どこを押しても強く痛がり、手を離すときにも痛みが強くなる。腸の音は聞こえない。":
        i>=58?"お腹は少し張ってきた。全体に軽い圧痛はあるが、筋性防御ははっきりしない。腸の音は弱い。痛がり方の強さに比べると、所見は乏しい。":
        "お腹は平坦で軟らかい。全体に軽い圧痛があるだけで、筋性防御も反跳痛もない。腸の音はむしろよく聞こえる。これほど痛がっているわりに、触った所見は乏しい。",
      chest:()=>`呼吸音は清で、左右差はない。心音は不整で、心雑音ははっきりしない。心拍数は${v.hr}/分。`,
      pulse:()=>"両足の背足動脈は触れる。左右差はなく、皮膚の色も悪くない。手足に斑状の変色はない。",
      rectal:()=>i>=70?"直腸内に便はわずかで、手袋に暗赤色の便が少量付着した。":"直腸内に便はわずかで、手袋に明らかな血液は付かない。便潜血を提出した。目に見える血便が出るのは一部なので、出ないことは否定の根拠にならない。",
      gas:()=>`pH ${(7.42-s.lac*.021).toFixed(2)}、PaCO₂ ${Math.round(cap(38-s.lac*1.1,24,44))} mmHg、HCO₃⁻ ${Math.round(cap(24-s.lac*1.3,8,26))} mmol/L、乳酸 ${s.lac.toFixed(1)} mmol/L、Hb 13.6 g/dL、K ${(4.2+s.isch*.006).toFixed(1)} mEq/L。`,
      lab:()=>`白血球 ${Math.round(12000+s.isch*90).toLocaleString()}/μL、Hb 13.6 g/dL、血小板 24万/μL。CRP 0.8 mg/dL。Cr 1.3 mg/dL、尿素窒素 28 mg/dL。AST 34、ALT 26 U/L。アミラーゼ 248 U/L（基準上限の約2倍）。Dダイマー 6.8 μg/mL。`,
      ecg:()=>`心房細動。心拍数は${v.hr}/分。ST部分の上昇や明らかな虚血性変化はない。`,
      us:()=>`腹部大動脈に瘤や解離はない。胆嚢に腫大と壁肥厚はなく、胆石も見えない。水腎症もない。腸管ガスが多く、腸の血流は評価できない。腹水は${i>=55?"少量ある":"ほとんどない"}。`,
      ctp:()=>`腸管の軽い拡張がある。遊離ガス、腹水の貯留、胆嚢や尿路の異常は指摘できない。${i>=65?"腸管壁の一部が薄くなって見える。":""}造影していないため、血管の評価はできない。`,
      cta:()=>`上腸間膜動脈の起始部から約4 cmの位置で、造影剤の流れが途絶している。石灰化は乏しく、境界のはっきりした充満欠損である。${f.perit?"支配領域の腸管壁は造影されず、壁内と門脈内にガスが見える。":i>=58?"支配領域の腸管壁の造影が弱い。腸管の拡張がある。":"支配領域の腸管壁は、まだ造影されている。"}腹部大動脈に解離はない。`,
      wait:()=>`${f.perit?"お腹の張りが強くなり、ぐったりしている。":"痛みは続いており、落ち着かない様子である。"}血圧${v.sbp}/${v.dbp} mmHg、脈拍${v.hr}/分、呼吸数${v.rr}/分。`+(s.did.gas!=null?`このとき測り直した乳酸は${s.lac.toFixed(1)} mmol/L。`:"")
    })[x]()
  },
  ok(s,k){const f=s.f,d=s.did;return({
    mon:f.mon!=null, iv:f.iv!=null, abd:s.seen.ex_abd!=null,
    pain:f.analg!=null, why:(d.hx_past!=null||d.hx_drug!=null)&&s.seen.ex_abd!=null,
    cta:f.cta!=null, fluid:f.fl>0, team:d.call_surg!=null||d.call_ivr!=null,
    end:false})[k]},
  sum(s){const v=this.vit(s);return `終了時 血圧${v.sbp}/${v.dbp} mmHg、脈拍 ${v.hr}/分、乳酸 ${s.lac.toFixed(1)} mmol/L`},
  afterh:()=>"血流を戻したあとに考えること",
  rest(s){const v=this.vit(s),o=[];
    if(v.sbp<90)o.push(`収縮期血圧が${v.sbp} mmHgと低い`);
    if(s.lac>=4)o.push(`乳酸が${s.lac.toFixed(1)} mmol/Lと高い`);
    if(s.f.perit)o.push("腹膜刺激症状が出ている");
    return o},
  why(s){
    const f=s.f,fine=s.end==="revasc"||s.end==="ope_early",o=fine?[]:this.rest(s);
    if(f.cta==null)o.push("造影CTを撮らなかった");
    else if(f.cta>40)o.push(`造影CTまでに${f.cta}分かかった`);
    if(f.analg==null)o.push("痛み止めを使わなかった");
    if(!f.fl)o.push("急速輸液を行わなかった");
    if(s.end==="home")o.push("原因を確かめないまま帰した");
    return o},
  tail(s){const f=s.f;
    return s.end==="revasc"?"腸を残せる見込みが高い。再灌流による障害に備え、集中治療室で経過を追う。":
      s.end==="ope"?"腸切除が必要になった。24〜48時間後に再度開けて、残した腸が生きているかを確かめる。":
      s.end==="revasc_late"?"血流は戻したが、すでに壊死した腸は残っている。腹腔内を見ていないため、開腹して腸の生死を確かめる必要がある。":
      s.end==="ope_early"?"腸が戻りうるうちに血流を戻せた。ただし動脈の詰まりだけが問題で腹膜刺激症状がない段階なら、血管内治療のほうが先の選択肢とされている。":
      s.end==="home"?"この帰宅のあと、腸管壊死が進む。見逃した場合の死亡率は50%を超える。":
      s.end==="icu"?"場所を変えただけで、腸への血流は戻っていない。集中治療室に入れても、血管が詰まったままでは時間とともに腸が壊死する。":
      s.end==="arrest"?"血流が戻らないまま循環が破綻した。":
      s.end==="timeout"?"方針が決まらないうちに、腸が戻らないところまで進んだ。":""},
  mark(s,k,x){
    if(k.key==="end"&&x.t==null&&(s.end==="home"||s.end==="icu"))x.label+="（血流を戻す方針に至らなかった）";
    return""},
  more(s,c){const o=[],f=s.f,
    add=(g,k,a="",b="",t=null)=>{const[l,n,ev]=c.notes[k];o.push([g,l,n.replace("{a}",a).replace("{b}",b),ev,t])};
    if(f.cta==null)add("bad","noct");
    else{
      if(f.ctp!=null&&f.ctp<f.cta)add("mix","ctplain","","",f.ctp);
      if(f.cta>40)add("bad","ctlate",f.cta,"",f.cta);
    }
    if(f.analg==null)add("bad","nopain");
    if(f.unsafe!=null)add("bad","unstable","","",f.unsafe);
    if(s.did.hx_meal==null)add("mix","nomeal");
    if((f.fl||0)>=2500)add("bad","fluidover","","",f.over);
    if(f.go){
      if(f.peritGo!=null)add(f.go==="ope"?"ok":"bad",f.go==="ope"?"surgok":"ivrbad","","",s.first[f.go]);
      else add(f.go==="revasc"?"ok":"mix",f.go==="revasc"?"ivrok":"openearly","","",s.first[f.go]);
    }
    if(s.end==="revasc"||s.end==="ope_early")add("ok","early");
    else if(f.perit)add("mix","late","","",f.perit);
    return o},
},
"sim-004":{
  // sep=敗血症の進み具合（0〜100、60で重症 Grade III）、vol=循環血液量、bil=総ビリルビン
  init:()=>({sep:30,vol:3900,lac:2.1,bil:4.2,fl:0}),
  vit(s){
    const f=s.f,p=s.sep;
    const vq=s.vol>4000?4000+(s.vol-4000)*.28:s.vol;
    const sbp=Math.round(cap(136-(4200-vq)*.028-Math.max(0,p-34)*.95+(f.nad?16:0),20,175));
    const hr=Math.round(cap(88+p*.55+(4200-s.vol)*.004-(f.cool?6:0),55,165));
    const po=this.pao2(s);
    const sp=Math.round(cap(100/(23400/(po**3+150*po)+1)-((f.fl||0)>=3000?1:0),60,99));
    const rr=Math.round(cap(17+p*.16+s.lac*.7,12,40));
    const temp=(f.cool?37.2+p*.016:38.0+p*.028).toFixed(1);
    const gcs=p>=78?"E2V2M4":p>=60?"E3V4M5":"E4V5M6";
    return{sbp,dbp:Math.round(sbp*.56),hr,sp,rr,gcs,temp};
  },
  warm(s){const v=this.vit(s);return v.sbp>=100&&s.sep<58},
  // 重症度（TG18）：Grade III の臓器障害の数と、Grade II の条件の数
  gr3(s){const f=s.f,v=this.vit(s),o=[];
    if(f.nad&&f.nadLow)o.push("ノルアドレナリンを要する低血圧");
    if(v.gcs!=="E4V5M6")o.push("意識障害");
    if(this.pf(s)<300)o.push("PaO₂/FiO₂比 "+this.pf(s));
    if(this.cr(s)>2.0)o.push("クレアチニン "+this.cr(s).toFixed(1)+" mg/dL");
    if(this.inr(s)>1.5)o.push("PT-INR "+this.inr(s).toFixed(2));
    if(this.plt(s)<10)o.push("血小板 "+this.plt(s).toFixed(1)+"万/mm³");
    return o},
  gr2(s){const v=this.vit(s),o=["75歳以上（78歳）"];
    if(this.wbc(s)>12000||this.wbc(s)<4000)o.push("白血球 "+this.wbc(s).toLocaleString()+"/μL");
    if(+v.temp>=39)o.push("体温 "+v.temp+"℃");
    if(s.bil>=5)o.push("総ビリルビン "+s.bil.toFixed(1)+" mg/dL");
    if(this.alb(s)<2.8)o.push("アルブミン "+this.alb(s).toFixed(1)+" g/dL");
    return o},
  grade(s){return this.gr3(s).length?"III":this.gr2(s).length>=2?"II":"I"},
  wbc(s){return Math.round((13200+s.sep*110)/100)*100},
  cr(s){return 0.9+Math.max(0,s.sep-40)*.035},
  inr(s){return 1.12+Math.max(0,s.sep-40)*.012},
  plt(s){return Math.max(3.5,19-Math.max(0,s.sep-38)*.22)},
  alb(s){return 3.2-Math.max(0,s.sep-40)*.011},
  pf(s){return Math.round(cap(430-s.sep*2.1,90,460))},
  pao2(s){return Math.round(cap(this.pf(s)*(s.f.o2?.28:.21),42,115))},
  hco3(s){return cap(24-s.lac*1.2,8,26)},
  paco2(s){return cap(37-s.lac*1.0,24,44)},
  ph(s){return 6.1+Math.log10(this.hco3(s)/(0.03*this.paco2(s)))},
  minute(s,log){
    const f=s.f;
    // 抗菌薬は進行をゆるめる。オピオイドは胆道の圧を上げる。輸液の入れすぎも不利に働く
    if(!f.drain)s.sep=cap(s.sep+.40-(f.abx!=null?.13:0)+(f.opi!=null?.08:0)+((f.fl||0)>=3000?.10:0),0,100);
    s.vol-=.9+s.sep*.10;
    s.lac+=(cap(.9+s.sep*.062,.8,12)-s.lac)/16;
    s.bil+=.016;
    const v=this.vit(s);
    if(!f.gr3&&this.grade(s)==="III"){f.gr3=s.t;log(`受け答えがあいまいになり、ぐったりしてきた。重症（Grade III）の条件を満たした。${this.gr3(s).join("、")}。`,"turn")}
    if(!f.chill&&s.t===6){f.chill=1;log("全身をがたがた震わせる悪寒が再び現れた。","turn")}
    if(!f.pained&&(f.acet!=null||f.opi!=null||f.nsaid!=null)&&s.t===(Math.min(...[f.acet,f.opi,f.nsaid].filter(x=>x!=null))+4)){f.pained=1;
      const anti=f.acet!=null||f.nsaid!=null;if(anti)f.cool=1;
      log(anti?"痛みが和らぎ、熱も少し下がって、呼吸が落ち着いた。":"痛みが和らぎ、呼吸が落ち着いた。熱は変わらない。","good")}
    if(v.sbp<45)return"arrest";
    if(s.t>=180)return"timeout";
  },
  block(s,id){
    const f=s.f,v=this.vit(s),d=s.did;
    if(id==="ercp"||id==="ptbd"){
      if(s.seen.us_abd==null&&s.seen.ct_abd==null)return"胆道を画像で見ていない。何を根拠に管を入れるのかと聞き返された。";
      if(s.seen.lab==null)return"「重症度と凝固の値を教えてください」と言われた。採血の結果がまだ出ていない。";
      if(s.seen.ex_abc==null)return"意識と気道の確認（ABC）を、まだ自分の目でしていない。重症度をつけられないまま運ぶことになる。";
      if(id==="ercp"&&d.call_gi==null)return"内視鏡のできる医師を、まだ呼んでいない。";
      if(id==="ptbd"&&d.call_ir==null)return"経皮でできる医師を、まだ呼んでいない。";
      if(f.iv==null)return"静脈路がない。このまま処置室へは運べない。";
      if(v.sbp<60)return`収縮期血圧が${v.sbp} mmHgです、と言われた。先に少し立て直す。`;
    }
    if(id==="home"){
      if(s.seen.lab==null||(s.seen.us_abd==null&&s.seen.ct_abd==null))return"看護師「熱と黄疸がある方です。採血も画像も見ないまま帰すのですか」と確認された。";
      if(v.sbp<110||f.gr3)return"看護師「この血圧と意識で、歩いて帰れる状態ではありません」と確認された。";
    }
    if(id==="abx_only"&&f.gr3)return"病棟師長「この状態を一般病棟では見られません」と断られた。";
    if(id==="icu"&&v.sbp>=110&&!f.gr3)return"集中治療医「まだ血圧も意識も保たれています。先に胆汁を抜く相談をしましょう」";
    if(id==="ct_abd"&&f.ct)return"すでに造影CTを撮っている。";
    if(["cryst","abx","acet","opi","nsaid","buscopan","nad","vitk","steroid"].includes(id)&&s.inf.some(x=>x.id===id&&x.to>s.t))return"前に頼んだ分が、まだ入り終わっていない。";
    return"";
  },
  start(s,id,log){
    const f=s.f;
    if(id==="cryst")f.fl=(f.fl||0)+500;
    if(id==="abx"){f.abx??=s.t;if(s.did.bcx==null&&f.cultwarn==null)f.cultwarn=s.t}
    for(const k of["acet","opi","nsaid","nad","vitk"])if(id===k)f[k]??=s.t;
    if(id==="nad"&&f.nadLow==null)f.nadLow=this.vit(s).sbp<90?1:0;
    if(id==="ercp"||id==="ptbd"){f.go=id;f.gradeGo=this.grade(s);f.goAt=s.t}
  },
  done(s,id,log){
    const f=s.f,inf=(ml,min)=>s.inf.push({id,ml:ml/min,from:s.t,to:s.t+min});
    for(const k of["mon","o2","foley","iv","npo"])if(id===k&&f[k]==null)f[k]=s.t||1;
    if(id==="cryst")inf(500,8);
    if(id==="ct_abd")f.ct??=s.t;
    if(id==="bcx")f.bcx??=s.t;
    if(id==="home")return"home";
    if(id==="abx_only"){f.abx??=s.t;return"abx"}
    if(id==="icu")return"icu";
    if(id==="ercp"||id==="ptbd"){f.drain=s.t;
      if(f.gradeGo==="III")return"drain_late";
      if(f.abx==null)return"drain_noabx";
      return f.goAt>45?"drain_slow":"drain"}
  },
  infuse(s,log){for(const i of s.inf)if(s.t>i.from&&s.t<=i.to)s.vol+=i.ml},
  text(s,x){
    const f=s.f,v=this.vit(s),p=s.sep;
    return({
      abc:()=>`気道は保たれている。呼吸数${v.rr}/分、SpO₂ ${v.sp}%、体温${v.temp}℃。血圧${v.sbp}/${v.dbp} mmHg、脈拍${v.hr}/分で整。意識は${v.gcs==="E4V5M6"?"清明":v.gcs==="E3V4M5"?"呼びかけで開眼するが受け答えがあいまい":"痛み刺激でわずかに反応するのみ"}（${v.gcs}）。`+
        (v.sbp<100?"手足は温かいが、毛細血管再充満時間は3秒とやや延びている。":"手足は温かい。"),
      abd:()=>`右の肋骨の下に圧痛がある。${p>=60?"やや張ってきたが、":""}筋性防御も反跳痛もない。肝臓を押すと痛がる。胆のうは触れない。腸の音は保たれている。`,
      skin:()=>`眼球結膜が明らかに黄色い。皮膚も${s.bil>=5?"全身が":"顔と胸が"}黄色みを帯びている。${this.plt(s)<10?"前腕に点状出血が散らばっている。":"紫斑や点状出血はない。"}`,
      lab:()=>`白血球 ${this.wbc(s).toLocaleString()}/μL、Hb 12.4 g/dL、血小板 ${this.plt(s).toFixed(1)}万/mm³。CRP ${(7.2+p*.12).toFixed(1)} mg/dL。総ビリルビン ${s.bil.toFixed(1)} mg/dL（直接 ${(s.bil*.72).toFixed(1)}）。ALP ${Math.round(540+p*4)} U/L（基準上限 340）、γGTP ${Math.round(310+p*3)} U/L（基準上限 48）、AST ${Math.round(180+p*2)} U/L、ALT ${Math.round(160+p*2)} U/L。アミラーゼ 118 U/L。Cr ${this.cr(s).toFixed(2)} mg/dL、尿素窒素 ${Math.round(22+p*.3)} mg/dL。アルブミン ${this.alb(s).toFixed(1)} g/dL（基準下限 4.0）。PT-INR ${this.inr(s).toFixed(2)}。`,
      gas:()=>`pH ${this.ph(s).toFixed(2)}、PaCO₂ ${Math.round(this.paco2(s))} mmHg、HCO₃⁻ ${Math.round(this.hco3(s))} mmol/L、乳酸 ${s.lac.toFixed(1)} mmol/L、PaO₂ ${this.pao2(s)} mmHg（${f.o2?"酸素2 L/分":"室内気"}、P/F比 ${this.pf(s)}）。`,
      bcx:()=>"好気・嫌気の2セットを、別の場所から採って提出した。"+(f.abx!=null?"ただし、すでに抗菌薬が入ったあとである。":"抗菌薬の前に採れた。"),
      us:()=>`総胆管が11 mmに拡張している。下端に音響陰影を伴う高エコーの構造物があり、結石を疑う。肝内胆管も軽度に拡張している。胆のうは腫大しているが、壁の肥厚ははっきりせず、Murphy徴候も陽性ではない。腹水はない。`,
      ct:()=>`総胆管が拡張し、下端に高吸収の結石を認める。肝内胆管も拡張している。胆管壁は造影され、周囲の脂肪織に軽い濃度上昇がある。肝膿瘍や遊離ガスはない。膵臓の腫大もない。`,
      mrcp:()=>`総胆管下端に8 mmの充満欠損があり、結石として矛盾しない。総胆管は12 mmに拡張。膵管の拡張はない。（撮影と読影に35分かかった）`,
      cxr:()=>"心陰影は正常範囲。肺野に明らかな浸潤影はない。横隔膜下の遊離ガスもない。",
      abx:()=>"広域の抗菌薬を点滴で始めた。"+(s.did.bcx==null?"血液培養はまだ採っていない。":""),
      opi:()=>"オピオイドの鎮痛薬を静注した。しばらくして痛みは和らいだ。",
      nad:()=>"少量から持続投与を始めた。血圧は上がったが、この薬を要する低血圧そのものが、重症（Grade III）の条件である。",
      wait:()=>`${f.gr3?"ぐったりして、呼びかけへの反応が鈍い。":"つらそうだが、受け答えはできている。"}血圧${v.sbp}/${v.dbp} mmHg、脈拍${v.hr}/分、体温${v.temp}℃、呼吸数${v.rr}/分。`+(s.did.gas!=null?`このとき測り直した乳酸は${s.lac.toFixed(1)} mmol/L。`:"")
    })[x]()
  },
  ok(s,k){const f=s.f,d=s.did;return({
    mon:f.mon!=null, iv:f.iv!=null,
    dx:d.lab!=null&&(s.seen.us_abd!=null||s.seen.ct_abd!=null),
    cult:d.bcx!=null, abx:f.abx!=null, fluid:f.fl>0,
    grade:s.seen.lab!=null,
    drain:d.call_gi!=null||d.call_ir!=null,
    end:false})[k]},
  sum(s){const v=this.vit(s);return `終了時 血圧${v.sbp}/${v.dbp} mmHg、脈拍 ${v.hr}/分、体温 ${v.temp}℃、重症度 Grade ${this.grade(s)}`},
  afterh:()=>"胆汁を抜いたあとに考えること",
  rest(s){const v=this.vit(s),o=[];
    if(v.sbp<90)o.push(`収縮期血圧が${v.sbp} mmHgと低い`);
    if(s.lac>=4)o.push(`乳酸が${s.lac.toFixed(1)} mmol/Lと高い`);
    const g=this.gr3(s);if(g.length)o.push("臓器障害が出ている（"+g.join("、")+"）");
    return o},
  why(s){
    const f=s.f,fine=s.end==="drain",o=fine?[]:this.rest(s);
    if(f.drain==null)o.push("胆汁を抜かなかった");
    else if(f.gradeGo==="III")o.push(`重症に落ちてからのドレナージになった（判断まで${f.goAt}分）`);
    if(f.abx==null)o.push("抗菌薬を使わなかった");
    if(s.did.bcx==null)o.push("血液培養を採らなかった");
    if(s.end==="home")o.push("原因を確かめないまま帰した");
    return o},
  tail(s){
    return s.end==="drain"?"重症化する前に感染源を断てた。培養の結果を見て抗菌薬を絞り、結石の処置は落ち着いてから行う。":
      s.end==="drain_late"?"重症（Grade III）に落ちてからのドレナージになった。集中治療室で呼吸と循環を支えながら、できるだけ早く胆汁を抜く。様子を見る段階ではない。":
      s.end==="drain_noabx"?"感染源は断てた。ただし抗菌薬とドレナージは治療の2本柱で、片方が抜けていた。処置の刺激で菌が血のなかに散ることもあるため、処置の前に始めておきたい。":
      s.end==="abx"?"抗菌薬は胆汁のなかの圧を下げない。入院後も感染は進み、結局は夜間に緊急のドレナージとなる。":
      s.end==="icu"?"場所を変えただけで、感染源はそのままである。臓器を支えることと、胆汁を抜くことは、どちらかではなく同時に進める。":
      s.end==="home"?"この帰宅のあと、数時間で敗血症性ショックとなる。":
      s.end==="arrest"?"感染源を断てないまま循環が破綻した。":
      s.end==="timeout"?"方針が決まらないうちに重症化が進んだ。":""},
  mark(s,k,x){
    if(k.key==="drain"&&x.t==null&&(s.end==="abx"||s.end==="icu"||s.end==="home"))x.label+="（胆汁を抜く方針に至らなかった）";
    return""},
  more(s,c){const o=[],f=s.f,d=s.did,
    add=(g,k,a="",b="",t=null)=>{const[l,n,ev]=c.notes[k];o.push([g,l,n.replace("{a}",a).replace("{b}",b),ev,t])};
    if(f.drain==null)add("bad","nodrain");
    else{
      if(f.gradeGo==="III")add("mix","drainlate",f.goAt,"",f.goAt);
      else if(f.goAt>45)add("mix","drainslow",f.goAt,"",f.goAt);
      else if(s.end==="drain")add("ok","earlydrain",f.goAt,"",f.goAt);
      else add("mix","drainslow",f.goAt,"",f.goAt);
    }
    if(f.abx==null)add("bad","noabx");
    else if(f.abx>25)add("mix","abxlate",f.abx,"",f.abx);
    if(d.bcx==null)add("bad","nocult");
    else if(f.abx!=null&&s.first.bcx>f.abx)add("bad","cultafter","","",s.first.bcx);
    if(s.seen.lab!=null)add("ok","graded","","",s.seen.lab);
    else add("bad","nograde");
    if(f.opi!=null&&(f.acet==null||f.acet>f.opi))add("mix","opiearly","","",f.opi);
    if(f.acet==null&&f.opi==null&&f.nsaid==null)add("bad","nopain");
    if((f.fl||0)>=3000)add("mix","fluidover",f.fl);
    if(f.nad!=null&&!f.nadLow)add("mix","nadneedless","","",f.nad);
    if(d.mrcp!=null)add("mix","slowimg","","",d.mrcp);
    if(f.gr3)add("mix","toIII","","",f.gr3);
    return o},
}
};

function simNew(c){const r=RULES[c.id];return{t:0,f:{},first:{},did:{},seen:{},begin:{},n:{},inf:[],pend:[],log:[],trace:[],help:0,end:null,...r.init()}}
const simBusy=(s,id)=>s.pend.find(p=>p.x.id===id&&p.k!=="res");
const simEnd=p=>p.at+(p.k==="go"?p.x.min:0);
// 同時に選んだ処置は並行して進む。前提の処置（静脈路など）はその後に、solo同士は1つずつ順番に始める
function plan(c,s,ids){
  const it=ids.map(i=>c.items.find(x=>x.id===i)),at={};
  const go=x=>{if(at[x.id]!=null)return at[x.id];at[x.id]=0;let d=0;
    for(const n of[...(x.needs||[]),...(x.after||[])]){const alt=n.split("|");if(alt.some(z=>s.did[z]!=null))continue;
      const p=it.find(y=>alt.includes(y.id)),q=alt.map(z=>simBusy(s,z)).find(Boolean);if(p)d=Math.max(d,go(p)+p.min);else if(q)d=Math.max(d,simEnd(q)-s.t)}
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
  const why0=x=>{const miss=(x.needs||[]).find(n=>n.split("|").every(z=>s.did[z]==null));return miss?`先に「${miss.split("|").map(name).join("」か「")}」が必要。`:x.show&&!s.f[x.show]?"今は行えない。":r.block(s,x.id)};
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
    const w=s.pend.find(q=>q.k==="done"&&q.x.id==="watch");
    // 行き先を決めたあとは、途中で何が起きてもそこまでやり切る
    const fin2=s.pend.some(q=>q.x.cat==="診療を終える");
    if(!fin2&&(s.pause||s.log.slice(n0).some(l=>l.kind==="turn"||(w&&l.kind==="good")))){
      // 変化が起きたら、残りの様子見は打ち切る
      if(w&&!stop){s.pend.splice(s.pend.indexOf(w),1);s.did.watch??=s.t;s.n.watch=(s.n.watch||0)+1;s.seen.watch??=s.t;
        log(`${w.x.label}：変化があったので、そこで様子見をやめた。${r.text(s,"wait")}`,"res","watch")}
      break}
  }
  if(stop){s.end=stop;
    const yet=[...new Set(s.pend.filter(p=>p.k==="go").map(p=>p.x.label))];
    if(yet.length)log(`${yet.join("、")}は、まだ終わっていなかった。`);
    s.pend=[];if(stop==="arrest")log("脈が触れなくなった。心停止。","turn")}
}
const simPlay=(c,hist)=>{const s=simNew(c);for(const h of hist)simStep(c,s,h);return s};
const simCase=id=>C.find(c=>c.id===id);
const endOf=(c,k)=>c.ends[k]||["（不明）","ng","—"];

// ---- 画面 ----
// 症例の一覧。先入観を与えないよう、年齢と性別だけを見せる
let ckind="";
function caseHome(){
  const kind=ckind;
  // 症例が増えてくるので、まず型を選び、その中に症例を並べる
  const line=(c,run,log,attr)=>{const n=log.filter(x=>x.id===c.id).length,t=run?.id===c.id?"途中から続ける":n?`${n}回診療済み`:"";
    return `<button class="opt go" data-${attr}="${c.id}"><span>${esc(c.who)}${t?`<span class="sub">${t}</span>`:""}</span></button>`};
  const kinds={
    sim:{title:"急変の対応",lead:"時間が1分ずつ進みます。症例を開くと、状況が分かります。",
         list:C,run:S.simrun,log:S.simlog||[],attr:"sim"},
    opd:{title:"外来の新患",lead:"問診から治療まで、自分で段階を進めます。時間は進まず、急変もしません。",
         list:O,run:S.opdrun,log:S.opdlog||[],attr:"oc"},
  };
  if(kinds[kind]){
    const k=kinds[kind];
    $.innerHTML=`<button class="back" data-chome="1">← 症例シミュレーション</button>
    <h1>${k.title}</h1><p class="sub">${k.lead}</p>
    <div class="start">${k.list.length?k.list.map(c=>line(c,k.run,k.log,k.attr)).join(""):`<p class="sub">まだ症例がありません。</p>`}</div>`;
    return;
  }
  const card=(id,k)=>{const n=k.log.length,r=k.run?"　途中の症例があります":"";
    return `<button class="opt go" data-ckind="${id}"><span>${k.title}<span class="sub">${k.list.length}例${n?`・${n}回診療済み`:""}${r}</span></span></button>`};
  $.innerHTML=`<h1>症例シミュレーション</h1>
  <p class="sub">診る場面が違うので、型を分けています。</p>
  <div class="start">${card("sim",kinds.sim)}${O.length?card("opd",kinds.opd):""}</div>`;
}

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
   ${s.end?`<p class="verdict ${endOf(c,s.end)[1]}">${esc(endOf(c,s.end)[0])}</p>`:`<h2>次の指示</h2><label class="sub" for="simq">言葉で探す</label><input id="simq" type="search" autocomplete="off" placeholder="${esc(c.ph)}" value="${esc(sim.q)}"><div class="chips cats">${c.cats.map(k=>`<button class="chip" data-cat="${k}" aria-pressed="false">${k}</button>`).join("")}</div><div class="chips" id="simitems"></div><p class="sub" id="simmsg" role="alert"></p><button class="btn ghost" id="simhelp">上級医に相談（1分）</button>`}
   ${s.log.length?`<details class="paper hist"><summary>患者情報とこれまでの記録</summary><div class="src"><p style="padding-top:12px">${esc(c.intro)}</p><ol class="simlog">${old.slice().reverse().map(l=>simLine(c,l)).join("")}</ol></div></details>`:""}
   <div class="bar"><div>${s.end?`<button class="btn" id="simrev">振り返りへ進む</button>`:`<div class="chips" id="simsel"></div><button class="btn" id="simgo" disabled>指示を選んでください</button>`}</div></div>`;
  if(!s.end)simPick();
}
function simJudge(){
  const {c,s}=sim,g={ok:[],late:[],miss:[],bad:[],mix:[]},at=s.first,f=s.f;
  for(const k of c.checks){
    const ts=k.ids.map(i=>k.seen===2?s.begin[i]:k.seen?s.seen[i]:at[i]).filter(t=>t!=null),t=ts.length?Math.min(...ts):null;
    let late=k.by!=null&&t>k.by,x={...k,t};
    const m=RULES[c.id].mark?.(s,k,x)||"";
    if(m==="skip")continue;
    if(m==="late")late=true;
    if(t==null)g.miss.push(x);else(late?g.late:g.ok).push(x);
  }
  const ex=(o,a)=>Object.entries(o).forEach(([i,[label,note,ev]])=>{if(at[i]!=null&&!RULES[c.id].skip?.(s,i))a.push({label,note,ev,t:at[i]})});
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
  $.innerHTML=`<div class="top"><button class="link" id="simhome">症例一覧に戻る</button></div><h1>${esc(c.title)}</h1><p class="verdict ${endOf(c,s.end)[1]}">${esc(endOf(c,s.end)[0])}</p>
   <p class="sub">経過 ${s.t}分・助言ボタンを使った回数 ${s.help}回${s.end==="arrest"?"":"・"+RULES[c.id].sum(s)}</p>
   ${RULES[c.id].tail(s)?`<p>${esc(RULES[c.id].tail(s))}</p>`:""}
   ${why.length?`<h2>結末に響いたこと</h2><ul>${why.map(x=>`<li>${esc(x)}</li>`).join("")}</ul>`:""}
   <h2>診断</h2><p>${esc(c.dx)}</p><div class="point">${esc(c.pearl)}</div>
   <h2>収縮期血圧の推移</h2>${simChart()}
   ${turn.length?`<h2>経過の分かれ目</h2><ol class="simlog">${turn.map(l=>simLine(c,l)).join("")}</ol>`:""}
   ${body}<p class="sub">時刻は、その指示を出した時点です（終わった時刻ではありません）。かっこ内は目安で、この症例の経過に合わせて決めたものです。ガイドラインが定めた数値ではありません。</p>
   <h2>${esc(RULES[c.id].afterh(s))}</h2><p>${esc(c.after)}</p>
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
  if(d.ckind){ckind=d.ckind;render(true)}
  else if(d.chome){ckind="";render(true)}
  else if(d.sim){ckind="sim";simOpen(d.sim)}
  else if(d.back)simBack(d.back);
  else if(d.rel)simRel(d.rel);
  else if(d.cat){sim.cat=sim.cat===d.cat?"":d.cat;sim.q="";document.getElementById("simq").value="";simPick()}
  else if(d.do){const i=sim.sel.indexOf(d.do),m=document.getElementById("simmsg");m.textContent="";if(i>=0)sim.sel.splice(i,1);else if(sim.sel.length>=MAXSEL)m.textContent=`同時に頼めるのは${MAXSEL}つまでです。`;else sim.sel.push(d.do);simPick()}
  else{const f={simstart(){sim.intro=false;render(true)},simgo(){simGo(sim.sel)},simhelp(){simGo(["help"])},simrev(){sim.review=true;render(true)},simagain(){S.simrun=null;save();simOpen(sim.c.id)},simquit(){view="cases";render(true)},simhome(){view="cases";render(true)}}[b.id];if(!f)return false;f()}
  return true;
}
document.addEventListener("input",e=>{if(e.target.id==="simq"){sim.q=e.target.value;simPick()}});
