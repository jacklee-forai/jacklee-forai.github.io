import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const __dirname=path.dirname(fileURLToPath(import.meta.url));
const ROOT=path.resolve(__dirname,'..');
const DATA=path.join(ROOT,'data','lotto.json');
const API='https://api.taiwanlottery.com/TLCAPIWeB/Lottery/Lotto649Result';
const OFFICIAL_RESULTS='https://lotto.ctbcbank.com/result_all.htm';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const pad=n=>String(n).padStart(2,'0');
const monthKey=(d)=>`${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}`;
const addMonths=(d,n)=>new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+n,1));
const validDraw=a=>Array.isArray(a)&&new Set(a).size===6&&a.every(n=>Number.isInteger(n)&&n>=1&&n<=49);
async function fetchMonth(month){
  const url=`${API}?period=&month=${encodeURIComponent(month)}&pageNum=1&pageSize=50&_=${Date.now()}`;
  let last;
  for(let i=0;i<3;i++){
    try{
      const r=await fetch(url,{headers:{Accept:'application/json','User-Agent':'lotto-analysis-web/1.0'},signal:AbortSignal.timeout(15000)});
      if(!r.ok)throw new Error(`HTTP ${r.status}`);
      const j=await r.json();const rows=j?.content?.lotto649Res;if(!Array.isArray(rows))throw new Error('Unexpected API payload');
      return rows.map(item=>{
        const raw=Array.from(item.drawNumberAppear||item.drawNumberSize||[]).map(Number);
        const draw=[...new Set(raw.slice(0,6))].sort((a,b)=>a-b);
        const special=Number(raw[6]);
        return {period:item.period?String(item.period):null,date:item.lotteryDate?String(item.lotteryDate).slice(0,10):null,draw,special:Number.isInteger(special)&&special>=1&&special<=49&&!draw.includes(special)?special:null};
      }).filter(r=>validDraw(r.draw));
    }catch(e){last=e;if(i<2)await sleep(1000*(i+1));}
  }
  throw last;
}
// The issuing bank publishes the most recent draw separately from the lottery API.
function officialDraw(html){
  const section=html.match(/<span\b[^>]*\bid=["']L649DrawTerm["'][^>]*>\s*(\d{9})\s*<\/span>([\s\S]*?)<span\b[^>]*\bid=["']L649labTotal["']/i);
  if(!section)throw new Error('CTBC: missing 大樂透 result section');
  const [,period,body]=section;
  const rocDate=body.match(/<span\b[^>]*\bid=["']L649DDate["'][^>]*>\s*(\d{3})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*<\/span>/i);
  const numberBlock=body.match(/依大小順序排列[\s\S]*?(?=依開出順序排列)/);
  if(!rocDate||!numberBlock)throw new Error('CTBC: missing draw date or numbers');
  const [,roc,month,day]=rocDate;
  const date=`${Number(roc)+1911}-${pad(month)}-${pad(day)}`;
  const parsedDate=new Date(date+'T00:00:00Z');
  if(!date.startsWith(String(Number(period.slice(0,3))+1911)+'-')||!Number.isFinite(+parsedDate)||parsedDate.toISOString().slice(0,10)!==date)
    throw new Error('CTBC: invalid draw date');
  const cells=[...numberBlock[0].matchAll(/<td\b[^>]*\bclass\s*=\s*["']?(number(?:_special)?)["']?\s*>\s*(\d{1,2})\s*<\/td>/gi)];
  const draw=cells.filter(m=>m[1].toLowerCase()==='number').map(m=>Number(m[2]));
  const specials=cells.filter(m=>m[1].toLowerCase()==='number_special').map(m=>Number(m[2]));
  const [special]=specials;
  if(!validDraw(draw)||draw.length!==6||draw.some((n,i)=>i>0&&n<=draw[i-1])||specials.length!==1||special<1||special>49||draw.includes(special))
    throw new Error('CTBC: invalid winning numbers');
  return {period,date,draw,special};
}
async function fetchOfficial(){
  const r=await fetch(OFFICIAL_RESULTS,{headers:{Accept:'text/html'},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error(`CTBC HTTP ${r.status}`);
  return officialDraw(await r.text());
}
function isNextPeriod(a,b){
  if(!/^\d{9}$/.test(a)||!/^\d{9}$/.test(b))return false;
  return (+a.slice(0,3)===+b.slice(0,3)&&+b===+a+1)||
    (+b.slice(0,3)===+a.slice(0,3)+1&&b.endsWith('000001'));
}
const hasSpecial=r=>Number.isInteger(r.special)&&r.special>=1&&r.special<=49&&!r.draw.includes(r.special);
const sameMain=(a,b)=>a.period===b.period&&a.date===b.date&&a.draw.join(',')===b.draw.join(',');
function key(r){return r.period?`p:${r.period}`:`d:${r.date}|${r.draw.join('-')}`}
function merge(a,b){const m=new Map();for(const r of [...a,...b])m.set(key(r),r);return [...m.values()].sort((x,y)=>(x.date||'').localeCompare(y.date||'')||(x.period||'').localeCompare(y.period||''));}
function pctDist(records,fn,keys){const c=Object.fromEntries(keys.map(k=>[String(k),0]));for(const r of records){const k=String(fn(r.draw));if(k in c)c[k]++;}const n=records.length;return Object.fromEntries(Object.entries(c).map(([k,v])=>[k,n?v/n*100:0]));}
function span(d){return Math.max(...d)-Math.min(...d)}
function sum(d){return d.reduce((a,b)=>a+b,0)}
function spanLabel(d){const s=span(d);if(s<=13)return'5–13';if(s<=22)return'14–22';if(s<=31)return'23–31';if(s<=40)return'32–40';return'41–48'}
function tailKinds(d){return new Set(d.map(n=>n%10)).size}
function oddCount(d){return d.filter(n=>n%2).length}
function overdue20(records){const last=Array(50).fill(-1);records.forEach((r,i)=>r.draw.forEach(n=>last[n]=i));const i=records.length;const out=[];for(let n=1;n<=49;n++)if((i-1)-last[n]>=20)out.push(n);return out}
let old={recent:[]};try{old=JSON.parse(fs.readFileSync(DATA,'utf8'))}catch{}
let records=Array.isArray(old.records)?old.records.filter(r=>validDraw(r.draw)):[];
const now=new Date();const current=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
if(records.length<500){
  let cursor=current;let empty=0;
  for(let i=0;i<84&&records.length<500;i++){
    const rows=await fetchMonth(monthKey(cursor));records=merge(records,rows);empty=rows.length?0:empty+1;if(empty>=4&&records.length===0)throw new Error('No lottery data returned');cursor=addMonths(cursor,-1);await sleep(120);
  }
}else{
  let apiError;
  const storedLatest=records.at(-1);
  const incomplete=new Map();
  try{
    let fromApi=records;
    for(const offset of [0,-1]){
      const rows=await fetchMonth(monthKey(addMonths(current,offset)));
      for(const row of rows){
        if(!hasSpecial(row)&&Number(row.period)>Number(storedLatest.period))
          incomplete.set(row.period,row);
      }
      fromApi=merge(fromApi,rows.filter(hasSpecial));
      await sleep(120);
    }
    records=fromApi;
  }catch(e){apiError=e;console.warn(`Taiwan Lottery API: ${e.message}; trying CTBC`);}
  if(apiError||incomplete.size||records.at(-1)?.period===storedLatest.period){
    let latest;
    try{latest=await fetchOfficial();}
    catch(e){
      if(apiError)throw new AggregateError([apiError,e],`Both result sources failed: ${apiError.message}; ${e.message}`);
      console.warn(`CTBC check skipped: ${e.message}`);
    }
    if(latest){
      const prior=records.at(-1);
      const partial=incomplete.get(latest.period);
      if(partial&&!sameMain(partial,latest))
        throw new Error(`CTBC and partial API disagree on ${latest.period}; keeping existing data`);
      if(Number(latest.period)>Number(prior.period)){
        if(latest.date<prior.date||!isNextPeriod(prior.period,latest.period))
          throw new Error(`CTBC reports ${latest.period} after ${prior.period}, but cannot verify all missing draws; keeping existing data`);
        records=merge(records,[latest]);
        console.log(`CTBC verified latest draw: ${latest.period}`);
      }else if(latest.period===prior.period&&!hasSpecial(prior)&&sameMain(prior,latest)){
        records=merge(records,[latest]);
        console.log(`CTBC completed special number for ${latest.period}`);
      }else if(apiError){
        console.log(`CTBC has no newer draw (latest=${latest.period}); retaining stored ${prior.period}`);
      }
    }
  }
  const completePeriods=new Set(records.filter(hasSpecial).map(r=>r.period));
  const unresolved=[...incomplete.keys()].filter(period=>!completePeriods.has(period));
  if(unresolved.length)
    throw new Error(`Special number not verified for ${unresolved.join(', ')}; keeping existing data`);
}
records=records.slice(-500);
if(!records.length)throw new Error('No valid records');
if(JSON.stringify(records)===JSON.stringify(old.records)){
  console.log(`No data changes; latest=${records.at(-1).period}`);
  process.exit(0);
}
const latest=records.at(-1);const out={updatedAt:new Date().toISOString(),recordCount:records.length,latest:{...latest,span:span(latest.draw),sum:sum(latest.draw)},stats:{spanPct:pctDist(records,spanLabel,['5–13','14–22','23–31','32–40','41–48']),tailKindsPct:pctDist(records,tailKinds,[1,2,3,4,5,6]),oddPct:pctDist(records,oddCount,[0,1,2,3,4,5,6])},overdue20:overdue20(records),recent:records.slice(-10).reverse().map(r=>({...r,span:span(r.draw),sum:sum(r.draw)})),records};
fs.writeFileSync(DATA,JSON.stringify(out,null,2)+'\n');
console.log(`Updated ${records.length} records; latest=${latest.period||latest.date}`);
