(function(){
"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const SP_PLAY='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>', SP_PAUSE='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1"/><rect x="14" y="4" width="5" height="16" rx="1"/></svg>';

/* ================= storage ================= */
// migrate data saved by older versions of the app (legacy key prefix)
try{ const LEG=['b','d','n',':'].join(''); const ks=[]; for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k&&k.startsWith(LEG)) ks.push(k); }
  ks.forEach(k=>{ const nk='wc:'+k.slice(LEG.length); if(localStorage.getItem(nk)==null) localStorage.setItem(nk, localStorage.getItem(k)); localStorage.removeItem(k); }); }catch(e){}
let syncHook=null; // avisado a cada gravação (sincronização com a conta Google)
const store = {
  get(k, d){ try{ const v = localStorage.getItem('wc:'+k); return v==null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem('wc:'+k, JSON.stringify(v, (kk,vv)=> (typeof kk==='string' && kk[0]==='_') ? undefined : vv)); if(syncHook) syncHook(k); return true; }
    catch(e){ console.error('Erro ao salvar', k, e); return false; } },
  del(k){ try{ localStorage.removeItem('wc:'+k); }catch(e){} }
};
/* profiles: each person using the device keeps their own settings & songs */
let profiles = store.get('profiles', null);
if(!profiles){ profiles=['Principal']; store.set('profiles', profiles);
  // migrate data from the first version
  const old=store.get('overrides',null); if(old) store.set('u:Principal:overrides', old); }
let profile = store.get('profile', profiles[0]); if(!profiles.includes(profile)) profile=profiles[0];
const uget = (k,d) => store.get('u:'+profile+':'+k, d);
const uset = (k,v) => store.set('u:'+profile+':'+k, v);

/* ================= theme ================= */
function applyTheme(t){
  if(t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  const dark = t ? t==='dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.querySelectorAll('meta[name=theme-color]').forEach(m=>m.setAttribute('content', dark?'#0e0c0b':'#f6f1ea'));
  document.querySelectorAll('#themeSeg button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.v===(t||'auto')));
}
applyTheme(store.get('theme', null));
{ const ts=document.getElementById('themeSeg'); if(ts) ts.onclick=e=>{ const b=e.target.closest('button'); if(!b) return; const v=b.dataset.v==='auto'?null:b.dataset.v; store.set('theme', v); applyTheme(v); }; }

/* ================= music theory ================= */
const SHARP=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
const FLAT =['C','Db','D','Eb','E','F','Gb','G','Ab','A','Bb','B'];
const IDX={C:0,'C#':1,Db:1,D:2,'D#':3,Eb:3,E:4,Fb:4,'E#':5,F:5,'F#':6,Gb:6,G:7,'G#':8,Ab:8,A:9,'A#':10,Bb:10,B:11,Cb:11,'B#':0};
const FLAT_MAJ=new Set([5,10,3,8,1]), FLAT_MIN=new Set([2,7,0,5,10,3]);
const mod12 = n => ((n%12)+12)%12;
function parseKey(k){ const m=/^\s*([A-G][#b]?)(m(?!aj))?/.exec(k||''); if(!m) return null; return {r:IDX[m[1]], minor:!!m[2]}; }
function useFlats(r, minor){ return minor ? FLAT_MIN.has(mod12(r)) : FLAT_MAJ.has(mod12(r)); }
function keyName(r, minor){ return (useFlats(r,minor)?FLAT:SHARP)[mod12(r)] + (minor?'m':''); }
const CHORD_RE=/^[A-G][#b]?(?:maj|min|dim|aug|sus|add|m|M|º|°|\+|-|[0-9]|\(|\)|#|b)*(?:\/[A-G][#b]?[0-9]?)?$/;
function isChordTok(t){ const c=t.replace(/^[\(\[]+|[\)\]]+$/g,''); return !!c && CHORD_RE.test(c); }
function isMarkTok(t){ return /^[\(\)\|\-–—\/]+$/.test(t) || /^\(?\d+\s?[xX]\)?$/.test(t) || /^[xX]\d+$/.test(t); }
function isChordLine(s){ const t=s.trim().split(/\s+/); if(!t[0]) return false; let n=0; for(const x of t){ if(isChordTok(x)) n++; else if(!isMarkTok(x)) return false; } return n>0; }
function trChord(tok, semi, flats){
  return tok.replace(/([A-G][#b]?)/g, (m, n, off, str) => {
    const prev = off===0 ? '' : str[off-1];
    if(off!==0 && prev!=='/' && prev!=='(' && prev!=='[') return m;
    const i=IDX[n]; if(i==null) return m;
    return (flats?FLAT:SHARP)[mod12(i+semi)];
  });
}
function trLine(line, semi, flats){
  if(!semi && !flats) return line;
  let out='', re=/\S+/g, m;
  while((m=re.exec(line))){
    let pos=m.index; const tok=isChordTok(m[0]) ? trChord(m[0],semi,flats) : m[0];
    if(out.length && pos < out.length+1) pos = out.length+1;
    out += ' '.repeat(Math.max(0,pos-out.length)) + tok;
  }
  return out;
}
function firstChord(body){ for(const l of (body||'').split('\n')){ if(isChordLine(l)){ const t=l.trim().split(/\s+/).find(isChordTok); if(t) return t.replace(/^[\(\[]+/,''); } } return ''; }

/* ================= songs ================= */
const BASE = (window.SONGS||[]).map(s => ({...s, id:String(s.id), padAlt:s.padAlt||[], capo:s.capo||0, bpm:s.bpm||null}));
/* cifras baixadas: ficam guardadas no aparelho (wc:bodies), separadas do catálogo */
let BODIES = (()=>{ try{ return JSON.parse(localStorage.getItem('wc:bodies')||'{}')||{}; }catch(e){ return {}; } })();
function saveBodies(){ try{ localStorage.setItem('wc:bodies', JSON.stringify(BODIES)); return true; }catch(e){ console.error('bodies', e); return false; } }
/* diretório da comunidade (músicas novas que as pessoas criam no app) */
let COMM = store.get('comm', []);
let custom = uget('custom', []);
/* biblioteca: músicas do diretório que o usuário baixou para o app dele */
function seedLib(){ const ids=new Set(uget('favs',[])); uget('playlists',[]).forEach(p=>(p.items||[]).forEach(it=>ids.add(String(it.id)))); Object.keys(uget('overrides',{})).forEach(k=>ids.add(k));
  uget('recent',[]).forEach(r=>ids.add(String(r.id))); const L=[...ids]; uset('lib', L); return L; }
let lib = new Set((uget('lib', null) || seedLib()).map(String));
let recent = uget('recent', []);   // [{id, t}] últimas músicas abertas
const isDl = s => !!s && (s.custom || lib.has(s.id));
function saveLib(){ uset('lib', [...lib]); }
let SONGS = [];
let overrides = uget('overrides', {});
/* anotações e cores na letra: {{cor:texto}} — numa linha sozinha vira anotação */
const MARK_COLORS={vermelho:'#e5484d',azul:'#2f7ae5',verde:'#1f9d55',laranja:'#e8790c',roxo:'#8e4ec6',rosa:'#d6409f'};
const MARK_RE=/\{\{([a-zçãé]+):(.*?)\}\}/g;
const stripMarks = t => String(t||'').replace(MARK_RE,'$2');
function inlMarks(line){ let out='', last=0; line.replace(MARK_RE,(m,c,t,off)=>{ out+=esc(line.slice(last,off)); const col=MARK_COLORS[c]||c; out+=`<span class="mk" style="--mc:${col}">${esc(t)}</span>`; last=off+m.length; return m; }); return out+esc(line.slice(last)); }
let favs = new Set(uget('favs', []));
function toggleFav(id){ favs.has(id)?favs.delete(id):favs.add(id); uset('favs',[...favs]); }
const norm = s => (s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
function indexSong(s){ const hasBody=!!(s.body && s.body.trim()); s._q = norm(s.title+' '+s.artist); s._has = hasBody || (!s.custom && !s.comm && !!s.has && !s._ld);
    s._lines = hasBody ? stripMarks(s.body).split('\n').filter(l=>l.trim() && !isChordLine(l) && !/^\s*\[[^\]]*\]\s*$/.test(l)).map(l=>l.replace(/^!\s*/,'').trim()) : [];
    s._lyr = norm(s._lines.join(' ')).replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' '); }
function applyBody(s){ const B=BODIES[s.id]; s._ob = B ? B.b : ''; s._stale = !!B && B.h!==s.h; s._ld = !!B && !s._stale && !B.b.trim();
  const o=overrides[s.id]; s.body = (o && typeof o.body==='string') ? o.body : s._ob; indexSong(s); }
function commSongs(){ // músicas da comunidade, sem repetir as do catálogo nem as minhas
  const mine=new Set(custom.map(c=>c.cid).filter(Boolean)); const have=new Set(BASE.map(b=>norm(b.title)+'|'+norm(b.artist||'')+'|'+b.key));
  return (COMM||[]).filter(c=>c && c.uid && c.title && c.body && !mine.has(c.uid) && !have.has(norm(c.title)+'|'+norm(c.artist||'')+'|'+(c.key||'')))
    .map(c=>({ id:'c'+String(c.uid).replace(/\W/g,''), uid:c.uid, comm:true, by:c.by||'', title:c.title, artist:c.artist||'', key:c.key||'', pad:c.pad||'', padAlt:[],
      bpm:+c.bpm||null, capo:+c.capo||0, note:c.note||'', youtube:c.youtube||'', _ob:c.body, body:(overrides['c'+String(c.uid).replace(/\W/g,'')]||{}).body||c.body })); }
function rebuild(){
  BASE.forEach(applyBody);
  SONGS = BASE.concat(commSongs(), custom);
  SONGS.forEach(s => { if(!BASE.includes(s)) indexSong(s); });
  SONGS.sort((a,b)=> a.title.localeCompare(b.title,'pt',{sensitivity:'base'}) || (a.artist||'').localeCompare(b.artist||'','pt'));
  // versões: mesma música e mesmo artista, mudando tom/bpm/arranjo
  const G={}; SONGS.forEach(s=>{ s._gk = norm(s.title)+'|'+norm(s.artist||''); (G[s._gk]=G[s._gk]||[]).push(s); });
  Object.values(G).forEach(g=>{ g.sort((a,b)=>(+a.id||1e9)-(+b.id||1e9) || String(a.id).localeCompare(String(b.id))); g.forEach((s,i)=>{ s._grp=g; s._ver=i+1; }); });
}
rebuild();
/* baixar cifras do diretório */
const needsBody = s => !!s && !s.custom && !s.comm && !!s.has && (!s._ob || s._stale) && !(s._ld);
const BODY_REQ = {};
function parseTxt(t){ const out=[]; let head=true; for(const l of String(t).replace(/\r/g,'').split('\n')){ if(head && /^@\w+/.test(l)) continue; head=false; out.push(l.replace(/\s+$/,'')); }
  while(out.length && !out[0].trim()) out.shift(); while(out.length && !out[out.length-1].trim()) out.pop(); return out.join('\n'); }
function ensureBody(s){ if(!needsBody(s)) return Promise.resolve(s);
  if(BODY_REQ[s.id]) return BODY_REQ[s.id];
  return BODY_REQ[s.id] = fetch('cifras/'+encodeURIComponent(s.file)+'?h='+s.h).then(r=>{ if(!r.ok) throw new Error('HTTP '+r.status); return r.text(); })
    .then(t=>{ BODIES[s.id]={h:s.h, b:parseTxt(t)}; saveBodies(); applyBody(s); return s; })
    .catch(e=>{ if(s._ob) return s; throw new Error('offline'); })
    .finally(()=>{ delete BODY_REQ[s.id]; }); }
async function fetchBodies(list, onStep){ const q=list.filter(needsBody); let done=0, fail=0;
  const work=async()=>{ while(q.length){ const s=q.shift(); try{ await ensureBody(s); }catch(e){ fail++; } done++; if(onStep) onStep(done); } };
  await Promise.all([work(),work(),work(),work(),work(),work()]); return {done, fail}; }
const songById = id => SONGS.find(x=>x.id===String(id));
/* coloca músicas no "meu app" (e já baixa a cifra para usar sem internet) */
async function addToLib(ids, quiet){ const L=[...new Set(ids.map(String))].map(songById).filter(Boolean); const novas=L.filter(s=>!isDl(s));
  novas.forEach(s=>lib.add(s.id)); if(novas.length) saveLib();
  if(!quiet && novas.length) toast(novas.length===1?`Baixando “${novas[0].title}”…`:`Baixando ${novas.length} músicas…`);
  const r=await fetchBodies(L);
  if(!quiet){ if(r.fail) toast(`${novas.length-r.fail} baixada(s) · ${r.fail} sem internet (baixam quando a conexão voltar)`); else if(novas.length) toast(novas.length===1?`“${novas[0].title}” está no seu app ✔`:`${novas.length} músicas baixadas para o seu app ✔`); }
  refreshAfterLib(); return novas.length; }
function removeFromLib(id){ const s=songById(id); if(!s) return; lib.delete(s.id); saveLib();
  const others=profiles.some(p=>p!==profile && (store.get('u:'+p+':lib',[])||[]).map(String).includes(s.id)); if(!others && BODIES[s.id]){ delete BODIES[s.id]; saveBodies(); }
  refreshAfterLib(); toast(`“${s.title}” saiu do seu app (continua no diretório)`); }
function refreshAfterLib(){ if(typeof renderList==='function' && !document.body.classList.contains('song-open')){ if(view==='home') renderHome(); else if(view==='songs') renderList(); }
  if(cur && typeof renderDlBar==='function') renderDlBar(); }
// cifras que faltam (ex.: biblioteca veio de outro aparelho pela conta Google) baixam em segundo plano
function syncLibBodies(){ if(!navigator.onLine) return; const L=[...lib].map(songById).filter(needsBody); if(L.length) fetchBodies(L).then(()=>{ if(view==='songs' && !cur) renderList(); }); }
function addRecent(id){ recent=[{id:String(id), t:Date.now()}].concat(recent.filter(r=>String(r.id)!==String(id))).slice(0,30); uset('recent', recent); }
const ov = s => overrides[s.id] || {};
const capoOf = s => { const o=ov(s); return o.capo!=null ? o.capo : (s.capo||0); };
const bpmOf  = s => ov(s).bpm || s.bpm || null;
const noteOf = s => { const o=ov(s); return o.note!=null ? o.note : (s.note||''); };
const ytOf   = s => ov(s).youtube || s.youtube || '';
function saveOverrides(){ return uset('overrides', overrides); }
function setOv(id, patch){ const o={...(overrides[id]||{}), ...patch};
  Object.keys(o).forEach(k=>{ if(o[k]===undefined || o[k]==='' && k!=='note') delete o[k]; });
  if(Object.keys(o).length) overrides[id]=o; else delete overrides[id]; return saveOverrides(); }

/* ================= prefs / state ================= */
const prefs = store.get('prefs', {});
/* computador fraco (ex.: Celeron): modo leve tira efeitos e deixa o áudio com mais folga */
const LOW_POWER = (navigator.hardwareConcurrency||8)<=2 || (navigator.deviceMemory && navigator.deviceMemory<=4);
const isLite = () => prefs.perf==='lite' || (prefs.perf!=='normal' && LOW_POWER);
document.documentElement.classList.toggle('lite', isLite());
if(!prefs.view) prefs.view={txt:'cifra', metro:1, pad:1};
if(prefs.snd==='google') prefs.snd='beep2';
if(prefs.snd==='wood') prefs.snd='block';
Object.entries({font:15, sig:4, sub:1, snd:'soft', accent:1, mvol:.7, pvol:.55, tone:'warm', third:0}).forEach(([k,v])=>{ if(prefs[k]==null) prefs[k]=v; });
function savePrefs(){ store.set('prefs', prefs); }
document.documentElement.style.setProperty('--fs', prefs.font+'px');
let cur=null, semi=0, bpm=120, filter='all', visible=[];

/* ================= profile UI ================= */
function renderProfileBtn(){ const b=$('#profBtn'); b.textContent=(profile.trim()[0]||'?').toUpperCase(); b.title='Usuário: '+profile; }
function renderProfiles(){
  const L=$('#profList'); L.innerHTML='';
  profiles.forEach(p=>{
    const row=document.createElement('div'); row.className='prow'+(p===profile?' on':'');
    row.innerHTML=`<button class="pick"><span class="av"></span><span class="nm"></span>${p===profile?'<span class="tag ok">em uso</span>':''}</button><button class="mini ren" title="Renomear">✎</button>${profiles.length>1?'<button class="mini del" title="Excluir">🗑</button>':''}`;
    row.querySelector('.av').textContent=(p[0]||'?').toUpperCase(); row.querySelector('.nm').textContent=p;
    row.querySelector('.pick').onclick=()=>switchProfile(p);
    row.querySelector('.ren').onclick=()=>{ const n=(prompt('Novo nome do usuário:', p)||'').trim(); if(!n||n===p) return; if(profiles.includes(n)) return toast('Já existe um usuário com esse nome');
      ['overrides','custom','padchoice','playlists','favs','padcfg','padsong','lib','recent','padkey'].forEach(k=>{ const v=store.get('u:'+p+':'+k,null); if(v!=null){ store.set('u:'+n+':'+k,v); store.del('u:'+p+':'+k);} });
      profiles=profiles.map(x=>x===p?n:x); store.set('profiles',profiles); if(profile===p){ profile=n; store.set('profile',n);} renderProfiles(); renderProfileBtn(); };
    const d=row.querySelector('.del'); if(d) d.onclick=()=>{ if(!confirm(`Excluir o usuário "${p}" e tudo que ele salvou neste aparelho?`)) return;
      ['overrides','custom','padchoice','playlists','favs','padcfg','padsong','lib','recent','padkey'].forEach(k=>{ store.del('u:'+p+':'+k); if(syncHook) syncHook('u:'+p+':'+k); }); profiles=profiles.filter(x=>x!==p); store.set('profiles',profiles);
      if(profile===p) switchProfile(profiles[0]); else renderProfiles(); };
    L.appendChild(row);
  });
}
function switchProfile(p, quiet){ profile=p; store.set('profile',p); overrides=uget('overrides',{}); favs=new Set(uget('favs',[])); custom=uget('custom',[]); playlists=uget('playlists',[]); lib=new Set((uget('lib',null)||seedLib()).map(String)); recent=uget('recent',[]); plCtx=null; rebuild(); syncLibBodies(); if(view==='pl') renderPlaylists(); if(view==='home') renderHome();
  renderProfileBtn(); renderProfiles(); if(cur){ const id=cur.id; const s=SONGS.find(x=>x.id===id); if(s) openSong(id,false); else closeSong(); } else renderList(); if(!quiet) toast('Usuário: '+p); }
$('#profBtn').onclick=()=>{ renderProfiles(); openPanel('#profPanel'); };
$('#profAdd').onclick=()=>{ const n=($('#profName').value||'').trim(); if(!n) return; if(profiles.includes(n)) return toast('Esse nome já existe');
  profiles.push(n); store.set('profiles',profiles); $('#profName').value=''; switchProfile(n); };
$('#profName').addEventListener('keydown',e=>{ if(e.key==='Enter') $('#profAdd').click(); });
$('#exportBtn').onclick=()=>{ const data={app:'worship-church', v:2, profile, overrides, custom, playlists, favs:[...favs], padchoice:uget('padchoice',{}), padcfg:uget('padcfg',null), padsong:uget('padsong',{}), padkey:uget('padkey',{}), lib:[...lib], exported:new Date().toISOString()};
  download(`worship-church-${slug(profile)}.json`, JSON.stringify(data,null,1), 'application/json'); };
$('#importBtn').onclick=()=>$('#importFile').click();
$('#importFile').onchange=async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f) return;
  try{ const d=JSON.parse(await f.text()); if(!d||!d.overrides&&!d.playlists&&!d.custom) throw 0;
    if(!confirm(`Importar os dados de "${d.profile}" para o usuário "${profile}"? Os ajustes deste usuário serão mesclados.`)) return;
    overrides={...overrides, ...(d.overrides||{})}; const ids=new Set(custom.map(c=>c.id)); (d.custom||[]).forEach(c=>{ if(!ids.has(c.id)) custom.push(c); });
    (d.favs||[]).forEach(x=>favs.add(x)); uset('favs',[...favs]); (d.lib||[]).forEach(x=>lib.add(String(x))); saveLib();
    const pids=new Set(playlists.map(p=>p.id)); (d.playlists||[]).forEach(p=>{ if(!pids.has(p.id)) playlists.push(p); }); savePlaylists();
    uset('overrides',overrides); uset('custom',custom); uset('padchoice',{...uget('padchoice',{}), ...(d.padchoice||{})}); if(d.padcfg) uset('padcfg',d.padcfg); if(d.padsong) uset('padsong',{...uget('padsong',{}), ...d.padsong}); if(d.padkey) uset('padkey',{...uget('padkey',{}), ...d.padkey}); rebuild(); syncLibBodies(); renderList(); toast('Dados importados ✔');
  }catch(err){ toast('Arquivo inválido'); } };

/* ================= library ================= */
function renderList(){
  const raw=$('#q').value.trim(), q = norm(raw);
  $('#qClear').style.display = q ? 'block':'none';
  const kfOn=!!$('#keyFilter').value; $('#keyFilter').classList.toggle('on',kfOn);
  const words = q.split(/\s+/).filter(Boolean);
  const kf=$('#keyFilter').value;
  const keyOk = s => { if(!kf) return true; const ek=effKey(s); if(!ek) return false; if(kf.startsWith('~')){ const k=parseKey(kf.slice(1)); return tonalId(ek)===tonalId(k); } const k=parseKey(kf); return mod12(ek.r)===mod12(k.r) && ek.minor===k.minor; };
  const okFilter0 = s => filter==='all' || (filter==='fav' ? favs.has(s.id) : (filter==='cifra'? s._has : filter==='minhas' ? (s.custom || overrides[s.id]) : !s._has));
  const okFilter = s => okFilter0(s) && keyOk(s);
  const dir = libMode==='dir'; const pool = dir ? SONGS : SONGS.filter(isDl);
  let byTitle = pool.filter(s => okFilter(s) && words.every(w => s._q.includes(w)));
  // search inside the lyrics (phrase first, then all words)
  let byLyric=[];
  const phrase = q.replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
  if(phrase.length>=3){ const ids=new Set(byTitle.map(s=>s.id));
    byLyric = pool.filter(s => !ids.has(s.id) && okFilter(s) && s._lyr && (s._lyr.includes(phrase) || words.every(w=>s._lyr.includes(w)))); }
  { const seen=new Set(); const uniq=s=>{ if(seen.has(s._gk)) return false; seen.add(s._gk); return true; };
    byTitle=byTitle.filter(uniq); byLyric=byLyric.filter(uniq); visible=byTitle.concat(byLyric); }
  renderLibSeg();
  $('#count').textContent = (dir?'Diretório: ':'No meu app: ') + (kfOn && !q ? `${visible.length} música${visible.length===1?'':'s'} em ${$('#keyFilter').selectedOptions[0].textContent}` : q ? `${byTitle.length} no título/artista` + (byLyric.length?` · ${byLyric.length} na letra`:'') : visible.length + (visible.length===1?' música':' músicas')) + (profiles.length>1?` · usuário ${profile}`:'');
  const L = $('#list'); L.innerHTML='';
  if(!visible.length){
    if(!dir && !q && !kfOn && filter==='all'){ L.innerHTML = '<div class="empty">Você ainda não baixou nenhuma música.<br>Abra o <b>Diretório</b>, busque a música e toque em <b>⬇</b> para ela entrar no seu app.<br><br><button class="btn primary" id="goDir">🌐 Abrir o diretório</button></div>'; $('#goDir').onclick=()=>setLibMode('dir'); return; }
    L.innerHTML = dir ? '<div class="empty">Nenhuma música encontrada no diretório.<br>Tente outra palavra, ou crie uma nova no botão “Nova música”.</div>'
      : `<div class="empty">Nenhuma música encontrada no seu app.<br><button class="btn primary" id="goDir">🌐 Procurar ${q?'“'+esc(raw)+'” ':''}no diretório</button></div>`;
    const g=$('#goDir'); if(g) g.onclick=()=>setLibMode('dir'); return; }
  const frag=document.createDocumentFragment();
  const item = (s, snippet) => {
    const o = ov(s), pk = parseKey(s.key);
    const k = pk ? keyName(pk.r+(o.semi||0), pk.minor) : '–';
    const b = bpmOf(s);
    const el=document.createElement('button'); el.className='item';
    const grp=(s._grp||[s]), nv=dir?grp.length:grp.filter(isDl).length, got=grp.some(isDl);
    el.innerHTML = `<div class="k">${k}</div><div class="t"><b></b><span></span>${snippet?'<em class="snip"></em>':''}</div><div class="m">${b?`<span class="bpm">${b}</span> bpm`:'<span>sem bpm</span>'}<br>${s.medley?'<span class="tag mine">medley</span>':s.custom?'<span class="tag mine">minha</span>':s.comm?'<span class="tag comm" title="Enviada por '+esc(s.by||'alguém')+'">comunidade</span>':''}${overrides[s.id]?' <span class="tag mine" title="Você personalizou">✎</span>':''}${nv>1?` <span class="tag ver">${nv} versões</span>`:''}</div>`;
    el.querySelector('b').textContent = s.title; if(favs.has(s.id)) el.querySelector('b').insertAdjacentHTML('afterbegin','<span class="favstar">★</span> ');
    el.querySelector('.t span').textContent = s.artist || '—';
    if(snippet) el.querySelector('.snip').innerHTML = snippet;
    el.onclick = () => openSong(s.id);
    if(dir && !s.custom){ const row=document.createElement('div'); row.className='irow'; row.appendChild(el);
      const d=document.createElement('button'); d.className='dlb'+(got?' got':''); d.setAttribute('aria-label', got?'Já está no seu app':'Baixar para o meu app');
      d.innerHTML = got ? '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg>' : DL_SVG+'<span class="dlt">Baixar</span>'; d.title = got?'Já está no seu app':'Baixar para o meu app';
      d.onclick = async () => { if(got){ toast('Já está no seu app — toque na música para abrir'); return; } d.disabled=true; d.classList.add('ld'); d.innerHTML=''; await addToLib([s.id]); };
      row.appendChild(d); frag.appendChild(row); }
    else frag.appendChild(el);
  };
  if(prefs.groupArtist && !q){
    const groups=new Map(); byTitle.forEach(s=>{ const a=(s.medley?'Medleys':(s.artist||'Sem artista')).trim(); const k=norm(a); if(!groups.has(k)) groups.set(k,{name:a,list:[]}); groups.get(k).list.push(s); });
    [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,'pt',{sensitivity:'base'})).forEach(g=>{
      const h=document.createElement('div'); h.className='list-h art'; h.innerHTML=`<b></b><span>${g.list.length}</span>`; h.querySelector('b').textContent=g.name; frag.appendChild(h); g.list.forEach(s=>item(s)); });
  } else byTitle.forEach(s=>item(s));
  if(byLyric.length){ const h=document.createElement('div'); h.className='list-h'; h.textContent=`Encontrado na letra (${byLyric.length})`; frag.appendChild(h);
    byLyric.forEach(s=>item(s, lyricSnippet(s, phrase, words))); }
  L.appendChild(frag);
}
function lyricSnippet(s, phrase, words){
  const clean = l => norm(l).replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ');
  let line = s._lines.find(l=>clean(l).includes(phrase)) || s._lines.find(l=>words.some(w=>clean(l).includes(w))) || '';
  let h=esc(line);
  // highlight matched words (accent-insensitive)
  const n=norm(line); const marks=[];
  (n.includes(phrase)?[phrase]:words).forEach(w=>{ let i=n.indexOf(w); while(i>=0 && w){ marks.push([i,i+w.length]); i=n.indexOf(w,i+w.length); } });
  if(marks.length && n.length===line.length){ marks.sort((a,b)=>a[0]-b[0]); let out='',p=0; marks.forEach(([a,b])=>{ if(a<p) return; out+=esc(line.slice(p,a))+'<mark>'+esc(line.slice(a,b))+'</mark>'; p=b; }); h=out+esc(line.slice(p)); }
  return '“'+h+'”';
}
$('#q').addEventListener('input', renderList);
const DL_SVG='<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>';
let libMode = store.get('libMode', 'mine'); if(libMode!=='dir') libMode='mine';
function setLibMode(m){ libMode=m; store.set('libMode', m); window.scrollTo(0,0); if(m==='dir') commRefresh(); renderList(); }
function renderLibSeg(){ const n=SONGS.filter(isDl).length, nd=new Set(SONGS.map(s=>s._gk)).size;
  $('#libSeg').innerHTML=`<button data-m="mine" aria-pressed="${libMode==='mine'}">📥 Baixadas <small>${n}</small></button><button data-m="dir" aria-pressed="${libMode==='dir'}">🌐 Diretório <small>${nd}</small></button>`;
  $('#q').placeholder = libMode==='dir' ? 'Buscar no diretório (música ou artista)…' : 'Buscar nas minhas músicas, artista ou trecho da letra…'; }
$('#libSeg').onclick=e=>{ const b=e.target.closest('button[data-m]'); if(b && b.dataset.m!==libMode) setLibMode(b.dataset.m); };
(function(){ const sel=$('#keyFilter'); let h='<option value="">Todos os tons</option><optgroup label="Tom exato">';
  for(let i=0;i<12;i++) h+=`<option value="${SHARP[i]}">${keyName(i,false)}</option>`; for(let i=0;i<12;i++) h+=`<option value="${SHARP[i]}m">${keyName(i,true)}</option>`;
  h+='</optgroup><optgroup label="Tom + relativo (mesmas notas)">'; for(let i=0;i<12;i++) h+=`<option value="~${SHARP[i]}">${keyName(i,false)} / ${keyName(i-3,true)}</option>`; h+='</optgroup>';
  sel.innerHTML=h; sel.value=store.get('keyFilter',''); sel.onchange=()=>{ store.set('keyFilter',sel.value); renderList(); }; })();
$('#groupBtn').onclick=()=>{ prefs.groupArtist=prefs.groupArtist?0:1; savePrefs(); syncGroupBtn(); renderList(); };
function syncGroupBtn(){ $('#groupBtn').setAttribute('aria-pressed', !!prefs.groupArtist); }
syncGroupBtn();
$('#qClear').onclick = () => { $('#q').value=''; renderList(); $('#q').focus(); };
$('#chips').onclick = e => { const b=e.target.closest('.chip'); if(!b) return; filter=b.dataset.f; $$('.chip').forEach(c=>c.setAttribute('aria-pressed', c===b)); renderList(); };

/* ================= song view ================= */
let plCtx=null; // {pl, idx} when a song is opened from a playlist
function openSong(id, push=true, ctxPl){
  id=String(id); const s = SONGS.find(x=>x.id===id); if(!s) return;
  if(needsBody(s)){ // música do diretório que ainda não está no aparelho: baixa a cifra antes de abrir
    toast('Abrindo “'+s.title+'”…');
    ensureBody(s).then(()=>openSong(id, push, ctxPl)).catch(()=>toast('Sem internet — “'+s.title+'” ainda não foi baixada para este aparelho'));
    return; }
  addRecent(id);
  if(ctxPl!==undefined) plCtx=ctxPl; else if(plCtx && !(plCtx.pl.items[plCtx.idx] && plCtx.pl.items[plCtx.idx].id===id)) plCtx=null;
  const wasSong = cur ? cur.id : null;
  cur = s; const o = ov(s);
  const it = plCtx ? plCtx.pl.items[plCtx.idx] : null;
  semi = it && it.semi!=null ? it.semi : (o.semi||0); bpm = bpmOf(s) || 120;
  renderPlBar();
  document.body.classList.add('song-open'); if(typeof syncNav==='function') syncNav();
  if(push) history.pushState({id}, '', '#m'+id);
  $('#tTitle').textContent = s.title; $('#tArtist').textContent = s.artist;
  $('#sTitle').textContent = s.title; $('#sArtist').textContent = s.artist;
  document.title = s.title + ' · Worship Church';
  buildKeySelect(); renderSong(); updateBpm(false); updatePadLabel();
  window.scrollTo(0,0);
  if(plCtx && wasSong && wasSong!==s.id){ // moving inside a playlist
    if(pad.on){ if(prefs.autoPad) pad.retune(true); else pad.stop(); }
    if(metro.on && !prefs.autoMetro){ metro.stop(); if(typeof syncStageMetro==='function') syncStageMetro(); }
  } else if(pad.on) pad.retune(true);
}
function closeSong(push=true){
  document.body.classList.remove('song-open'); cur=null; document.title='Worship Church'; if(typeof syncNav==='function') syncNav();
  if(push) history.pushState({}, '', location.pathname+location.search);
  metro.stop(); pad.stop(); renderList();
}
$('#homeBtn').onclick = () => { closeSong(false); history.pushState({}, '', location.pathname+location.search); window.scrollTo(0,0); };
$('#songBack').onclick = () => $('#backBtn').click();
$('#songHome').onclick = () => { closeSong(false); history.pushState({}, '', location.pathname+location.search); setView('home'); window.scrollTo(0,0); };
$('#backBtn').onclick = () => { if(history.state && history.state.id) history.back(); else closeSong(); };
window.addEventListener('popstate', e => { const id = e.state && e.state.id; if(id) openSong(id,false); else if(cur) closeSong(false); });

function curKey(){ const pk=parseKey(cur.key); return pk ? {r:pk.r+semi, minor:pk.minor} : null; }
/* chords are written for shapes (key − song capo); user capo changes the shapes shown */
function displayShift(){ return semi + (cur.capo||0) - capoOf(cur); }
function shapesKey(){ const k=curKey(); return k ? {r:k.r-capoOf(cur), minor:k.minor} : null; }
function writtenFlats(){ const k=shapesKey(); return k ? useFlats(k.r,k.minor) : false; }
function buildKeySelect(){
  const sel=$('#keySel'); sel.innerHTML='';
  const pk=parseKey(cur.key), has=!!pk;
  ['#keyDown','#keyUp','#keySel'].forEach(q=>$(q).disabled=!has);
  if(!has){ sel.innerHTML='<option>–</option>'; return; }
  for(let i=-5;i<=6;i++){ const op=document.createElement('option'); op.value=i; op.textContent = keyName(pk.r+i, pk.minor) + (i===0?' ★':''); sel.appendChild(op); }
  sel.value = String(semi);
}
const normSemi = v => { v = mod12(v+5)-5; return v; };
$('#keySel').onchange = e => setSemi(parseInt(e.target.value,10));
$('#keyDown').onclick = () => setSemi(semi-1);
$('#keyUp').onclick = () => setSemi(semi+1);
function renderVersions(s){ const b=$('#verBar'); const g=s._grp||[s];
  if(g.length<2){ b.style.display='none'; b.innerHTML=''; return; }
  b.style.display=''; b.innerHTML=`<label class="vl" for="verSel">${g.length} versões</label><select id="verSel" class="versel" aria-label="Escolher versão">`+g.map(v=>{ const pk=parseKey(v.key); const bp=bpmOf(v);
    return `<option value="${v.id}" ${v.id===s.id?'selected':''}>Versão ${v._ver} — ${pk?keyName(pk.r,pk.minor):'–'}${bp?' · '+bp+' bpm':''}${v.capo?' · capo '+v.capo:''}${v.comm?' · comunidade':''}${isDl(v)?'':' · ☁'}</option>`; }).join('')+`</select>`;
  $('#verSel').onchange=e=>{ const id=e.target.value; if(id!==String(s.id)) openSong(id,true,plCtx&&plCtx.pl.items[plCtx.idx]&&plCtx.pl.items[plCtx.idx].id===id?plCtx:null); }; }
function renderDlBar(){ const b=$('#dlBar'); if(!b||!cur) return; const s=cur;
  if(isDl(s) || s.medley){ b.innerHTML=''; b.style.display='none'; return; }
  b.style.display=''; b.innerHTML=`<div><b>Esta música está no diretório</b><small>${s.comm?'Enviada por '+esc(s.by||'alguém da comunidade')+'. ':''}Baixe para ela aparecer nas suas músicas e funcionar sem internet.</small></div><button class="btn primary" id="dlNow">⬇ Baixar para o meu app</button>`;
  $('#dlNow').onclick=async()=>{ $('#dlNow').disabled=true; await addToLib([s.id]); renderDlBar(); renderSong(); }; }
/* capotraste: o tom que soa não muda; os acordes viram as formas do tom − casas */
function setCapo(v){ if(!cur) return; v=Math.max(0,Math.min(11,v)); setOv(cur.id,{capo: v!==(cur.capo||0)?v:undefined}); renderSong(); if($('#stage').classList.contains('open')) stageRender();
  const k=curKey(), wk=shapesKey(); if(k) toast(v?`Capo na ${v}ª casa: acordes em ${keyName(wk.r,wk.minor)} (soa em ${keyName(k.r,k.minor)})`:`Sem capotraste: acordes em ${keyName(k.r,k.minor)}`); }
$('#capoDown').onclick=()=>setCapo(capoOf(cur)-1);
$('#capoUp').onclick=()=>setCapo(capoOf(cur)+1);
function setSemi(v){ semi=normSemi(v); if(plCtx){ plCtx.pl.items[plCtx.idx].semi=semi; savePlaylists(); } else setOv(cur.id,{semi: semi||undefined}); buildKeySelect(); renderSong(); updatePadLabel(); if(pad.on) pad.retune(); }
$('#resetBtn').onclick = () => { if(!overrides[cur.id]) return toast('Já está no original');
  if(!confirm('Voltar tom, capo, BPM, pad, observação, letra e anotações para o original?')) return;
  delete overrides[cur.id]; saveOverrides(); rebuild(); const pc=uget('padchoice',{}); delete pc[cur.id]; uset('padchoice',pc); const pk=uget('padkey',{}); delete pk[cur.id]; uset('padkey',pk); openSong(cur.id,false); toast('Original restaurado'); };
$('#fontDown').onclick = () => prefs.layout==='fit' ? fitAdj(-1) : setFont(prefs.font-1);
$('#fontUp').onclick = () => prefs.layout==='fit' ? fitAdj(1) : setFont(prefs.font+1);
function fitAdj(d){ prefs.fitAdj=Math.max(-12,Math.min(30,prefs.fitAdj+d)); savePrefs(); applySongLayout(); if(prefs.fitAdj>0) toast('Letra maior que o encaixe — pode ficar uma parte fora da tela ('+(prefs.fitAdj>0?'+':'')+prefs.fitAdj+')'); }
$('#layoutSeg').onclick=e=>{ const b=e.target.closest('button'); if(b) setLayout(b.dataset.v); };
function setFont(v){ prefs.font=Math.max(10,Math.min(32,v)); savePrefs(); document.documentElement.style.setProperty('--fs', prefs.font+'px'); }

const YT_ICO='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M23 7.2a3 3 0 0 0-2.1-2.1C19 4.6 12 4.6 12 4.6s-7 0-8.9.5A3 3 0 0 0 1 7.2 31 31 0 0 0 .6 12a31 31 0 0 0 .4 4.8 3 3 0 0 0 2.1 2.1c1.9.5 8.9.5 8.9.5s7 0 8.9-.5a3 3 0 0 0 2.1-2.1 31 31 0 0 0 .4-4.8 31 31 0 0 0-.4-4.8zM9.7 15.1V8.9l5.4 3.1-5.4 3.1z"/></svg>';
function ytUrl(s){
  const y=ytOf(s);
  if(y) return /^https?:/.test(y) ? y : 'https://www.youtube.com/watch?v='+y;
  const t=s.title.replace(/\((simplificada)\)/i,'').replace(/\s+/g,' ').trim();
  return 'https://www.youtube.com/results?search_query='+encodeURIComponent(t+' '+(s.artist||'')).replace(/%20/g,'+');
}
function esc(s){ return String(s).replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
function chordHTML(line){ return esc(line).replace(/\S+/g, t => isChordTok(t.replace(/&amp;/g,'&')) ? `<span class="ch">${t}</span>` : t); }
function renderCifra(body, shift, flats){
  const items=[];
  for(const raw of body.split('\n')){
    const line=raw.replace(/\s+$/,'');
    if(!line.trim()){ items.push({t:'gap', h:'<div class="gap"></div>'}); continue; }
    const an=/^\s*\{\{([a-zçãé]+):(.*)\}\}\s*$/.exec(line);
    if(an){ items.push({t:'nt', h:`<div class="ln"><span class="anot" style="--mc:${MARK_COLORS[an[1]]||an[1]}">✎ ${esc(an[2].trim())}</span></div>`}); continue; }
    if(line.startsWith('!')){ items.push({t:'nt', h:`<div class="ln"><span class="nt">${inlMarks(line.slice(1).trim())}</span></div>`}); continue; }
    const sm=/^\s*\[([^\]]+)\]\s*(.*)$/.exec(line);
    if(sm){ const rest=sm[2]||''; let r='';
      if(rest && isChordLine(rest)) r=`<span class="rest">${chordHTML(trLine(rest,shift,flats))}</span>`; else if(rest) r=`<span class="rep">${inlMarks(rest)}</span>`;
      items.push({t:'sec', h:`<div class="sec">${esc(sm[1])}${r}</div>`}); continue; }
    if(isChordLine(line)){ items.push({t:'ch', h:`<div class="ln chl">${chordHTML(trLine(line,shift,flats))}</div>`}); continue; }
    items.push({t:'ly', h:`<div class="ln ly">${inlMarks(line)}</div>`});
  }
  // keep a chord line glued to its lyric line (and a section title to what follows) so columns never split them
  const out=[];
  for(let i=0;i<items.length;i++){
    const it=items[i];
    if(it.t==='ch' && items[i+1] && items[i+1].t==='ly'){ out.push('<div class="pair">'+it.h+items[i+1].h+'</div>'); i++; continue; }
    out.push(it.h);
  }
  return out.join('');
}

/* ---------- encaixe: rolar vs. caber na tela ---------- */
if(!prefs.layout || !prefs.layoutMig25){ if(!prefs.layoutMig25 && innerWidth>=900) prefs.layout='fit'; if(!prefs.layout) prefs.layout='scroll'; prefs.layoutMig25=1; }
if(prefs.fitAdj==null) prefs.fitAdj=0;
if(prefs.stageLayout==null) prefs.stageLayout='fit';
// Finds the largest font (and number of columns) that shows the whole song inside box w×h.
function fitInto(el, w, h, adj){
  el.classList.add('fit'); el.style.height=h+'px'; el.style.width=w+'px';
  // widest chord/lyric line, in characters (monospace)
  const maxChars=Math.max(8,...[...el.querySelectorAll('.ln')].filter(l=>l.offsetParent!==null).map(l=>l.textContent.replace(/\s+$/,'').length));
  const probe=document.createElement('span'); probe.textContent='0'.repeat(20); probe.style.cssText='position:absolute;visibility:hidden;white-space:pre;font-family:var(--mono)'; el.appendChild(probe);
  const charW=f=>{ el.style.fontSize=f+'px'; return probe.getBoundingClientRect().width/20; };
  const tryF=(f,n)=>{ const cw=charW(f); el.style.columnCount=n; const gap=1.6*f, colW=(el.clientWidth-gap*(n-1))/n;
    if(maxChars*cw > colW) return false; return el.scrollWidth<=el.clientWidth+1; };
  let best=null;
  for(let n=1;n<=6;n++){
    let lo=7, hi=56; if(!tryF(lo,n)) continue;
    while(hi-lo>0.5){ const mid=(lo+hi)/2; if(tryF(mid,n)) lo=mid; else hi=mid; }
    if(!best || lo>best.f+0.4) best={f:lo,n};
  }
  let ok=true;
  if(!best){ ok=false; const cw=charW(9); best={f:9, n:Math.max(1,Math.floor((el.clientWidth+14)/(maxChars*cw+14)))}; }
  probe.remove();
  const f=Math.max(7, Math.floor((best.f+adj)*2)/2);
  el.style.fontSize=f+'px'; el.style.columnCount=best.n;
  el.classList.toggle('overflow', !ok || adj>0);
  el.dataset.fit=`${best.n} coluna${best.n>1?'s':''} · ${f}px`+(ok?'':' (música longa: arraste para o lado)');
  return best;
}
function unfit(el){ el.classList.remove('fit'); el.style.height=''; el.style.width=''; el.style.fontSize=''; el.style.columnCount=''; }
function applySongLayout(){
  const el=$('#cifra'), sheet=el.parentElement; if(!cur) return;
  document.body.classList.toggle('fitmode', prefs.layout==='fit');
  $$('#layoutSeg button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.v===prefs.layout));
  if(prefs.layout!=='fit' || !cur._has){ unfit(el); sheet.style.height=''; $('#fitInfo').textContent=''; return; }
  const top=$('.top').getBoundingClientRect().height, dock=$('#dock').getBoundingClientRect().height||0;
  let H=Math.max(220, window.innerHeight-top-dock-18);
  if(document.body.classList.contains('wide')){ const st=sheet.getBoundingClientRect().top+window.scrollY; if(st < window.innerHeight*0.6) H=Math.max(260, window.innerHeight-st-14); }
  sheet.style.height=H+'px';
  const cs=getComputedStyle(sheet), padX=parseFloat(cs.paddingLeft)+parseFloat(cs.paddingRight), padY=parseFloat(cs.paddingTop)+parseFloat(cs.paddingBottom);
  const r=fitInto(el, sheet.clientWidth-padX, H-padY-2, prefs.fitAdj);
  $('#fitInfo').textContent='Encaixado: '+el.dataset.fit;
}
function scrollToSheet(){ const sh=$('.sheet'); const top=$('.top').getBoundingClientRect().height; window.scrollTo({top: sh.getBoundingClientRect().top+window.scrollY-top-8, behavior:'smooth'}); }
function setLayout(v){ prefs.layout=v; savePrefs(); applySongLayout(); if(v==='fit' && !document.body.classList.contains('wide')) scrollToSheet(); }
let fitT=0; window.addEventListener('resize',()=>{ clearTimeout(fitT); fitT=setTimeout(()=>{ if(typeof applyShell==='function') applyShell(); if(cur) applySongLayout(); if($('#stage').classList.contains('open')) applyStageLayout(); },150); });
function renderSong(){
  const s=cur, k=curKey(), capo=capoOf(s), o=ov(s);
  const facts=[['Tom', k? keyName(k.r,k.minor) : '—']];
  if(semi) facts.push(['Original', keyName(parseKey(s.key).r, parseKey(s.key).minor)]);
  facts.push(['BPM', bpm + (bpmOf(s)? '' : '*')]);
  facts.push(['Pad', (padNote()||'—')+(padFixed(s)?' 📌':'')]);
  if(capo) facts.push(['Capo', capo+'ª casa']);
  renderVersions(s); renderDlBar();
  $('#facts').innerHTML = facts.map(([a,b])=>`<div class="fact${a==='Pad'?' fpad':''}" ${a==='Pad'?'title="Trocar o tom do pad desta música"':''}><span>${a}</span><b>${esc(b)}</b></div>`).join('') + (overrides[s.id]?'<div class="fact mine">✎ personalizado por '+esc(profile)+'</div>':'');
  const note=noteOf(s);
  $('#sNote').innerHTML = note ? `<div class="notebox">${esc(note)}</div>` : '';
  $('#capoVal').textContent=capo; $('#capoDown').disabled=capo<=0;
  const ci=$('#capoInfo');
  if(capo && k){ const wk=shapesKey(); ci.innerHTML=`Acordes em <b>${keyName(wk.r,wk.minor)}</b> com capotraste na <b>${capo}ª casa</b> — soa em <b>${keyName(k.r,k.minor)}</b>.`; } else if(k && (s.capo||0)) ci.innerHTML=`Acordes reais (sem capotraste), soando em <b>${keyName(k.r,k.minor)}</b>.`; else ci.innerHTML='';
  const box=$('#cifra');
  if(prefs.view.txt==='off'){ box.innerHTML=''; }
  else if(!s._has){
    box.innerHTML = `<div class="nocifra"><div class="big">Cifra ainda não cadastrada</div>Tom, BPM e pad já estão prontos aqui embaixo.<br>Abra no Cifra Club ou ${s.custom?'edite a música':'crie sua versão'} em “Editar”.</div>`;
  } else box.innerHTML = renderCifra(s.body, displayShift(), writtenFlats());
  if(prefs.view.txt!=='off') requestAnimationFrame(applySongLayout);
  const q=encodeURIComponent((s.title.replace(/\(.*?\)/g,'')+' '+(s.artist||'')).trim());
  const yt = ytUrl(s); $('#ytTop').href = yt;
  const fb=$('#favBtn'); fb.classList.toggle('on',favs.has(s.id)); fb.innerHTML=favs.has(s.id)?'★<span class="lg2"> Favorita</span>':'☆<span class="lg2"> Favoritar</span>'; fb.onclick=()=>{ toggleFav(s.id); renderSong(); toast(favs.has(s.id)?'Adicionada às favoritas de '+profile:'Removida das favoritas'); };
  $('#links').innerHTML = `<a class="btn yt" href="${yt}" target="_blank" rel="noopener">${YT_ICO} Ver no YouTube</a>
    <a class="btn" href="https://www.cifraclub.com.br/?q=${q}" target="_blank" rel="noopener">Abrir no Cifra Club ↗</a>
    <a class="btn" href="https://www.google.com/search?q=${q}+site%3Asongbpm.com" target="_blank" rel="noopener">Conferir BPM no SongBPM ↗</a>
    ${s.custom?'<button class="btn" id="dlTxt">Baixar .txt (para enviar ao repositório)</button>':''}
    ${isDl(s)&&!s.custom?'<button class="btn" id="rmLib">Remover do meu app</button>':''}`;
  const rl=$('#rmLib'); if(rl) rl.onclick=()=>{ if(!confirm(`Tirar “${s.title}” das suas músicas? Ela continua disponível no diretório.`)) return; removeFromLib(s.id); renderSong(); };
  const dl=$('#dlTxt'); if(dl) dl.onclick=()=>download(slug(s.title+(s.artist?'--'+s.artist:''))+'.txt', songToTxt(s), 'text/plain');
  const pg=$('#pager'); pg.innerHTML='';
  let p,n,go;
  if(plCtx){ const L=plCtx.pl.items, i=plCtx.idx; const g=j=>SONGS.find(x=>x.id===L[j].id);
    p=i>0?g(i-1):null; n=i<L.length-1?g(i+1):null; go=(x,dir)=>openSong(x.id,true,{pl:plCtx.pl, idx:plCtx.idx+dir}); }
  else { const list = visible.length && visible.some(x=>x.id===s.id) ? visible : SONGS; const i=list.findIndex(x=>x.id===s.id); p=list[i-1]; n=list[i+1]; go=x=>openSong(x.id); }
  [[p,'← Anterior',-1],[n,'Próxima →',1]].forEach(([x,l,dir])=>{ if(!x){ pg.appendChild(document.createElement('span')); return; }
    const b=document.createElement('button'); b.innerHTML=`<small>${l}${plCtx?' na playlist':''}</small><b></b>`; b.querySelector('b').textContent=x.title; b.onclick=()=>go(x,dir); pg.appendChild(b); });
  songNav={p, n, go};
  renderSuggest(); renderBig();
}

/* ================= visão: o que aparece na tela da música ================= */
let songNav={};
const VIEW_PRESETS={ full:{txt:'cifra',metro:1,pad:1}, cifra:{txt:'cifra',metro:0,pad:0}, letra:{txt:'letra',metro:0,pad:0}, metro:{txt:'off',metro:1,pad:0}, pad:{txt:'off',metro:0,pad:1}, mp:{txt:'off',metro:1,pad:1} };
function viewPreset(){ const v=prefs.view; return Object.keys(VIEW_PRESETS).find(k=>{ const p=VIEW_PRESETS[k]; return p.txt===v.txt && !!p.metro===!!v.metro && !!p.pad===!!v.pad; })||''; }
function setView2(v){ const was=prefs.view.txt; prefs.view={txt:v.txt, metro:v.metro?1:0, pad:v.pad?1:0}; savePrefs(); applyView(was!==prefs.view.txt); }
function applyView(rerender){ const v=prefs.view, B=document.body;
  B.classList.toggle('v-letra', v.txt==='letra'); B.classList.toggle('v-off', v.txt==='off');
  B.classList.toggle('v-nometro', !v.metro); B.classList.toggle('v-nopad', !v.pad);
  $$('#vwPresets button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.p===viewPreset()));
  $$('#vwTxt button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.v===v.txt));
  $('#vwMetro').checked=!!v.metro; $('#vwPad').checked=!!v.pad;
  const vb=$('#viewBtn .vlab'); if(vb) vb.textContent = ({full:'Visão',cifra:'Só cifra',letra:'Só letra',metro:'Só metrônomo',pad:'Só pad',mp:'Metrô + pad'})[viewPreset()]||'Visão';
  if(cur){ if(rerender) renderSong(); else { renderBig(); if(v.txt!=='off') requestAnimationFrame(applySongLayout); } } }
function renderBig(){ const el=$('#bigView'); if(!el) return; const mp=$('#metroPrefs'); if(mp && el.contains(mp)) $('#metroPrefsHome').appendChild(mp); if(!cur || prefs.view.txt!=='off'){ el.innerHTML=''; return; }
  const v=prefs.view, k=curKey(), n=songNav.n, p=songNav.p;
  const nInfo=x=>{ if(!x) return ''; const pk=parseKey(x.key), it=plCtx&&plCtx.pl.items.find(i=>i.id===x.id); const kk=pk?keyName(pk.r+((it&&it.semi)!=null?it.semi:(ov(x).semi||0)),pk.minor):''; const b=bpmOf(x); return [kk,b?b+' bpm':''].filter(Boolean).join(' · '); };
  el.innerHTML=`<div class="bv-head"><span class="bv-a"></span>${plCtx?`<span class="bv-pos"></span>`:''}</div>
   ${v.metro?`<div class="bv-metro"><div class="bv-lights" id="bvLights"></div>
     <div class="bv-row"><button class="bv-step" id="bvDown" aria-label="Diminuir BPM">−</button><div class="bv-bpm"><b id="bvBpm">${bpm}</b><small>BPM · ${prefs.sig}/${prefs.sig===6?8:4}</small></div><button class="bv-step" id="bvUp" aria-label="Aumentar BPM">+</button></div>
     <div class="bv-ctl"><button class="bv-play" id="bvPlay"></button><button class="btn bv-tap" id="bvTap">TAP</button></div></div>`:''}
   ${v.pad?`<button class="bv-pad" id="bvPad" ${padRoot()?'':'disabled'}></button>`:''}
   ${!v.metro&&!v.pad?'<div class="empty">Nada para mostrar. Toque em <b>Visão</b> e escolha o que aparece.</div>':''}
   ${(p||n)?`<div class="bv-nav">${p?'<button class="bv-nb" id="bvPrev"><small>‹ Anterior</small><b></b></button>':'<span></span>'}${n?`<button class="bv-nb nx" id="bvNext"><small>Próxima ›</small><b></b><em>${esc(nInfo(n))}</em></button>`:'<span></span>'}</div>`:''}
   ${v.metro?`<details class="bv-prefs" id="bvPrefs"${store.get('bvPrefsOpen',true)?' open':''}><summary>⚙ Ajustes do metrônomo</summary><div id="bvPrefsSlot"></div></details>`:''}
   <div class="bv-hint">Espaço: liga/desliga o metrônomo · → ou ↑ passa a música · ← ou ↓ volta</div>`;
  el.querySelector('.bv-a').textContent=[k?'Tom '+keyName(k.r,k.minor):'', capoOf(cur)?'capo '+capoOf(cur):''].filter(Boolean).join(' · ');
  if(plCtx) el.querySelector('.bv-pos').textContent=`${plCtx.pl.name} · música ${plCtx.idx+1} de ${plCtx.pl.items.length}`;
  if(p) el.querySelector('#bvPrev b').textContent=p.title; if(n) el.querySelector('#bvNext b').textContent=n.title;
  const on=(id,f)=>{ const b=document.getElementById(id); if(b) b.onclick=f; };
  on('bvDown',()=>$('#bpmDown').click()); on('bvUp',()=>$('#bpmUp').click()); on('bvTap',()=>$('#tapBtn').click());
  on('bvPlay',()=>$('#metroBtn').click()); on('bvPad',()=>$('#padBtn').click());
  on('bvPrev',()=>songNav.go(p,-1)); on('bvNext',()=>songNav.go(n,1));
  placeMetroPrefs(); const dp=document.getElementById('bvPrefs'); if(dp) dp.ontoggle=()=>store.set('bvPrefsOpen', dp.open);
  drawBeats(-1); syncBig(); }
function placeMetroPrefs(){ const slot=document.getElementById('bvPrefsSlot'); if(slot && !slot.firstChild) slot.appendChild($('#metroPrefs')); }
function syncBig(){ const P='<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>', S='<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
  const m=document.getElementById('bvPlay'); if(m){ m.classList.toggle('on',metro.on); m.innerHTML=(metro.on?S:P)+`<span>${metro.on?'Parar':'Tocar'}<span class="lg2"> metrônomo</span></span>`; }
  const pd=document.getElementById('bvPad'); if(pd){ pd.classList.toggle('on',pad.on); pd.innerHTML=(pad.on?S:P)+`<span>Pad <b>${esc(padNote()||'—')}</b></span>`; } }
$('#viewBtn').onclick=()=>openPanel('#viewPanel');
$('#vwPresets').onclick=e=>{ const b=e.target.closest('button[data-p]'); if(!b) return; setView2(VIEW_PRESETS[b.dataset.p]); if(b.dataset.p!=='full') setTimeout(closePanels,180); };
$('#vwTxt').onclick=e=>{ const b=e.target.closest('button[data-v]'); if(b) setView2({...prefs.view, txt:b.dataset.v}); };
$('#vwMetro').onchange=e=>setView2({...prefs.view, metro:e.target.checked});
$('#vwPad').onchange=e=>setView2({...prefs.view, pad:e.target.checked});
/* setas do teclado: numa playlist → e ↑ passam a música, ← e ↓ voltam (também na tela cheia).
   Fora de playlist, na tela "só metrônomo", → e ← trocam de música. */
document.addEventListener('keydown',e=>{ if(!cur || e.ctrlKey||e.metaKey||e.altKey||e.shiftKey) return;
  const dir={ArrowRight:1,ArrowUp:1,ArrowLeft:-1,ArrowDown:-1}[e.key]; if(!dir) return;
  const t=e.target; if(t && (/^(input|textarea|select)$/i.test(t.tagName) || t.isContentEditable)) return;
  const stage=$('#stage').classList.contains('open');
  if(!stage && document.body.classList.contains('modal')) return;
  if(!plCtx && !(prefs.view.txt==='off' && (e.key==='ArrowRight'||e.key==='ArrowLeft'))) return;
  e.preventDefault(); e.stopImmediatePropagation(); if(e.repeat) return;
  if(stage && plCtx){ const b=$(dir>0?'#stageNext':'#stagePrev'); if(!b.disabled) b.click(); else toast(dir>0?'Esta é a última música da playlist':'Esta é a primeira música da playlist'); return; }
  const x=dir>0?songNav.n:songNav.p; if(x) songNav.go(x,dir); else toast(dir>0?'Esta é a última música'+(plCtx?' da playlist':''):'Esta é a primeira música'+(plCtx?' da playlist':'')); }, true);
applyView();
/* desempenho */
function applyPerf(){ document.documentElement.classList.toggle('lite', isLite()); $$('#perfSeg button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.v===(prefs.perf||'auto')));
  const i=$('#perfInfo'); if(i) i.textContent = isLite() ? 'Modo leve ativo neste aparelho' : 'Efeitos completos'; }
$('#perfSeg').onclick=e=>{ const b=e.target.closest('button[data-v]'); if(!b) return; const before=isLite(); prefs.perf=b.dataset.v==='auto'?undefined:b.dataset.v; savePrefs(); applyPerf();
  if(before!==isLite() && AC) toast('Pronto. O áudio fica 100% no novo modo depois de recarregar o app.'); };
applyPerf();

/* "tocando agora": se o pad ou o metrônomo continua tocando e o botão dele não está na tela, aparece uma barrinha para parar */
const shown = sel => { const e=document.querySelector(sel); if(!e || !e.offsetParent) return false; const r=e.getBoundingClientRect(); return r.width>0 && r.bottom>0 && r.top<innerHeight; };
function updateNowPlaying(){ const np=$('#nowPlaying'); if(!np) return; const st=$('#stage').classList.contains('open');
  const padHere = st ? shown('#stagePad') : (shown('#padBtn')||shown('#bvPad'));
  const metHere = st ? shown('#stageMetro') : (shown('#metroBtn')||shown('#bvPlay'));
  const P=pad.on && !padHere, M=metro.on && !metHere;
  np.classList.toggle('show', P||M);
  $('#npPad').style.display=P?'':'none'; $('#npMetro').style.display=M?'':'none';
  if(P) $('#npPadK').textContent=padNote()||''; if(M) $('#npBpm').textContent=bpm; }
$('#npPad').onclick=()=>{ pad.stop(); updateNowPlaying(); toast('Pad parado'); };
$('#npMetro').onclick=()=>{ metro.stop(); if(typeof syncStageMetro==='function') syncStageMetro(); updateNowPlaying(); toast('Metrônomo parado'); };
let npT=0; const npLater=()=>{ clearTimeout(npT); npT=setTimeout(updateNowPlaying,120); };
window.addEventListener('scroll',npLater,{passive:true}); window.addEventListener('resize',npLater);
document.addEventListener('click',()=>setTimeout(npLater,350),true); document.addEventListener('keyup',()=>setTimeout(npLater,350),true);

/* ================= edit panel (per user) ================= */
function keyOptions(minorFirst){
  const opts=[]; for(let i=0;i<12;i++){ opts.push([SHARP[i], keyName(i,false)]); } for(let i=0;i<12;i++){ opts.push([SHARP[i]+'m', keyName(i,true)]); }
  return opts;
}
function fillSelect(sel, opts, val, blank){ sel.innerHTML=(blank?`<option value="">${blank}</option>`:'')+opts.map(([v,l])=>`<option value="${v}">${l}</option>`).join(''); sel.value=val||''; }
$('#editBtn').onclick=()=> cur.medley ? openMedley(cur) : openEditor(cur);
function openEditor(s){
  // s = song to edit, or null for a brand-new song
  const isNew=!s, isCustom = isNew || s.custom;
  const k = s ? (parseKey(s.key) ? curKeyFor(s) : null) : null;
  $('#edTitle').textContent = isNew ? 'Nova música' : (isCustom ? 'Editar minha música' : 'Minha versão desta música');
  $('#edHint').textContent = isNew ? 'Importe de um PDF, de um print da tela ou cole a cifra do Cifra Club. Fica salvo no usuário '+profile+'.'
    : isCustom ? 'Música criada por você ('+profile+').' : 'As mudanças ficam salvas só para o usuário '+profile+'. A cifra original não muda para os outros.';
  $('#edBasic').style.display = isCustom ? '' : 'none';
  $('#edImport').style.display = isNew ? '' : 'none';
  $('#edBodyWrap').style.display = '';
  $('#edBodyLbl').textContent = isCustom ? 'Letra e cifra' : 'Letra e cifra (no tom original'+(s&&parseKey(s.key)?' '+s.key:'')+') — suas mudanças e anotações ficam só para '+profile;
  $('#edDelete').style.display = (!isNew && isCustom) ? '' : 'none';
  $('#edShareWrap').style.display = (isCustom && dirUrl() && !(s&&s.from)) ? '' : 'none'; $('#edShare').checked = isNew ? true : !!(s&&s.cid);
  $('#edT').value = s ? s.title : ''; $('#edA').value = s ? (s.artist||'') : '';
  $('#edBody').value = s ? (s.body||'') : '';
  const minor = k ? k.minor : false;
  fillSelect($('#edKey'), keyOptions(), k ? (SHARP[mod12(k.r)]+(k.minor?'m':'')) : '', isCustom?'Detectar pela cifra':null);
  $('#edKey').disabled = !isCustom && !k;
  $('#edCapo').innerHTML = Array.from({length:12},(_,i)=>`<option value="${i}">${i===0?'Sem capotraste':i+'ª casa'}</option>`).join('');
  $('#edCapo').value = s ? capoOf(s) : 0;
  $('#edBpm').value = s ? (s===cur ? bpm : (bpmOf(s)||'')) : '';
  const pr = s ? padRootFor(s) : null;
  const o0=s?ov(s):{}; fillSelect($('#edPad'), keyOptions(), (s && (o0.pad || s.custom) && pr) ? SHARP[mod12(pr.r)]+(pr.minor?'m':'') : '', s&&!s.custom ? 'Automático (segue o tom — '+(pr?keyName(pr.r,pr.minor):'—')+')' : 'Igual ao tom');
  $('#edNote').value = s ? noteOf(s) : '';
  $('#edYt').value = s ? ytOf(s) : '';
  $('#edStatus').textContent=''; previewEditor();
  editing = s; openPanel('#editPanel');
  if(isNew) setTimeout(()=>$('#edT').focus(),50);
}
let editing=null;
function curKeyFor(s){ const pk=parseKey(s.key); const o=ov(s); return pk?{r:pk.r+(s===cur?semi:(o.semi||0)), minor:pk.minor}:null; }
function padFixed(s){ const v=s && uget('padkey',{})[s.id]; const k=v&&parseKey(v); return k?{r:k.r,minor:k.minor}:null; }
function padRootFor(s){ const fx=padFixed(s); if(fx) return fx; const o=ov(s), sm = s===cur?semi:(o.semi||0);
  if(o.pad){ const p=parseKey(o.pad); return p?{r:p.r+sm,minor:p.minor}:null; }
  const list=[s.pad,...(s.padAlt||[])].filter(Boolean); const ch=(uget('padchoice',{})[s.id])||0; const b=parseKey(list[ch]||list[0]||s.key); return b?{r:b.r+sm,minor:b.minor}:null; }
$('#edSave').onclick=()=>{
  const s=editing, isNew=!s, isCustom=isNew||s.custom;
  const bpmV=parseInt($('#edBpm').value,10); const capoV=parseInt($('#edCapo').value,10)||0;
  const keyV=$('#edKey').value, padV=$('#edPad').value, note=$('#edNote').value.trim(), yt=$('#edYt').value.trim();
  if(isCustom){
    const title=$('#edT').value.trim(); if(!title){ $('#edT').focus(); return toast('Coloque o nome da música'); }
    let body=$('#edBody').value.replace(/\r/g,'').replace(/\t/g,'    ').replace(/\s+$/,'');
    const key = keyV || (firstChord(body).match(/^[A-G][#b]?m?(?!aj)/)||[''])[0];
    const song = { id: s? s.id : 'u'+Date.now().toString(36), custom:true, title, artist:$('#edA').value.trim(),
      key, pad: padV, padAlt:[], bpm: bpmV||null, capo: capoV, note, youtube: yt, body };
    const old = s ? custom.find(c=>c.id===s.id) : null; if(old){ if(old.cid){ song.cid=old.cid; song.ck=old.ck; } if(old.from) song.from=old.from; }
    const share = $('#edShare') ? $('#edShare').checked : true;
    if(share && !song.from && dirUrl()){ if(!song.cid){ song.cid=rid(); song.ck=rid()+rid(); } } else if(!share && song.cid){ publishSong(song, true); delete song.cid; delete song.ck; }
    if(isNew) custom.push(song); else custom = custom.map(c=>c.id===song.id?song:c);
    delete overrides[song.id]; saveOverrides();
    if(!uset('custom', custom)) return toast('Sem espaço no aparelho para salvar');
    if(share && song.cid) publishSong(song);
    rebuild(); closePanels(); openSong(song.id, isNew); toast(isNew?'Música criada ✔':'Música salva ✔');
  } else {
    const pk=parseKey(s.key); const patch={};
    if(pk && keyV){ const nk=parseKey(keyV); patch.semi = normSemi(nk.r - pk.r) || undefined; } else patch.semi=undefined;
    const sm = patch.semi||0;
    patch.capo = capoV!==(s.capo||0) ? capoV : undefined;
    patch.bpm = bpmV && bpmV!==s.bpm ? bpmV : undefined;
    if(padV){ const p=parseKey(padV); const base=parseKey(s.pad||s.key); const orig=keyName(p.r-sm,p.minor); patch.pad = (base && mod12(p.r-sm)===mod12(base.r) && p.minor===base.minor) ? undefined : orig; } else patch.pad=undefined;
    patch.note = note!==(s.note||'') ? note : undefined;
    patch.youtube = yt && yt!==(s.youtube||'') ? yt : undefined;
    const nb=$('#edBody').value.replace(/\r/g,'').replace(/\t/g,'    ').replace(/\s+$/,'');
    patch.body = (nb.trim() && nb!==String(s._ob||'').replace(/\s+$/,'')) ? nb : undefined;
    const keep=overrides[s.id]; overrides[s.id]={};
    if(setOv(s.id, patch)===false){ if(keep) overrides[s.id]=keep; else delete overrides[s.id]; return toast('Não consegui salvar no aparelho (armazenamento do navegador cheio)'); }
    rebuild(); closePanels(); openSong(s.id,false); toast('Salvo para '+profile+' ✔');
  }
};
$('#edDelete').onclick=()=>{ const s=editing; if(!s||!s.custom) return; if(!confirm(`Excluir "${s.title}"?`)) return;
  if(s.cid) publishSong(s, true);
  custom=custom.filter(c=>c.id!==s.id); uset('custom',custom); rebuild(); closePanels(); closeSong(); toast('Música excluída'); };
['#edBody','#edKey','#edCapo'].forEach(q=>$(q).addEventListener('input', previewEditor));
function previewEditor(){ const b=$('#edBody').value; const pv=$('#edPreview');
  if(!b.trim()){ pv.innerHTML='<div class="src">A pré-visualização aparece aqui.</div>'; return; }
  pv.innerHTML=renderCifra(b.replace(/\t/g,'    '),0,false);
  if(!$('#edKey').value){ const fc=firstChord(b); $('#edKeyHint').textContent = fc ? 'Tom detectado: '+(fc.match(/^[A-G][#b]?m?(?!aj)/)||[''])[0] : ''; } else $('#edKeyHint').textContent='';
}
$('#newBtn').onclick=()=>openEditor(null);
/* barra de anotações do editor */
let markColor=prefs.markColor||'vermelho';
function syncMarkColor(){ $$('#edColors button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.c===markColor)); }
$('#edColors').innerHTML=Object.entries(MARK_COLORS).map(([n,c])=>`<button type="button" data-c="${n}" title="${n}" aria-label="Cor ${n}" style="--mc:${c}"></button>`).join('');
$('#edColors').onclick=e=>{ const b=e.target.closest('button'); if(!b) return; markColor=b.dataset.c; prefs.markColor=markColor; savePrefs(); syncMarkColor(); };
syncMarkColor();
function edReplace(st,en,txt,selA,selB){ const ta=$('#edBody'); ta.focus(); ta.setRangeText(txt,st,en,'end'); if(selA!=null) ta.setSelectionRange(selA,selB); previewEditor(); }
$('#edPaint').onclick=()=>{ const ta=$('#edBody'); let st=ta.selectionStart, en=ta.selectionEnd;
  if(st===en) return toast('Selecione com o mouse (ou o dedo) o trecho da letra que quer colorir');
  const sel=stripMarks(ta.value.slice(st,en)); let skipped=0;
  const out=sel.split('\n').map(l=>{ if(!l.trim()) return l; if(isChordLine(l)){ skipped++; return l; } const m=/^(\s*)(.*?)(\s*)$/.exec(l); return m[1]+'{{'+markColor+':'+m[2]+'}}'+m[3]; }).join('\n');
  edReplace(st,en,out); if(skipped) toast('Linhas de acordes não são coloridas — só a letra'); };
$('#edUnpaint').onclick=()=>{ const ta=$('#edBody'); let st=ta.selectionStart, en=ta.selectionEnd;
  if(st===en){ st=ta.value.lastIndexOf('\n',st-1)+1; const e=ta.value.indexOf('\n',en); en=e<0?ta.value.length:e; }
  edReplace(st,en,stripMarks(ta.value.slice(st,en))); };
$('#edNoteAdd').onclick=()=>{ const ta=$('#edBody'); const v=ta.value; let pos=v.indexOf('\n',ta.selectionEnd); if(pos<0) pos=v.length;
  const ph='anotação'; const ins=(v.length?'\n':'')+'{{'+markColor+':'+ph+'}}'; const a=pos+ins.length-2-ph.length;
  edReplace(pos,pos,ins,a,a+ph.length); };

/* ================= importers ================= */
const status = t => { $('#edStatus').textContent=t; };
function loadScript(src){ return new Promise((ok,err)=>{ if(document.querySelector(`script[src="${src}"]`)) return ok(); const s=document.createElement('script'); s.src=src; s.onload=ok; s.onerror=()=>err(new Error('Falha ao carregar '+src)); document.head.appendChild(s); }); }
const PDFJS='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_W='https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const TESS='https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

/* Turns positioned words into monospace chord-over-lyric text.
   lines: [[{text,x0,x1}], ...] in reading order */
function alignLines(lines){
  const ws=[]; lines.forEach(l=>l.forEach(w=>{ if(w.text.length>=3 && !isChordTok(w.text)) ws.push((w.x1-w.x0)/w.text.length); }));
  ws.sort((a,b)=>a-b); const cw = ws.length ? ws[Math.floor(ws.length/2)] : 8;
  const minX = Math.min(...lines.flat().map(w=>w.x0));
  const isCL = l => l.length && isChordLine(l.map(w=>w.text).join(' '));
  const out=[];
  for(let i=0;i<lines.length;i++){
    const L=lines[i];
    if(isCL(L) && i+1<lines.length && !isCL(lines[i+1])){
      const ly=lines[i+1]; let s=' '.repeat(Math.max(0,Math.round((ly[0].x0-minX)/cw))); const spans=[];
      ly.forEach((w,j)=>{ if(j) s+=' '; spans.push([s.length,w]); s+=w.text; });
      const col = x => { for(const [st,w] of spans){ if(x>=w.x0-cw*0.5 && x<=w.x1){ return st+Math.round((x-w.x0)/Math.max(1,w.x1-w.x0)*w.text.length); } }
        let last=null; for(const [st,w] of spans){ if(w.x0>x) return Math.max(0,st-1); last=[st,w]; }
        if(!last) return Math.max(0,Math.round((x-minX)/cw)); return last[0]+last[1].text.length+Math.round((x-last[1].x1)/cw); };
      let c=''; L.forEach(w=>{ let p=Math.max(0,col(w.x0)); if(c.length && p<=c.length) p=c.length+1; c+=' '.repeat(p-c.length)+w.text; });
      out.push(c, s); i++; continue;
    }
    let s=' '.repeat(isCL(L)?Math.max(0,Math.round((L[0].x0-minX)/cw)):0);
    L.forEach((w,j)=>{ if(j){ const gap=Math.round((w.x0-L[j-1].x1)/cw); s+=' '.repeat(isCL(L)?Math.max(1,gap):1); } s+=w.text; });
    out.push(s);
  }
  return out;
}
const fixTok=t=>t.replace(/^([A-G])(?:[iHtk\$4f]+|ff)m/,'$1#m').replace(/^([A-G])[H\$t](?=$|[0-9\/])/,'$1#').replace(/\/([A-G])[Hti\$]+$/,'/$1#').replace(/^À$/,'A');
function fixOcrChords(text){
  return text.split('\n').map(l=>{
    const _unused=t=>t.replace(/^([A-G])(?:[iHtk\$4f]+|ff)m/,'$1#m').replace(/^([A-G])[H\$t](?=$|[0-9\/])/,'$1#').replace(/\/([A-G])[Hti\$]+$/,'/$1#').replace(/^À$/,'A');
    const toks=l.trim().split(/\s+/); if(!toks[0]) return l;
    const fixed=toks.map(fixTok); const good=fixed.filter(t=>isChordTok(t)||isMarkTok(t)).length;
    if(good>=Math.max(1,Math.round(fixed.length*.7)) && fixed.some(isChordTok)) return l.replace(/\S+/g,fixTok);
    return l.replace(/\{/g,'[').replace(/\}/g,']');
  }).join('\n');
}
function cleanImported(text){
  // pull "Tom:", "BPM", "Capo" info out of pasted/extracted text
  const lines=text.replace(/\r/g,'').replace(/\t/g,'    ').replace(/ /g,' ').split('\n'); const keep=[];
  for(const l of lines){
    let m;
    if((m=/^\s*tom\s*[:\-]\s*([A-G][#b]?m?)/i.exec(l))){ if(!$('#edKey').value) $('#edKey').value = SHARP[IDX[m[1].replace(/m$/,'')]] + (/m$/.test(m[1])?'m':'');
      const c=/capo[^0-9]*(\d+)/i.exec(l); if(c) $('#edCapo').value=c[1]; continue; }
    if((m=/^\s*bpm\s*[:\-]?\s*(\d{2,3})/i.exec(l))){ if(!$('#edBpm').value) $('#edBpm').value=m[1]; continue; }
    if((m=/^\s*capo(?:traste)?\s*(?:na|:)?\s*(\d+)/i.exec(l))){ $('#edCapo').value=m[1]; continue; }
    if(/^\s*pad\s*:/i.test(l)){ const p=/:\s*([A-G][#b]?m?)/.exec(l); if(p){ const pk=parseKey(p[1]); if(pk) $('#edPad').value=SHARP[pk.r]+(pk.minor?'m':''); } continue; }
    if(/^\s*(afinação|afinacao)\s*:/i.test(l)) continue;
    keep.push(l.replace(/\s+$/,''));
  }
  return keep.join('\n').replace(/\n{3,}/g,'\n\n').trim();
}
function setBody(t, append){ const b=$('#edBody'); b.value = append && b.value.trim() ? b.value.replace(/\s+$/,'')+'\n\n'+t : t; previewEditor(); }

/* --- Cifra Club / text --- */
$('#edLinkGo').onclick=()=>{
  const v=$('#edLink').value.trim(); if(!v) return;
  const m=/cifraclub\.com\.br\/([^\/?#]+)\/([^\/?#]+)/i.exec(v);
  if(m){ const unslug=x=>decodeURIComponent(x).replace(/-/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
    if(!$('#edT').value) $('#edT').value=unslug(m[2]); if(!$('#edA').value) $('#edA').value=unslug(m[1]);
    window.open(v.replace(/#.*$/,''),'_blank','noopener');
    status('Abri a cifra numa nova aba. Lá, selecione a cifra (do primeiro acorde até o fim), copie e cole no campo “Cifra” abaixo — ou use o botão Colar.');
  } else { status('Cole um link do Cifra Club (ex.: https://www.cifraclub.com.br/artista/musica/)'); }
};
$('#edPaste').onclick=async()=>{ try{ const t=await navigator.clipboard.readText(); if(!t.trim()) return status('A área de transferência está vazia.'); setBody(cleanImported(t)); status('Cifra colada ✔ Confira a pré-visualização.'); }catch(e){ status('Não consegui ler a área de transferência — cole manualmente no campo Cifra (Ctrl+V / segurar e Colar).'); } };
$('#edBody').addEventListener('paste', e=>{ const t=(e.clipboardData||window.clipboardData).getData('text'); if(t && t.length>40 && !$('#edBody').value.trim()){ e.preventDefault(); setBody(cleanImported(t)); status('Cifra colada ✔'); } });

/* --- image (print) via OCR --- */
$('#edImg').onclick=()=>$('#imgFile').click();
$('#imgFile').onchange=async e=>{ const files=[...e.target.files]; e.target.value=''; if(!files.length) return;
  try{ for(let i=0;i<files.length;i++){ status(`Lendo imagem ${i+1}/${files.length}…`); const t=await ocrImage(await fileToCanvas(files[i])); setBody(cleanImported(t), i>0 || !!$('#edBody').value.trim()); }
    status('Pronto ✔ Leitura automática por imagem pode errar alguns acordes — confira antes de salvar.'); }
  catch(err){ status('Não consegui ler a imagem: '+err.message); } };
function fileToCanvas(file){ return new Promise((ok,err)=>{ const img=new Image(); img.onload=()=>{ const c=document.createElement('canvas'); let sc = img.width<1400 ? 2 : 1; c.width=img.width*sc; c.height=img.height*sc; const g=c.getContext('2d'); g.imageSmoothingQuality='high'; g.drawImage(img,0,0,c.width,c.height); URL.revokeObjectURL(img.src); ok(c); }; img.onerror=()=>err(new Error('formato de imagem não suportado')); img.src=URL.createObjectURL(file); }); }
function prepCanvas(c){ // grayscale; invert dark backgrounds; boost contrast of colored chords
  const g=c.getContext('2d'); const d=g.getImageData(0,0,c.width,c.height), p=d.data; let sum=0;
  for(let i=0;i<p.length;i+=4){ sum+=(p[i]+p[i+1]+p[i+2])/3; }
  const dark = sum/(p.length/4) < 110;
  for(let i=0;i<p.length;i+=4){ let v = dark ? 255-Math.max(p[i],p[i+1],p[i+2]) : Math.min(p[i],p[i+1],p[i+2]); v = v<175?0:255; p[i]=p[i+1]=p[i+2]=v; }
  g.putImageData(d,0,0); return c; }
let worker=null;
async function ocrImage(canvas){
  await loadScript(TESS);
  if(!worker){ status('Carregando leitor de texto (só na primeira vez, ~10 MB)…'); worker = await Tesseract.createWorker('por', 1, { logger: m=>{ if(m.status==='recognizing text') status('Lendo texto… '+Math.round(m.progress*100)+'%'); } });
    await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' }); }
  const { data } = await worker.recognize(prepCanvas(canvas));
  const lines=[]; (data.lines||[]).forEach(l=>{ const ws=(l.words||[]).filter(w=>w.text.trim()).map(w=>({text:w.text, x0:w.bbox.x0, x1:w.bbox.x1})); if(!ws.length) return;
    const fx=ws.map(w=>fixTok(w.text)); if(isChordLine(fx.join(' '))) ws.forEach((w,i)=>w.text=fx[i]); lines.push(ws); });
  return fixOcrChords(alignLines(lines).join('\n'));
}


/* --- PowerPoint (.pptx) --- */
const JSZIP='https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
function extractMeta(text){ // pure version of cleanImported: returns fields + body
  const out={key:'',bpm:null,pad:'',capo:0,title:'',artist:''}; const keep=[];
  for(const l of text.replace(/\r/g,'').split('\n')){ let m;
    if((m=/^\s*tom\s*[:;\-]\s*([A-G][#b]?m?)/i.exec(l))){ if(!out.key) out.key=m[1]; const c=/capo[^0-9]*(\d+)/i.exec(l); if(c) out.capo=+c[1]; continue; }
    if((m=/^\s*bpm\s*[:\-]?\s*(\d{2,3})/i.exec(l))){ if(!out.bpm) out.bpm=+m[1]; continue; }
    if(/^\s*bpm\s*:?\s*$/i.test(l) || /^\s*(tom|pad)\s*:?\s*$/i.test(l)) continue;
    if((m=/^\s*capo(?:traste)?\s*(?:na|:)?\s*(\d+)/i.exec(l))){ out.capo=+m[1]; continue; }
    if((m=/^\s*pad\s*:\s*([A-G][#b]?m?)/i.exec(l))){ out.pad=m[1]; continue; }
    keep.push(l.replace(/\s+$/,'')); }
  let lines=keep.join('\n').replace(/\n{3,}/g,'\n\n').trim().split('\n');
  const cand=[]; for(const l of lines){ if(!l.trim()) continue; if(isChordLine(l)||/^\s*[\[!(]/.test(l)) break; cand.push(l.trim()); if(cand.length>=2) break; }
  if(cand[0] && cand[0].length<70){ out.title=cand[0]; lines.splice(lines.findIndex(l=>l.trim()===cand[0]),1); }
  if(cand[1] && cand[1].length<60 && !/[.,!?]$/.test(cand[1])){ out.artist=cand[1]; lines.splice(lines.findIndex(l=>l.trim()===cand[1]),1); }
  out.body=lines.join('\n').replace(/^\s*\n+/,'').trim(); return out; }
async function readPptx(file){
  await loadScript(JSZIP); const zip=await JSZip.loadAsync(await file.arrayBuffer());
  const slides=Object.keys(zip.files).filter(n=>/^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a,b)=>(+a.match(/\d+/g).pop())-(+b.match(/\d+/g).pop()));
  const P=new DOMParser(), res=[];
  for(let si=0; si<slides.length; si++){ status(`Lendo slide ${si+1}/${slides.length}…`);
    const xml=P.parseFromString(await zip.file(slides[si]).async('string'),'application/xml');
    const relsF=zip.file(slides[si].replace('slides/','slides/_rels/')+'.rels'); const rels={};
    if(relsF){ const rx=P.parseFromString(await relsF.async('string'),'application/xml'); [...rx.getElementsByTagName('Relationship')].forEach(r=>rels[r.getAttribute('Id')]=r.getAttribute('Target')); }
    const items=[];
    const pos=el=>{ const off=el.getElementsByTagName('a:off')[0]; return off?{x:+off.getAttribute('x'),y:+off.getAttribute('y')}:{x:0,y:0}; };
    [...xml.getElementsByTagName('p:sp')].forEach(sp=>{ const tx=sp.getElementsByTagName('p:txBody')[0]; if(!tx) return;
      const paras=[...tx.getElementsByTagName('a:p')].map(p=>{ let t=''; [...p.childNodes].forEach(n=>{ if(n.nodeName==='a:r'||n.nodeName==='a:fld'){ const tt=n.getElementsByTagName('a:t')[0]; if(tt) t+=tt.textContent; } else if(n.nodeName==='a:br') t+='\n'; }); return t; });
      const text=paras.join('\n').replace(/ /g,' '); if(text.trim()) items.push({...pos(sp), text}); });
    for(const pic of [...xml.getElementsByTagName('p:pic')]){ const bl=pic.getElementsByTagName('a:blip')[0]; if(!bl) continue;
      const rid=bl.getAttribute('r:embed'); const tgt=rels[rid]; if(!tgt) continue; const path='ppt/'+tgt.replace(/^\.\.\//,''); const zf=zip.file(path); if(!zf) continue;
      const ext=(path.split('.').pop()||'').toLowerCase(); if(!/png|jpe?g|gif|bmp|webp/.test(ext)) continue;
      const blob=new Blob([await zf.async('uint8array')],{type:'image/'+(ext==='jpg'?'jpeg':ext)});
      items.push({...pos(pic), img:blob}); }
    // reading order: columns (left→right), then top→bottom
    const W=Math.max(1,...items.map(i=>i.x)); items.sort((a,b)=>{ const ca=Math.floor(a.x/(W/3+1)), cb=Math.floor(b.x/(W/3+1)); return ca-cb || a.y-b.y; });
    const parts=[];
    for(const it of items){ if(it.text) parts.push(it.text); else { status(`Slide ${si+1}: lendo imagem…`); try{ const c=await fileToCanvas(it.img); if(c.width>120&&c.height>60) parts.push(await ocrImage(c)); }catch(e){} } }
    const txt=parts.join('\n\n').trim(); if(txt) res.push(txt); }
  return res; }
$('#edPpt').onclick=()=>$('#pptFile').click();
$('#pptFile').onchange=async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f) return;
  try{ status('Abrindo PowerPoint…'); const slides=await readPptx(f);
    if(!slides.length) return status('Não encontrei texto nem imagens de cifra nesse arquivo.');
    if(slides.length>1 && confirm(`O arquivo tem ${slides.length} slides. Criar uma música para cada slide?\n\nOK = ${slides.length} músicas separadas\nCancelar = juntar tudo numa música só`)){
      let n=0; slides.forEach((t,i)=>{ const m=extractMeta(t); const pk=parseKey(m.key); const pp=parseKey(m.pad);
        custom.push({ id:'u'+Date.now().toString(36)+i, custom:true, title:m.title||('Slide '+(i+1)), artist:m.artist, key:pk?SHARP[pk.r]+(pk.minor?'m':''):(firstChord(m.body).match(/^[A-G][#b]?m?(?!aj)/)||[''])[0],
          pad:pp?SHARP[pp.r]+(pp.minor?'m':''):'', padAlt:[], bpm:m.bpm, capo:m.capo, note:'', youtube:'', body:m.body }); n++; });
      if(dirUrl()){ custom.slice(-n).forEach(c=>{ c.cid=rid(); c.ck=rid()+rid(); }); }
      if(!uset('custom',custom)) return status('Sem espaço no aparelho para salvar.');
      if(dirUrl()) custom.slice(-n).forEach(c=>publishSong(c));
      rebuild(); closePanels(); filter='minhas'; libMode='mine'; $$('.chip').forEach(c=>c.setAttribute('aria-pressed', c.dataset.f==='minhas')); renderList(); toast(`${n} músicas importadas ✔ (aba “Minhas”) — confira os acordes`); return; }
    const m=extractMeta(slides.join('\n\n')); if(!$('#edT').value && m.title) $('#edT').value=m.title; if(!$('#edA').value && m.artist) $('#edA').value=m.artist;
    if(m.key && !$('#edKey').value){ const pk=parseKey(m.key); if(pk) $('#edKey').value=SHARP[pk.r]+(pk.minor?'m':''); } if(m.bpm && !$('#edBpm').value) $('#edBpm').value=m.bpm; if(m.capo) $('#edCapo').value=m.capo;
    if(m.pad){ const pk=parseKey(m.pad); if(pk) $('#edPad').value=SHARP[pk.r]+(pk.minor?'m':''); }
    setBody(m.body); status('PowerPoint importado ✔ Confira a pré-visualização.');
  }catch(err){ status('Não consegui ler o PowerPoint: '+err.message); } };

/* --- PDF --- */
$('#edPdf').onclick=()=>$('#pdfFile').click();
$('#pdfFile').onchange=async e=>{ const f=e.target.files[0]; e.target.value=''; if(!f) return;
  try{ status('Abrindo PDF…'); await loadScript(PDFJS); pdfjsLib.GlobalWorkerOptions.workerSrc=PDFJS_W;
    const doc=await pdfjsLib.getDocument({data:await f.arrayBuffer()}).promise; const parts=[];
    for(let n=1;n<=doc.numPages;n++){ status(`Lendo página ${n}/${doc.numPages}…`); const page=await doc.getPage(n);
      const tc=await page.getTextContent(); const items=tc.items.filter(it=>it.str && it.str.trim());
      if(items.length>8){ parts.push(pdfTextToLines(items)); }
      else { const vp=page.getViewport({scale:2.2}); const c=document.createElement('canvas'); c.width=vp.width; c.height=vp.height; await page.render({canvasContext:c.getContext('2d'), viewport:vp}).promise; parts.push(await ocrImage(c)); } }
    const t=cleanImported(parts.join('\n\n'));
    const firstLines=t.split('\n').filter(x=>x.trim());
    const tl=firstLines.find(x=>!isChordLine(x) && !/^\s*[\[!(]/.test(x)); if(!$('#edT').value && tl && firstLines.indexOf(tl)<3 && tl.trim().length<60) $('#edT').value=tl.trim();
    setBody(t); status('PDF importado ✔ Confira a pré-visualização e ajuste o que precisar.');
  }catch(err){ status('Não consegui ler o PDF: '+err.message); } };
function pdfTextToLines(items){
  // group by baseline, split into words with proportional x positions
  const rows=[]; items.forEach(it=>{ const x=it.transform[4], y=it.transform[5], h=Math.abs(it.transform[3])||10;
    let r=rows.find(r=>Math.abs(r.y-y)<h*0.45); if(!r){ r={y,h,ws:[]}; rows.push(r); }
    const str=it.str, w=it.width||str.length*h*0.5; const re=/\S+/g; let m; while((m=re.exec(str))){ r.ws.push({text:m[0], x0:x+w*m.index/str.length, x1:x+w*(m.index+m[0].length)/str.length}); } });
  rows.sort((a,b)=>b.y-a.y); rows.forEach(r=>r.ws.sort((a,b)=>a.x0-b.x0));
  const out=[]; let prev=null;
  // keep blank lines where vertical gaps are large
  const lines=[]; rows.forEach(r=>{ if(prev && prev.y-r.y > r.h*2.4) lines.push(null); lines.push(r.ws); prev=r; });
  const chunks=[]; let curc=[]; lines.forEach(l=>{ if(l===null){ if(curc.length) chunks.push(curc); curc=[]; } else curc.push(l); }); if(curc.length) chunks.push(curc);
  return chunks.map(c=>alignLines(c).join('\n')).join('\n\n');
}


/* ================= playlists (escala do dia) ================= */
let playlists = uget('playlists', []);
function savePlaylists(){ uset('playlists', playlists); }
let view='home';
function setView(v){ view=v; $$('#viewTabs button').forEach(b=>b.setAttribute('aria-pressed', b.dataset.v===v)); $('#homeView').style.display=v==='home'?'':'none'; $('#songsView').style.display=v==='songs'?'':'none'; $('#plView').style.display=v==='pl'?'':'none';
  if(v==='pl') renderPlaylists(); if(v==='home') renderHome(); if(v==='songs') renderList(); store.set('view',v); syncNav(); }
function syncNav(){ const v=document.body.classList.contains('song-open') ? (plCtx?'pl':'songs') : view; $$('[data-nav]').forEach(b=>b.classList.toggle('on', b.dataset.nav===v)); renderSide(); }
function goNav(v){ if(v==='set'){ openSettings(); return; } if(cur) closeSong(); setView(v); window.scrollTo(0,0); }
$$('[data-nav]').forEach(b=>b.onclick=()=>goNav(b.dataset.nav));
/* menu lateral (computador/tablet) */
function upcoming(){ const t=today(); return [...playlists].filter(p=>p.date && p.date>=t).sort((a,b)=>a.date.localeCompare(b.date)); }
function renderSide(){ const U=$('#snUp'); if(!U) return;
  $('#snNSongs').textContent=SONGS.filter(isDl).length||''; $('#snNPl').textContent=playlists.length||'';
  const up=upcoming().slice(0,4); U.innerHTML=up.length?'':'<div class="sn-none">Nenhum culto marcado</div>';
  up.forEach(pl=>{ const b=document.createElement('button'); b.className='sn-pl';
    b.innerHTML=`<b>${pl.date.slice(8,10)}</b><span><i></i><small>${fmtDate(pl.date).split(',')[0]} · ${pl.items.length} músicas</small></span>`; b.querySelector('i').textContent=pl.name;
    b.onclick=()=>{ if(cur) closeSong(); setView('pl'); openPlEditor(pl); }; U.appendChild(b); });
  let gm={}; try{ gm=GS.meta||{}; }catch(e){}
  $('#snAv').textContent=(profile.trim()[0]||'?').toUpperCase(); $('#snName').textContent=gm.name||profile;
  const on=!!gm.email; $('#snSync').textContent=on?'● sincronizado':'neste aparelho'; $('#snSync').classList.toggle('ok',on); }
$('#snMe').onclick=()=>$('#profBtn').click();
$('#snToggle').onclick=()=>{ prefs.sideMini = document.body.classList.contains('side-mini')?0:1; savePrefs(); applyShell(); };
$('#ssToggle').onclick=()=>{ prefs.ssMini = prefs.ssMini?0:1; savePrefs(); applyShell(); if(cur) requestAnimationFrame(applySongLayout); };
$('#setProf').onclick=()=>{ closePanels(); $('#profBtn').click(); };
/* no computador e no tablet as ferramentas da música e o metrônomo/pad ficam no painel da direita */
const mqWide=matchMedia('(min-width:900px)');
function applyShell(){ const wide=mqWide.matches, B=document.body;
  B.classList.toggle('wide', wide);
  B.classList.toggle('side-mini', wide && (prefs.sideMini!=null ? !!prefs.sideMini : innerWidth<1200));
  B.classList.toggle('ss-mini', wide && !!prefs.ssMini);
  { const acts=$('#songActs'), ar=$('.song-head .artist-row'), fb=$('#favBtn'), yt=$('#ytTop'); // no celular favoritar e YouTube vão para a linha de ações
    if(!wide && fb.parentElement!==acts){ acts.insertBefore(yt, acts.firstChild); acts.insertBefore(fb, acts.firstChild); }
    else if(wide && fb.parentElement!==ar){ ar.appendChild(fb); ar.appendChild(yt); } }
  const ss=$('#ssBody'), tools=$('#tools'), mu=$('#metroUnit'), pu=$('#padUnit');
  if(wide){ if(mu.parentElement!==ss){ ss.appendChild(mu); ss.appendChild(pu); ss.appendChild(tools); } }
  else if(mu.parentElement===ss){ const inner=$('#dock .inner'); inner.appendChild(mu); inner.appendChild(pu); $('#plBar').after(tools); } }
mqWide.addEventListener ? mqWide.addEventListener('change',()=>{ applyShell(); if(cur) requestAnimationFrame(applySongLayout); }) : mqWide.addListener(applyShell);
function renderSsPl(){ const L=$('#ssPl'); if(!L) return; if(!plCtx){ L.innerHTML=''; return; }
  L.innerHTML='<div class="ss-lbl">Na playlist</div>'; plCtx.pl.items.forEach((it,i)=>{ const s2=songById(it.id); if(!s2) return; const b=document.createElement('button'); b.className='ss-it'+(i===plCtx.idx?' on':'');
    b.innerHTML=`<b>${i+1}</b><span></span><em>${songKeyLabel(s2,it.semi)}</em>`; b.querySelector('span').textContent=s2.title; b.onclick=()=>openSong(s2.id,true,{pl:plCtx.pl, idx:i}); L.appendChild(b); }); }
/* ================= início ================= */
function renderHome(){ const H=$('#homeView'); if(!H) return;
  const ago=t=>{ const m=Math.round((Date.now()-t)/60000); if(m<1) return 'agora'; if(m<60) return m+' min'; const h=Math.round(m/60); if(h<24) return h+' h'; const d=Math.round(h/24); return d===1?'ontem':d+' dias'; };
  const rs=recent.map(r=>({s:songById(r.id), t:r.t})).filter(x=>x.s).slice(0,8);
  const up=upcoming(); const nx=up[0] || [...playlists].sort((a,b)=>(b.opened||b.created||0)-(a.opened||a.created||0))[0];
  const others=[...playlists].filter(p=>p!==nx).sort((a,b)=>(b.date||'').localeCompare(a.date||'') || (b.created||0)-(a.created||0)).slice(0,4);
  const hr=new Date().getHours(), hi=hr<12?'Bom dia':hr<18?'Boa tarde':'Boa noite';
  let gm={}; try{ gm=GS.meta||{}; }catch(e){}
  const nome=((gm.name||profile)+'').split(' ')[0];
  const dia=new Date().toLocaleDateString('pt-BR',{weekday:'long', day:'numeric', month:'long'});
  const news=[...SONGS].filter(s=>!isDl(s) && !s.custom).sort((a,b)=>(b.comm?1e9:+b.id||0)-(a.comm?1e9:+a.id||0)).slice(0,6);
  H.innerHTML=`<div class="hm-head"><div><div class="hm-d">${esc(dia.charAt(0).toUpperCase()+dia.slice(1))}</div><h2 class="hm-h"></h2></div><button class="hm-search" id="hmSearch"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg><span>Buscar música, artista ou trecho da letra</span><kbd>Ctrl K</kbd></button></div>
    <div class="hm-grid"><div class="hm-next" id="hmNext"></div><div class="hm-card"><div class="hsec-h"><b>Playlists</b><button class="lnk" data-go="pl">Ver todas ›</button></div><div id="hmPl"></div></div></div>
    <div class="hsec"><div class="hsec-h"><b>Tocadas recentemente</b>${rs.length?'<button class="lnk" data-go="mine">Ver músicas ›</button>':''}</div><div class="hm-rec" id="homeRecent"></div></div>
    <div class="hsec"><div class="hsec-h"><b>Novidades no diretório</b><button class="lnk" data-go="dir">Abrir diretório ›</button></div><div class="hm-news" id="hmNews"></div></div>`;
  H.querySelector('.hm-h').textContent=`${hi}, ${nome} 👋`;
  $('#hmSearch').onclick=()=>{ libMode='mine'; store.set('libMode','mine'); setView('songs'); $('#q').focus(); };
  const N=$('#hmNext');
  if(!nx) N.innerHTML=`<div class="hm-lbl">Próximo culto</div><div class="hm-t">Nenhuma playlist ainda</div><p class="hm-sub">Monte a escala do culto com a ordem e o tom de cada música.</p><button class="btn primary big" id="hmNew">＋ Nova playlist</button>`;
  else { const its=nx.items.map(it=>({it,s:songById(it.id)})).filter(x=>x.s); const all=its.every(x=>isDl(x.s));
    N.innerHTML=`<div class="hm-lbl">${up[0]?'Próximo culto · '+esc(fmtDate(nx.date)):'Última playlist'}</div><div class="hm-t"></div><p class="hm-sub">${its.length} música${its.length===1?'':'s'}${its.length?(all?' · todas baixadas ✓':' · algumas ainda no diretório'):''}</p>
      <div class="hm-set">${its.map(({it,s},i)=>`<button class="hm-si" data-i="${i}"><span class="k">${songKeyLabel(s,it.semi)}</span><b></b></button>`).join('')}</div>
      <div class="hm-acts"><button class="btn primary big" id="hmStart">▶ Iniciar playlist</button><button class="btn big" id="hmEdit">Editar</button></div>`;
    N.querySelector('.hm-t').textContent=nx.name; N.querySelectorAll('.hm-si').forEach((b,i)=>{ b.querySelector('b').textContent=its[i].s.title; b.onclick=()=>{ plTouch(nx); openSong(its[i].s.id,true,{pl:nx, idx:nx.items.indexOf(its[i].it)}); }; });
    $('#hmStart').onclick=()=>{ if(!its.length) return openPlEditor(nx); plTouch(nx); openSong(its[0].s.id,true,{pl:nx, idx:nx.items.indexOf(its[0].it)}); };
    $('#hmEdit').onclick=()=>openPlEditor(nx); }
  const hn=$('#hmNew'); if(hn) hn.onclick=()=>$('#plNew').click();
  const P=$('#hmPl'); if(!others.length) P.innerHTML='<div class="empty sm">As outras playlists aparecem aqui.</div>'; others.forEach(pl=>P.appendChild(plItem(pl)));
  const R=$('#homeRecent');
  if(!rs.length) R.innerHTML=`<div class="empty sm">As músicas que você abrir aparecem aqui.<br><button class="btn primary" data-go="dir">🌐 Procurar no diretório</button></div>`;
  rs.forEach(({s,t})=>{ const o=ov(s), pk=parseKey(s.key); const el=document.createElement('button'); el.className='hm-rc';
    el.innerHTML=`<div class="hm-rt"><span class="k">${pk?keyName(pk.r+(o.semi||0),pk.minor):'–'}</span><small>${ago(t)}</small></div><b></b><span class="hm-ra"></span>`;
    el.querySelector('b').textContent=s.title; el.querySelector('.hm-ra').textContent=s.artist||'—'; el.onclick=()=>openSong(s.id); R.appendChild(el); });
  const W=$('#hmNews'); if(!news.length) W.innerHTML='<div class="empty sm">Você já baixou tudo do diretório 🎉</div>';
  news.forEach(s=>{ const pk=parseKey(s.key); const el=document.createElement('div'); el.className='hm-nw';
    el.innerHTML=`<button class="hm-nwb"><span class="k">${pk?keyName(pk.r,pk.minor):'–'}</span><span class="t"><b></b><small></small></span></button><button class="dlb" title="Baixar para o meu app">${DL_SVG}<span class="dlt">Baixar</span></button>`;
    el.querySelector('b').textContent=s.title; el.querySelector('small').textContent=(s.artist||'')+(s.comm?' · por '+(s.by||'comunidade'):'');
    el.querySelector('.hm-nwb').onclick=()=>openSong(s.id); el.querySelector('.dlb').onclick=async e=>{ const d=e.currentTarget; d.disabled=true; d.classList.add('ld'); d.innerHTML=''; await addToLib([s.id]); };
    W.appendChild(el); });
  H.querySelectorAll('[data-go]').forEach(b=>b.onclick=()=>{ const g=b.dataset.go; if(g==='pl') setView('pl'); else { libMode=g; store.set('libMode',g); if(g==='dir') commRefresh(); setView('songs'); } }); }
$('#viewTabs').onclick=e=>{ const b=e.target.closest('button'); if(b) setView(b.dataset.v); };
const fmtDate = d => { if(!d) return ''; const [y,m,dd]=d.split('-'); const dt=new Date(+y,+m-1,+dd); return dt.toLocaleDateString('pt-BR',{weekday:'short', day:'2-digit', month:'2-digit'}); };
const today = () => { const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); };
function songKeyLabel(s, sm){ const pk=parseKey(s.key); return pk?keyName(pk.r+(sm||0),pk.minor):'–'; }
function renderPlaylists(){
  const L=$('#plList'); L.innerHTML='';
  const sorted=[...playlists].sort((a,b)=>(b.date||'').localeCompare(a.date||'') || b.created-a.created);
  if(!sorted.length){ L.innerHTML='<div class="empty">Nenhuma playlist ainda.<br>Crie a escala do louvor do dia e adicione as músicas na ordem do culto.</div>'; return; }
  sorted.forEach(pl=>L.appendChild(plItem(pl)));
}
function plItem(pl){ const el=document.createElement('button'); el.className='item pl';
    const names=pl.items.map(it=>{ const s=SONGS.find(x=>x.id===it.id); return s?s.title:'?'; });
    el.innerHTML=`<div class="k cal"><b>${pl.date?pl.date.slice(8,10):'—'}</b><small>${pl.date?new Date(pl.date+'T12:00').toLocaleDateString('pt-BR',{month:'short'}).replace('.',''):''}</small></div><div class="t"><b></b><span></span></div><div class="m"><span class="bpm">${pl.items.length}</span> músicas<br><span>${pl.date?fmtDate(pl.date).split(',')[0]:''}</span></div>`;
    el.querySelector('.t b').textContent=pl.name; el.querySelector('.t span').textContent=names.join(' · ')||'vazia';
    el.onclick=()=>openPlEditor(pl); return el; }
$('#plNew').onclick=()=>{ const pl={id:'p'+Date.now().toString(36), name:'Escala '+new Date().toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}), date:today(), items:[], created:Date.now()}; playlists.push(pl); savePlaylists(); openPlEditor(pl); };
let plEd=null;
function plTouch(pl){ pl.opened=Date.now(); savePlaylists(); const miss=pl.items.map(it=>it.id).filter(id=>{ const s=songById(id); return s && !isDl(s); }); if(miss.length) addToLib(miss, true); }
function openPlEditor(pl){ plEd=pl; plTouch(pl); $('#plName').value=pl.name; $('#plDate').value=pl.date||''; $('#plQ').value=''; renderPlItems(); renderPlSearch(); openPanel('#plPanel'); }
$('#plName').oninput=e=>{ plEd.name=e.target.value; savePlaylists(); };
$('#plDate').onchange=e=>{ plEd.date=e.target.value; savePlaylists(); };
function renderPlItems(){
  const L=$('#plItems'); L.innerHTML='';
  if(!plEd.items.length){ L.innerHTML='<div class="src" style="padding:10px 2px">Busque abaixo e toque numa música para adicionar.</div>'; }
  plEd.items.forEach((it,i)=>{ const s=SONGS.find(x=>x.id===it.id); const row=document.createElement('div'); row.className='plrow';
    row.innerHTML=`<span class="n">${i+1}</span><button class="go"><b></b><small></small></button>
      <div class="kctl"><button class="mini" data-a="kd" aria-label="Meio tom abaixo">−</button><span class="kv">${s?songKeyLabel(s,it.semi):'–'}</span><button class="mini" data-a="ku" aria-label="Meio tom acima">+</button></div>
      <button class="mini" data-a="up" aria-label="Subir" ${i?'':'disabled'}>↑</button><button class="mini" data-a="dn" aria-label="Descer" ${i<plEd.items.length-1?'':'disabled'}>↓</button><button class="mini" data-a="rm" aria-label="Remover">✕</button>`;
    row.querySelector('b').textContent=s?s.title:'(música não encontrada)'; row.querySelector('small').textContent=s?((s.artist||'')+(bpmOf(s)?' · '+bpmOf(s)+' bpm':'')):'';
    row.querySelector('.go').onclick=()=>{ if(!s) return; closePanels(); openSong(s.id,true,{pl:plEd, idx:i}); };
    row.onclick=e=>{ const b=e.target.closest('[data-a]'); if(!b) return; const a=b.dataset.a, I=plEd.items;
      if(a==='rm') I.splice(i,1); else if(a==='up'&&i) [I[i-1],I[i]]=[I[i],I[i-1]]; else if(a==='dn'&&i<I.length-1) [I[i+1],I[i]]=[I[i],I[i+1]];
      else if(a==='ku'||a==='kd'){ it.semi=normSemi((it.semi||0)+(a==='ku'?1:-1)); }
      savePlaylists(); renderPlItems(); };
    L.appendChild(row); });
  $('#plCount').textContent=plEd.items.length?`${plEd.items.length} música${plEd.items.length>1?'s':''}`:'';
}
function renderPlSearch(){ const q=norm($('#plQ').value.trim()); const R=$('#plResults'); R.innerHTML='';
  if(!q){ R.innerHTML=''; return; } const w=q.split(/\s+/);
  SONGS.filter(s=>w.every(x=>s._q.includes(x))).slice(0,30).forEach(s=>{ const b=document.createElement('button'); b.className='pres';
    b.innerHTML=`<span class="k">${songKeyLabel(s,ov(s).semi)}</span><span class="t"><b></b><small></small></span><span class="add">＋</span>`; b.querySelector('b').textContent=s.title; b.querySelector('small').textContent=s.artist||'';
    if(!isDl(s)) b.querySelector('small').textContent+=(s.artist?' · ':'')+'diretório (baixa ao adicionar)';
    b.onclick=()=>{ plEd.items.push({id:s.id, semi:ov(s).semi||0}); savePlaylists(); if(!isDl(s)) addToLib([s.id], true); renderPlItems(); toast('Adicionada: '+s.title); }; R.appendChild(b); }); }
$('#plQ').addEventListener('input', renderPlSearch);
$('#plStartMetro').onclick=()=>{ setView2(VIEW_PRESETS.metro); $('#plStart').click(); };
$('#plStart').onclick=()=>{ const it=plEd.items[0]; if(!it) return toast('Adicione músicas primeiro'); plTouch(plEd); closePanels(); openSong(it.id,true,{pl:plEd, idx:0}); };
$('#plDel').onclick=()=>{ if(!confirm(`Excluir a playlist "${plEd.name}"?`)) return; playlists=playlists.filter(p=>p!==plEd); savePlaylists(); closePanels(); renderPlaylists(); };
async function packLink(obj){ const json=JSON.stringify(obj);
  if(window.CompressionStream){ try{ const buf=await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer();
    let bin=''; new Uint8Array(buf).forEach(b=>bin+=String.fromCharCode(b)); return 'z'+btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''); }catch(e){} }
  return b64e(json); }
async function unpackLink(str){ if(str[0]!=='z') return JSON.parse(b64d(str));
  const bin=atob(str.slice(1).replace(/-/g,'+').replace(/_/g,'/')); const u=Uint8Array.from(bin,c=>c.charCodeAt(0));
  return JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()); }
const SHARE_OV=['body','capo','bpm','pad','note','youtube'];
const b64e = str => btoa(unescape(encodeURIComponent(str))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const b64d = str => decodeURIComponent(escape(atob(str.replace(/-/g,'+').replace(/_/g,'/'))));
$('#plShare').onclick=async()=>{
  const cs=[]; plEd.items.forEach(it=>{ const s=SONGS.find(x=>x.id===it.id); if(s&&s.custom&&!cs.find(c=>c.id===s.id)) cs.push({id:s.id,title:s.title,artist:s.artist,key:s.key,pad:s.pad,bpm:s.bpm,capo:s.capo,note:s.note,youtube:s.youtube,body:s.body}); });
  // músicas da base que o usuário modificou (letra, anotações, capo, BPM…) vão junto
  const os={}; plEd.items.forEach(it=>{ const s=SONGS.find(x=>x.id===it.id); const o=s&&!s.custom?overrides[s.id]:null; if(!o) return;
    const q={}; SHARE_OV.forEach(k=>{ if(o[k]!=null) q[k]=o[k]; }); if(Object.keys(q).length) os[s.id]=q; });
  const data={n:plEd.name, d:plEd.date, i:plEd.items.map(it=>[it.id, it.semi||0]), f:(GS.meta.name||profile)}; if(cs.length) data.c=cs; if(Object.keys(os).length) data.o=os;
  const url=location.origin+location.pathname+'#pl='+await packLink(data);
  const lines=plEd.items.map((it,i)=>{ const s=SONGS.find(x=>x.id===it.id); return s?`${i+1}. ${s.title} — ${songKeyLabel(s,it.semi)}${bpmOf(s)?' · '+bpmOf(s)+' bpm':''}`:''; }).filter(Boolean);
  const text=`🎵 ${plEd.name}${plEd.date?' ('+fmtDate(plEd.date)+')':''}\n${lines.join('\n')}\n\nAbrir no app: ${url}`;
  if(navigator.share){ try{ await navigator.share({title:plEd.name, text}); return; }catch(e){ if(e.name==='AbortError') return; } }
  try{ await navigator.clipboard.writeText(text); toast('Escala copiada — cole no WhatsApp ✔'); }catch(e){ prompt('Copie a escala:', text); } };
if(prefs.autoPad==null) prefs.autoPad=1; if(prefs.autoMetro==null) prefs.autoMetro=1;
function renderPlBar(){ const b=$('#plBar'); renderSsPl(); if(!plCtx){ b.style.display='none'; return; }
  const nx=plCtx.pl.items[plCtx.idx+1]; const ns=nx?SONGS.find(x=>x.id===nx.id):null;
  b.style.display=''; b.innerHTML=`<div class="plb-t"><span>▶ <b></b> · ${plCtx.idx+1} de ${plCtx.pl.items.length}</span>${ns?`<small>Próxima: <i></i> (${songKeyLabel(ns,nx.semi)}${bpmOf(ns)?' · '+bpmOf(ns)+' bpm':''})</small>`:'<small>Última música</small>'}</div>
    <div class="plb-auto"><span>Ao trocar:</span><button class="tg ${prefs.autoPad?'on':''}" data-k="autoPad" title="Pad continua tocando e muda de tom sozinho">Pad ${prefs.autoPad?'segue':'para'}</button><button class="tg ${prefs.autoMetro?'on':''}" data-k="autoMetro" title="Metrônomo continua tocando com o novo BPM">Metrônomo ${prefs.autoMetro?'segue':'para'}</button></div>
    ${ns?'<button class="btn primary sm" id="plNext">Próxima ›</button>':''}<button class="mini" id="plBarOpen" aria-label="Ver playlist">☰</button>`;
  b.querySelector('b').textContent=plCtx.pl.name; if(ns) b.querySelector('i').textContent=ns.title;
  $('#plBarOpen').onclick=()=>openPlEditor(plCtx.pl);
  if(ns) $('#plNext').onclick=()=>openSong(ns.id,true,{pl:plCtx.pl, idx:plCtx.idx+1});
  b.querySelectorAll('.tg').forEach(t=>t.onclick=()=>{ prefs[t.dataset.k]=prefs[t.dataset.k]?0:1; savePrefs(); renderPlBar(); }); }
/* add current song to a playlist */
$('#addPlBtn').onclick=()=>{ const L=$('#addPlList'); L.innerHTML='';
  const sorted=[...playlists].sort((a,b)=>(b.date||'').localeCompare(a.date||''));
  sorted.forEach(pl=>{ const b=document.createElement('button'); b.className='pres'; const has=pl.items.some(x=>x.id===cur.id);
    b.innerHTML=`<span class="k cal sm">${pl.date?pl.date.slice(8,10)+'/'+pl.date.slice(5,7):'—'}</span><span class="t"><b></b><small>${pl.items.length} músicas${has?' · já está nela':''}</small></span><span class="add">＋</span>`; b.querySelector('b').textContent=pl.name;
    b.onclick=()=>{ pl.items.push({id:cur.id, semi}); savePlaylists(); if(!isDl(cur)) addToLib([cur.id], true); closePanels(); toast(`Adicionada em "${pl.name}" no tom ${keyName(curKey()?curKey().r:0, curKey()?curKey().minor:false)}`); }; L.appendChild(b); });
  if(!sorted.length) L.innerHTML='<div class="src" style="padding:6px 2px 10px">Você ainda não tem playlists. Crie uma abaixo.</div>';
  $('#addPlName').value='Escala '+new Date().toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'}); openPanel('#addPlPanel'); };
$('#addPlCreate').onclick=()=>{ const n=$('#addPlName').value.trim()||'Nova playlist'; const pl={id:'p'+Date.now().toString(36), name:n, date:today(), items:[{id:cur.id, semi}], created:Date.now()}; playlists.push(pl); savePlaylists(); if(!isDl(cur)) addToLib([cur.id], true); closePanels(); toast(`Playlist "${n}" criada ✔`); };
/* receiving a shared playlist link */
function checkSharedPlaylist(){ const m=/#pl=([\w-]+)/.exec(location.hash); if(!m) return false;
  history.replaceState({},'',location.pathname);
  unpackLink(m[1]).then(receivePlaylist).catch(e=>{ console.error(e); toast('Link de playlist inválido'); });
  return true; }
function receivePlaylist(d){
  try{
    (d.c||[]).forEach(c=>{ if(!SONGS.find(x=>String(x.id)===String(c.id))){ custom.push({...c, custom:true, padAlt:[]}); } });
    // músicas modificadas por quem compartilhou
    const remap={}; let nOv=0, nCopy=0;
    Object.entries(d.o||{}).forEach(([id,q])=>{ const s=SONGS.find(x=>String(x.id)===String(id)); if(!s||s.custom) return;
      const mine=overrides[s.id]||{}; const same=SHARE_OV.every(k=>(mine[k]??null)===(q[k]??null));
      if(same) return;
      const mineHas=SHARE_OV.some(k=>mine[k]!=null);
      if(!mineHas){ overrides[s.id]={...mine, ...q}; nOv++; return; }
      // você já tem sua própria versão: a de quem compartilhou entra como outra versão da música
      const copy={ id:'u'+Date.now().toString(36)+Math.random().toString(36).slice(2,5), custom:true, title:s.title, artist:s.artist, key:s.key,
        pad:q.pad||s.pad||'', padAlt:[], bpm:q.bpm||s.bpm||null, capo:q.capo!=null?q.capo:(s.capo||0), note:q.note!=null?q.note:(s.note||''),
        youtube:q.youtube||s.youtube||'', body:q.body!=null?q.body:s._ob, from:d.f||'' };
      custom.push(copy); remap[String(s.id)]=copy.id; nCopy++; });
    if(nOv) saveOverrides();
    uset('custom',custom); rebuild();
    const pl={id:'p'+Date.now().toString(36), name:d.n||'Playlist recebida', date:d.d||today(), items:(d.i||[]).map(([id,sm])=>({id:remap[String(id)]||String(id), semi:sm||0})).filter(it=>SONGS.find(x=>String(x.id)===it.id)), created:Date.now()};
    const same=playlists.find(p=>p.name===pl.name && p.date===pl.date);
    if(same && !confirm(`Você já tem "${pl.name}". Substituir pela versão recebida?`)) { setView('pl'); return true; }
    if(same) Object.assign(same,{items:pl.items}); else playlists.push(pl);
    const got=(same||pl).items.map(it=>it.id); savePlaylists(); setView('pl'); openPlEditor(same||pl);
    addToLib(got, true).then(n=>{ if(n) toast(`${n} música(s) da playlist baixada(s) para o seu app ✔`); });
    toast('Playlist recebida e salva para '+profile+' ✔'+(nOv||nCopy?` · ${nOv+nCopy} música(s) com as modificações de ${d.f||'quem enviou'}`:''));
  }catch(e){ console.error(e); toast('Link de playlist inválido'); } }


/* ================= tela cheia (stage) ================= */
if(prefs.stageFont==null) prefs.stageFont=24;
let scrollRAF=0, scrollOn=false, scrollLast=0;
function stageRender(){ if(!cur) return; const st=$('#stage');
  $('#stageTitle').textContent=cur.title; $('#stageKey').textContent=(curKey()?keyName(curKey().r,curKey().minor):'')+(capoOf(cur)?' · capo '+capoOf(cur):'')+' · '+bpm+' bpm'+(plCtx?` · ${plCtx.idx+1}/${plCtx.pl.items.length}`:'');
  $('#stageCifra').innerHTML = cur._has ? renderCifra(cur.body, displayShift(), writtenFlats()) : '<div class="nocifra"><div class="big">Sem cifra</div></div>';
  st.classList.toggle('inpl', !!plCtx);
  if(plCtx){ $('#stagePrev').disabled=plCtx.idx<=0; $('#stageNext').disabled=plCtx.idx>=plCtx.pl.items.length-1; }
  $('#stagePad').disabled=!padRoot(); st.scrollTop=0; syncStageMetro(); applyStageLayout(); }
function stageGo(dir){ if(!plCtx) return; const j=plCtx.idx+dir, it=plCtx.pl.items[j]; if(!it) return toast(dir>0?'Última música da playlist':'Primeira música da playlist');
  stopScroll(); openSong(it.id,true,{pl:plCtx.pl, idx:j}); stageRender(); }
$('#stagePrev').onclick=()=>stageGo(-1);
$('#stageNext').onclick=()=>stageGo(1);
$('#stagePad').onclick=()=>pad.toggle();
function openStage(){
  if(!cur) return; const st=$('#stage');
  st.style.setProperty('--sfs', prefs.stageFont+'px'); st.classList.add('open'); document.body.classList.add('modal');
  stageRender();
  const el=document.documentElement; if(el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen().catch(()=>{});
}
function closeStage(){ $('#stage').classList.remove('open'); document.body.classList.remove('modal'); stopScroll(); if(document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(()=>{}); }
function stageFont(v){ prefs.stageFont=Math.max(12,Math.min(64,v)); savePrefs(); $('#stage').style.setProperty('--sfs', prefs.stageFont+'px'); }
function applyStageLayout(){ const st=$('#stage'), el=$('#stageCifra'); const fit=prefs.stageLayout==='fit'; st.classList.toggle('fitmode',fit); $('#stageLayout').classList.toggle('on',fit);
  $('#stageLayout').innerHTML = fit ? '▦<span class="lbl"> Encaixado</span>' : '☰<span class="lbl"> Rolando</span>';
  if(!fit){ unfit(el); return; }
  const bar=$('.stage-bar').getBoundingClientRect().height; const W=st.clientWidth-28, H=window.innerHeight-bar-20;
  fitInto(el, W, H, prefs.stageFitAdj||0); }
function fitStage(){ const box=$('#stageCifra'), st=$('#stage'); const lines=[...box.querySelectorAll('.ln')].map(l=>l.textContent.length); const maxc=Math.max(20,...lines);
  const w=st.clientWidth-40; stageFont(Math.floor(w/(maxc*0.62))); toast('Fonte ajustada à largura da tela'); }
function startScroll(){ scrollOn=true; scrollLast=performance.now(); $('#stageScroll').classList.add('on'); const st=$('#stage'); let acc=0;
  const step=t=>{ if(!scrollOn) return; const dt=(t-scrollLast)/1000; scrollLast=t; acc+=dt*(prefs.scrollSpeed||30); const px=Math.floor(acc); if(px){ st.scrollTop+=px; acc-=px; }
    if(st.scrollTop+st.clientHeight>=st.scrollHeight-2){ stopScroll(); return; } scrollRAF=requestAnimationFrame(step); }; scrollRAF=requestAnimationFrame(step); }
function stopScroll(){ scrollOn=false; cancelAnimationFrame(scrollRAF); const b=$('#stageScroll'); if(b) b.classList.remove('on'); }
function stageBtnState(sel,on,label){ const b=$(sel); if(!b) return; b.classList.toggle('on',on); b.innerHTML=(on?SP_PAUSE:SP_PLAY)+label; b.setAttribute('aria-label',(on?'Pausar ':'Tocar ')+(label==='Pad'?'o pad':'o metrônomo')); }
function syncStageMetro(){ stageBtnState('#stageMetro', metro.on, 'Metrônomo'); stageBtnState('#stagePad', !!(typeof pad!=='undefined' && pad.on), 'Pad'); }
$('#stageBtn').onclick=openStage;
$('#stageClose').onclick=closeStage;
$('#stageFDown').onclick=()=>{ if(prefs.stageLayout==='fit'){ prefs.stageFitAdj=(prefs.stageFitAdj||0)-1; savePrefs(); applyStageLayout(); } else stageFont(prefs.stageFont-2); };
$('#stageFUp').onclick=()=>{ if(prefs.stageLayout==='fit'){ prefs.stageFitAdj=(prefs.stageFitAdj||0)+1; savePrefs(); applyStageLayout(); } else stageFont(prefs.stageFont+2); };
$('#stageLayout').onclick=()=>{ prefs.stageLayout = prefs.stageLayout==='fit'?'scroll':'fit'; savePrefs(); applyStageLayout(); toast(prefs.stageLayout==='fit'?'Música inteira na tela':'Modo rolagem'); };
if($('#stageFit')) $('#stageFit').onclick=()=>{ if(prefs.stageLayout==='fit'){ prefs.stageFitAdj=0; savePrefs(); applyStageLayout(); toast('Encaixe automático'); } else fitStage(); };
$('#stageScroll').onclick=()=> scrollOn?stopScroll():startScroll();
$('#stageSlower').onclick=()=>{ prefs.scrollSpeed=Math.max(5,(prefs.scrollSpeed||30)-5); savePrefs(); toast('Rolagem: '+prefs.scrollSpeed); };
$('#stageFaster').onclick=()=>{ prefs.scrollSpeed=Math.min(200,(prefs.scrollSpeed||30)+5); savePrefs(); toast('Rolagem: '+prefs.scrollSpeed); };
$('#stageMetro').onclick=()=>{ metro.toggle(); syncStageMetro(); };
document.addEventListener('fullscreenchange',()=>{ if(!document.fullscreenElement && $('#stage').classList.contains('open')){} });

/* page turner: Bluetooth pedals send PageDown/PageUp or arrow keys */
function turnPage(dir){
  const stage=$('#stage').classList.contains('open');
  const el = stage ? $('#stageCifra') : $('#cifra');
  const fit = el.classList.contains('fit');
  if(fit){ const sc = stage ? el : el.parentElement; const box = el.classList.contains('overflow') ? el : sc; box.scrollBy({left: dir*box.clientWidth*0.95, behavior:'smooth'}); return; }
  if(stage){ const st=$('#stage'); st.scrollBy({top: dir*(st.clientHeight-80), behavior:'smooth'}); }
  else window.scrollBy({top: dir*(window.innerHeight-200), behavior:'smooth'});
}

/* ================= sugestões de medley ================= */
const tonalId = k => k ? mod12(k.minor ? k.r+3 : k.r) : null;   // relative major shares the same notes
function effKey(s){ const pk=parseKey(s.key); if(!pk) return null; const it = (cur===s) ? semi : (ov(s).semi||0); return {r:pk.r+it, minor:pk.minor}; }
function renderSuggest(){
  const box=$('#suggest'); if(!cur){ box.innerHTML=''; return; }
  const k=curKey(); const b=bpm;
  if(!k){ box.innerHTML=''; return; }
  const tid=tonalId(k);
  const cands=SONGS.filter(s=>s.id!==cur.id && !s.medley).map(s=>{ const ek=effKey(s); if(!ek) return null; const sb=bpmOf(s);
      const same=tonalId(ek)===tid, exact=same && mod12(ek.r)===mod12(k.r) && ek.minor===k.minor;
      const d=sb?Math.abs(sb-b):99; const half=sb?Math.min(Math.abs(sb*2-b),Math.abs(sb/2-b)):99;
      return {s,ek,sb,same,exact,d,half}; }).filter(Boolean);
  const top=cands.filter(c=>c.same && (c.d<=8 || c.half<=4)).sort((a,b)=>(a.d-b.d)||(b.exact-a.exact)||(b.s._has-a.s._has)).slice(0,10);
  const near=cands.filter(c=>c.same && !(c.d<=8||c.half<=4)).sort((a,b)=>a.d-b.d).slice(0,6);
  const row=c=>`<div class="sg"><button class="sg-open" data-id="${c.s.id}"><span class="k">${keyName(c.ek.r,c.ek.minor)}</span><span class="t"><b>${esc(c.s.title)}</b><small>${esc(c.s.artist||'')}${c.sb?' · '+c.sb+' bpm':''}${c.d<=8?(c.d===0?' · mesmo BPM':` · ${c.d} bpm de diferença`):(c.half<=4?' · BPM em meio tempo/dobro':'')}${c.exact?'':' · tom relativo'}${c.s._has?'':' · sem cifra'}</small></span></button><button class="mini sg-add" data-id="${c.s.id}" title="Criar medley com esta música" aria-label="Criar medley">＋</button></div>`;
  box.innerHTML = `<div class="sg-head"><b>Sugestões de medley</b><small>Músicas do repertório no tom ${keyName(k.r,k.minor)} (ou relativo ${keyName(k.minor?k.r+3:k.r-3,!k.minor)}) com BPM próximo de ${b}</small></div>`+
    (top.length? top.map(row).join('') : '<div class="src" style="padding:6px 2px">Nenhuma música com tom e BPM parecidos.</div>')+
    (near.length? `<details class="sg-more"><summary>Mesmo tom, BPM diferente (${near.length})</summary>${near.map(row).join('')}</details>`:'')+
    `<button class="btn" id="sgMedley" style="margin-top:10px">🎼 Criar medley a partir desta música</button>`;
  box.querySelectorAll('.sg-open').forEach(x=>x.onclick=()=>openSong(x.dataset.id));
  box.querySelectorAll('.sg-add').forEach(x=>x.onclick=()=>{ const o=SONGS.find(s=>s.id===x.dataset.id); ensureBody(o).then(()=>openMedley(null, cur, o)).catch(()=>toast('Sem internet para baixar esta música')); });
  $('#sgMedley').onclick=()=>openMedley(null, cur);
}

/* ================= medleys ================= */
const LABELS=['Intro','Primeira Parte','Segunda Parte','Verso','Pré-Refrão','Refrão','Ponte','Solo','Interlúdio','Transição','Final'];
function splitSections(body){
  const out=[]; let curS=null;
  (body||'').split('\n').forEach(l=>{ const m=/^\s*\[([^\]]+)\]\s*(.*)$/.exec(l);
    if(m){ curS={name:m[1].trim(), lines:[]}; out.push(curS); const rest=(m[2]||'').trim(); if(rest && isChordLine(rest)) curS.lines.push(rest); else if(rest) curS.rep=rest; return; }
    if(!curS){ curS={name:'Início', lines:[]}; out.push(curS); } curS.lines.push(l); });
  out.forEach(s=>{ while(s.lines.length && !s.lines[s.lines.length-1].trim()) s.lines.pop(); while(s.lines.length && !s.lines[0].trim()) s.lines.shift(); s.text=s.lines.join('\n'); });
  return out.filter(s=>s.text.trim() || s.rep!==undefined || true);
}
function guessLabel(name){ const n=norm(name); if(/refr/.test(n)) return 'Refrão'; if(/pre/.test(n)) return 'Pré-Refrão'; if(/ponte|bridge/.test(n)) return 'Ponte'; if(/intro/.test(n)) return 'Intro';
  if(/solo/.test(n)) return 'Solo'; if(/final|fim/.test(n)) return 'Final'; if(/segunda/.test(n)) return 'Segunda Parte'; if(/primeira|verso|estrofe/.test(n)) return 'Primeira Parte'; if(/interl/.test(n)) return 'Interlúdio'; if(/transi|passagem/.test(n)) return 'Transição'; return name; }
function writtenKeyOf(s){ const pk=parseKey(s.key); if(!pk) return null; return {r:pk.r-(s.capo||0), minor:pk.minor}; }
function autoSemi(s, mk){ const wk=writtenKeyOf(s); if(!wk||!mk) return 0; return normSemi(tonalId(mk)-tonalId(wk)); }
let MD=null; // medley being edited
function openMedley(existing, base, also){
  if(existing && existing.medley){ MD=JSON.parse(JSON.stringify(existing.medley)); MD.pad=existing.medley.pad||existing.pad||''; MD.id=existing.id; MD.title=existing.title; MD.bpm=existing.bpm; }
  else {
    const k = base ? (base===cur? curKey() : effKey(base)) : null;
    MD={ id:null, title:'Medley: '+(base?base.title:'')+(also?' + '+also.title:''), key:k?SHARP[mod12(k.r)]+(k.minor?'m':''):'C', bpm: base? (base===cur?bpm:bpmOf(base)) : null, parts:[] };
    const addAll = s => splitSections(s.body).forEach(sec=>{ if(!sec.text.trim()) return; MD.parts.push({songId:s.id, from:sec.name, label:guessLabel(sec.name), reps:repsOf(sec.rep), text:sec.text, semi:autoSemi(s,parseKey(MD.key)), auto:true}); });
    if(base) addAll(base); if(also) addAll(also);
  }
  $('#mdTitle').value=MD.title; fillSelect($('#mdKey'), keyOptions(), MD.key); $('#mdBpm').value=MD.bpm||''; fillSelect($('#mdPad'), keyOptions(), MD.pad||'', 'Igual ao tom do medley');
  $('#mdQ').value=''; $('#mdSrc').innerHTML=''; mdSrcSong=null;
  renderMdParts(); renderMdSearch(); openPanel('#medleyPanel');
}
function repsOf(rep){ const m=/(\d+)\s*[xX]|(\d+)\s*vez/i.exec(rep||''); return m? +(m[1]||m[2]) : 1; }
$('#mdTitle').oninput=e=>{ MD.title=e.target.value; };
$('#mdPad').onchange=e=>{ MD.pad=e.target.value; };
$('#mdBpm').oninput=e=>{ MD.bpm=parseInt(e.target.value,10)||null; };
$('#mdKey').onchange=e=>{ MD.key=e.target.value; MD.parts.forEach(p=>{ if(p.auto){ const s=SONGS.find(x=>x.id===p.songId); if(s) p.semi=autoSemi(s,parseKey(MD.key)); } }); renderMdParts(); };
function partHTML(p){ const mk=parseKey(MD.key); return renderCifra(p.text, p.semi||0, mk?useFlats(mk.r,mk.minor):false); }
function renderMdParts(){
  const L=$('#mdParts'); L.innerHTML='';
  if(!MD.parts.length) L.innerHTML='<div class="src" style="padding:12px 4px">Nenhuma parte ainda. Escolha uma música ao lado e adicione refrão, ponte ou um trecho selecionado.</div>';
  MD.parts.forEach((p,i)=>{ const s=SONGS.find(x=>x.id===p.songId); const wk=s?writtenKeyOf(s):null; const mk=parseKey(MD.key);
    const el=document.createElement('div'); el.className='mdp';
    el.innerHTML=`<div class="mdp-h"><span class="n">${i+1}</span>
      <select class="lab">${[...new Set(LABELS.concat([p.label]))].map(l=>`<option ${l===p.label?'selected':''}>${esc(l)}</option>`).join('')}</select>
      <label class="reps">×<input type="number" min="1" max="12" value="${p.reps||1}"></label>
      <span class="spacer"></span>
      <button class="mini" data-a="up" ${i?'':'disabled'} aria-label="Subir">↑</button><button class="mini" data-a="dn" ${i<MD.parts.length-1?'':'disabled'} aria-label="Descer">↓</button><button class="mini" data-a="rm" aria-label="Remover">✕</button></div>
      <div class="mdp-src"><span></span><span class="tr"><button class="mini" data-a="td" aria-label="Meio tom abaixo">−</button><b>${wk&&mk?keyName(wk.r+(p.semi||0),wk.minor):'—'}</b><button class="mini" data-a="tu" aria-label="Meio tom acima">+</button></span></div>
      <div class="cifra mdp-body">${partHTML(p)}</div>`;
    el.querySelector('.mdp-src span').textContent=(s?s.title:'?')+' — '+(p.from||'trecho')+(wk?` (original ${keyName(wk.r,wk.minor)})`:'');
    el.querySelector('.lab').onchange=e=>{ p.label=e.target.value; };
    el.querySelector('.reps input').oninput=e=>{ p.reps=Math.max(1,Math.min(12,parseInt(e.target.value,10)||1)); };
    el.onclick=e=>{ const b=e.target.closest('[data-a]'); if(!b) return; const a=b.dataset.a, P=MD.parts;
      if(a==='rm') P.splice(i,1); else if(a==='up') [P[i-1],P[i]]=[P[i],P[i-1]]; else if(a==='dn') [P[i+1],P[i]]=[P[i],P[i+1]];
      else if(a==='tu'||a==='td'){ p.semi=normSemi((p.semi||0)+(a==='tu'?1:-1)); p.auto=false; }
      renderMdParts(); };
    L.appendChild(el); });
  $('#mdCount').textContent=MD.parts.length?`${MD.parts.length} parte${MD.parts.length>1?'s':''}`:'';
}
let mdSrcSong=null;
function renderMdSearch(){ const q=norm($('#mdQ').value.trim()), R=$('#mdResults'); R.innerHTML=''; if(!q) return;
  const w=q.split(/\s+/); const mk=parseKey(MD.key);
  SONGS.filter(s=>s._has && !s.medley && w.every(x=>s._q.includes(x))).slice(0,20).forEach(s=>{ const ek=effKey(s); const b=document.createElement('button'); b.className='pres';
    b.innerHTML=`<span class="k">${ek?keyName(ek.r,ek.minor):'–'}</span><span class="t"><b></b><small></small></span><span class="add">›</span>`; b.querySelector('b').textContent=s.title;
    b.querySelector('small').textContent=(s.artist||'')+(bpmOf(s)?' · '+bpmOf(s)+' bpm':'')+(ek&&mk&&tonalId(ek)===tonalId(mk)?' · mesmo tom ✓':'');
    b.onclick=()=>pickMdSource(s); R.appendChild(b); }); }
$('#mdQ').addEventListener('input', renderMdSearch);
function pickMdSource(s){ if(needsBody(s)){ ensureBody(s).then(()=>pickMdSource(s)).catch(()=>toast('Sem internet para baixar esta música')); return; } mdSrcSong=s; $('#mdResults').innerHTML=''; $('#mdQ').value='';
  const secs=splitSections(s.body); const box=$('#mdSrc');
  box.innerHTML=`<div class="mds-h"><b></b><button class="mini" id="mdSrcClose" aria-label="Fechar">✕</button></div>
   <div class="mds-secs"></div>
   <div class="mds-free"><div class="src">Ou selecione um trecho no texto abaixo (arraste com o dedo ou o mouse) e toque em “Adicionar trecho”:</div>
   <textarea id="mdFree" readonly spellcheck="false"></textarea>
   <div class="mds-row"><select id="mdFreeLab">${LABELS.map(l=>`<option ${l==='Refrão'?'selected':''}>${l}</option>`).join('')}</select><label class="reps">×<input id="mdFreeReps" type="number" min="1" max="12" value="1"></label><button class="btn primary" id="mdFreeAdd">＋ Adicionar trecho</button></div></div>
   <button class="btn" id="mdAll" style="margin-top:8px">＋ Música inteira</button>`;
  box.querySelector('.mds-h b').textContent=s.title+(s.artist?' — '+s.artist:'');
  const SS=box.querySelector('.mds-secs');
  secs.forEach(sec=>{ if(!sec.text.trim()) return; const d=document.createElement('div'); d.className='mds';
    d.innerHTML=`<div class="mds-t"><b></b><button class="btn sm">＋ Adicionar</button></div><div class="cifra mds-body"></div>`;
    d.querySelector('b').textContent=sec.name+(sec.rep?' · '+sec.rep:''); d.querySelector('.mds-body').innerHTML=renderCifra(sec.text,0,false);
    d.querySelector('button').onclick=()=>addPart(s, sec.name, guessLabel(sec.name), repsOf(sec.rep), sec.text); SS.appendChild(d); });
  $('#mdFree').value=s.body;
  $('#mdSrcClose').onclick=()=>{ box.innerHTML=''; mdSrcSong=null; };
  $('#mdAll').onclick=()=>secs.forEach(sec=>{ if(sec.text.trim()) addPart(s, sec.name, guessLabel(sec.name), repsOf(sec.rep), sec.text, true); });
  $('#mdFreeAdd').onclick=()=>{ const ta=$('#mdFree'); let t=ta.value.slice(ta.selectionStart, ta.selectionEnd);
    if(!t.trim()) return toast('Selecione um trecho do texto primeiro');
    // expand selection to whole lines so chords stay aligned
    let st=ta.value.lastIndexOf('\n', ta.selectionStart-1)+1; let en=ta.value.indexOf('\n', ta.selectionEnd-1); if(en<0) en=ta.value.length;
    // if the first line is lyrics, bring the chord line above it too
    const firstLine=ta.value.slice(st, (ta.value.indexOf('\n',st)+1||ta.value.length+1)-1);
    if(!isChordLine(firstLine) && st>0){ const ps=ta.value.lastIndexOf('\n', st-2)+1; const prev=ta.value.slice(ps, st-1); if(isChordLine(prev)) st=ps; }
    t=ta.value.slice(st,en);
    t=t.split('\n').filter(l=>!/^\s*\[[^\]]+\]\s*$/.test(l)).join('\n').replace(/^\s*\n|\n\s*$/g,'');
    addPart(s, 'trecho', $('#mdFreeLab').value, parseInt($('#mdFreeReps').value,10)||1, t); };
  box.scrollIntoView({block:'nearest'});
}
function addPart(s, from, label, reps, text, quiet){ MD.parts.push({songId:s.id, from, label, reps:reps||1, text, semi:autoSemi(s,parseKey(MD.key)), auto:true}); renderMdParts(); if(!quiet) toast(`${label} de "${s.title}" adicionado`);
  const L=$('#mdParts'); L.scrollTop=L.scrollHeight; }
function medleyBody(){
  const mk=parseKey(MD.key), fl=mk?useFlats(mk.r,mk.minor):false; const out=[]; let last=null;
  MD.parts.forEach(p=>{ const s=SONGS.find(x=>x.id===p.songId);
    out.push(`[${p.label}]${p.reps>1?' '+p.reps+'x':''}`);
    if(p.songId!==last && s) out.push('! '+s.title+(s.artist?' — '+s.artist:''));
    last=p.songId;
    out.push(p.text.split('\n').map(l=>isChordLine(l)?trLine(l,p.semi||0,fl):l).join('\n'), ''); });
  return out.join('\n').replace(/\n+$/,'');
}
$('#mdSave').onclick=()=>{
  if(!MD.parts.length) return toast('Adicione pelo menos uma parte');
  const title=($('#mdTitle').value||'').trim()||'Medley';
  const titles=[...new Set(MD.parts.map(p=>{ const s=SONGS.find(x=>x.id===p.songId); return s?s.title:''; }).filter(Boolean))];
  const song={ id: MD.id || 'u'+Date.now().toString(36), custom:true, title, artist:'Medley · '+titles.join(' + '), key:MD.key, pad:MD.pad||'', padAlt:[], bpm:MD.bpm||null, capo:0,
    note:'', youtube:'', body:medleyBody(), medley:{key:MD.key, pad:MD.pad||'', parts:MD.parts} };
  if(MD.id) custom=custom.map(c=>c.id===song.id?song:c); else custom.push(song);
  delete overrides[song.id]; saveOverrides();
  if(!uset('custom',custom)) return toast('Sem espaço no aparelho');
  rebuild(); closePanels(); openSong(song.id, !MD.id); toast('Medley salvo ✔');
};
$('#mdPreviewBtn').onclick=()=>{ const w=$('#mdPreview'); const on=w.style.display==='none'||!w.style.display; w.style.display=on?'block':'none';
  if(on){ const mk=parseKey(MD.key); w.innerHTML='<div class="cifra">'+renderCifra(medleyBody(),0,false)+'</div>'; } };
$('#newMedleyBtn').onclick=()=>openMedley(null, null);

/* ================= diretório da comunidade ================= */
// Músicas novas criadas no app vão para um diretório compartilhado (Google Apps Script na planilha de controle).
const dirUrl = () => (store.get('dirUrl','') || (window.WC_CONFIG && window.WC_CONFIG.directoryUrl) || '').trim();
let commAt=0;
function commRefresh(force){ const u=dirUrl(); if(!u || !navigator.onLine || (!force && Date.now()-commAt<5*60000)) return; commAt=Date.now();
  fetch(u+(u.includes('?')?'&':'?')+'t='+Date.now()).then(r=>r.json()).then(d=>{ const L=(d&&d.songs)||[]; if(!Array.isArray(L)) return;
    if(JSON.stringify(L)===JSON.stringify(COMM)) return; COMM=L; store.set('comm', L); rebuild();
    if(!cur){ if(view==='songs') renderList(); else if(view==='home') renderHome(); } }).catch(e=>console.warn('diretório', e)); }
function rid(){ return Date.now().toString(36)+Math.random().toString(36).slice(2,8); }
function publishSong(song, del){ const u=dirUrl(); if(!u || !song || song.medley || song.from) return;
  if(!song.cid){ song.cid=rid(); song.ck=rid()+rid(); }
  const msg = del ? {a:'del', uid:song.cid, k:song.ck} : {a:'put', uid:song.cid, k:song.ck, by:(GS.meta&&GS.meta.name)||profile, title:song.title, artist:song.artist||'', key:song.key||'', pad:song.pad||'', bpm:song.bpm||'', capo:song.capo||0, note:song.note||'', youtube:song.youtube||'', body:song.body||''};
  fetch(u, {method:'POST', mode:'no-cors', headers:{'Content-Type':'text/plain;charset=utf-8'}, body:JSON.stringify(msg)}).then(()=>{ commAt=0; setTimeout(()=>commRefresh(true), 2500); }).catch(e=>console.warn('publicar', e)); }

/* ================= helpers ================= */
function slug(s){ return norm(s).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,''); }
function download(name, text, type){ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([text],{type})); a.download=name; document.body.appendChild(a); a.click(); setTimeout(()=>{ URL.revokeObjectURL(a.href); a.remove(); },500); }
function songToTxt(s){ return [`@title ${s.title}`,`@artist ${s.artist||''}`,`@tom ${s.key||''}`,`@pad ${s.pad||''}`,`@bpm ${s.bpm||''}`].concat(s.capo?[`@capo ${s.capo}`]:[]).concat(s.note?[`@note ${s.note}`]:[]).concat(s.youtube?[`@youtube ${s.youtube}`]:[]).join('\n')+'\n\n'+(s.body||'')+'\n'; }
let toastT=0; function toast(t){ const el=$('#toast'); el.textContent=t; el.classList.add('show'); clearTimeout(toastT); toastT=setTimeout(()=>el.classList.remove('show'),2200); }


/* ----- metronome sounds (synthesized; accent = higher & louder) ----- */
window.__metroSound=(...a)=>metroSound(...a);
function metroSound(a, out, t, lvl, kind){
  const acc=lvl>=2, mid=lvl>1&&!acc, sub=lvl<1, vol = acc?1 : mid?.8 : sub?.3 : .62;
  const gainEnv=(peak,att,dec)=>{ const g=a.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(Math.max(peak,0.0002),t+att); g.gain.exponentialRampToValueAtTime(0.0001,t+dec); g.connect(out); return g; };
  const osc=(type,f,dest,dur,f2,glide)=>{ const o=a.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t); if(f2) o.frequency.exponentialRampToValueAtTime(f2,t+(glide||0.03)); o.connect(dest); o.start(t); o.stop(t+dur); return o; };
  const noise=(dur,dest,fType,fFreq,q)=>{ const len=Math.max(1,Math.floor(a.sampleRate*dur)), buf=a.createBuffer(1,len,a.sampleRate), d=buf.getChannelData(0); for(let i=0;i<len;i++) d[i]=Math.random()*2-1;
    const n=a.createBufferSource(); n.buffer=buf; const fl=a.createBiquadFilter(); fl.type=fType; fl.frequency.value=fFreq; fl.Q.value=q||1; n.connect(fl); fl.connect(dest); n.start(t); };
  switch(kind){
    case 'beep2': { const g=gainEnv((lvl>=2?1:.85)*vol,0.002,0.06); osc('sine',lvl>=2?660:440,g,0.065); return; }
    case 'soft': { // marimba-like: warm sine with its octave, slow-ish attack, no sharp transient
      const f=acc?523:440; const g=gainEnv(0.9*vol,0.008,0.22); const lp=a.createBiquadFilter(); lp.type='lowpass'; lp.frequency.value=1500; lp.connect(g);
      osc('sine',f,lp,0.25); const g2=a.createGain(); g2.gain.value=0.18; g2.connect(lp); osc('sine',f*4,g2,0.06); return; }
    case 'low': { // deep, padded kick-drum "tum"
      const f=acc?150:110; const g=gainEnv(1.1*vol,0.003,0.2); osc('sine',f*2.2,g,0.22,f,0.045);
      const gn=gainEnv(0.25*vol,0.001,0.02); noise(0.02,gn,'lowpass',900); return; }
    case 'cowbell': { // acoustic cowbell "sharp hit": metallic inharmonic partials + stick click
      const k=acc?1.12:1; const hp=a.createBiquadFilter(); hp.type='highpass'; hp.frequency.value=380; hp.connect(out);
      const body=a.createGain(); body.gain.setValueAtTime(0.0001,t); body.gain.exponentialRampToValueAtTime(0.75*vol,t+0.0015); body.gain.exponentialRampToValueAtTime(0.22*vol,t+0.045); body.gain.exponentialRampToValueAtTime(0.0001,t+0.38); body.connect(hp);
      [[587,1],[845,.85],[1580,.35],[2390,.22],[3150,.12]].forEach(([f,amp],i)=>{ const g=a.createGain(); g.gain.value=amp*(i<2?0.5:0.35); g.connect(body); osc(i<2?'square':'sine',f*k,g,0.42); });
      const bp=a.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=2600*k; bp.Q.value=2.5; const gn=gainEnv(0.5*vol,0.0008,0.012); bp.connect(gn); noise(0.012,bp,'highpass',1500); return; }
    case 'block': { // wood block: hollow resonant knock
      const f=acc?1180:880; const g=gainEnv(0.95*vol,0.0015,0.075); const bp=a.createBiquadFilter(); bp.type='bandpass'; bp.frequency.value=f; bp.Q.value=6; bp.connect(g);
      osc('sine',f*1.18,bp,0.09,f,0.01); osc('triangle',f,bp,0.09); const gn=gainEnv(0.3*vol,0.0008,0.012); noise(0.012,gn,'bandpass',f*2.5,3); return; }
    case 'beep': { const g=gainEnv(0.7*vol,0.002,0.08); osc('sine',acc?1320:990,g,0.1); return; }
    default: { // click: very short bright tick
      const g=gainEnv(0.6*vol,0.0005,0.012); const hp=a.createBiquadFilter(); hp.type='highpass'; hp.frequency.value=acc?2500:1800; hp.connect(g); noise(0.012,hp,'bandpass',acc?5200:4000,1.2);
      const g2=gainEnv(0.25*vol,0.0005,0.02); osc('square',acc?3000:2200,g2,0.03); }
  }
}

/* ================= audio ================= */
let AC=null, master=null;
/* iPhone: sem isso o som do navegador fica mudo com o iPhone no silencioso (botão de Ação / chave lateral) */
try{ if(navigator.audioSession) navigator.audioSession.type='playback'; }catch(e){}
const IOS_AUDIO = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
let keepAlive=null; // áudio silencioso em loop: no iOS mantém a sessão como "mídia" (toca no silencioso e não corta)
function silentWavUrl(){ const sr=8000, n=sr/2, b=new ArrayBuffer(44+n*2), v=new DataView(b); const w=(o,t)=>{ for(let i=0;i<t.length;i++) v.setUint8(o+i,t.charCodeAt(i)); };
  w(0,'RIFF'); v.setUint32(4,36+n*2,true); w(8,'WAVE'); w(12,'fmt '); v.setUint32(16,16,true); v.setUint16(20,1,true); v.setUint16(22,1,true); v.setUint32(24,sr,true); v.setUint32(28,sr*2,true); v.setUint16(32,2,true); v.setUint16(34,16,true); w(36,'data'); v.setUint32(40,n*2,true);
  return URL.createObjectURL(new Blob([b],{type:'audio/wav'})); }
function audioKeepAlive(on){ if(!IOS_AUDIO) return; try{ if(on){ if(!keepAlive){ keepAlive=new Audio(silentWavUrl()); keepAlive.loop=true; keepAlive.setAttribute('playsinline',''); keepAlive.volume=0.01; } const p=keepAlive.play(); if(p&&p.catch) p.catch(()=>{}); }
  else if(keepAlive) keepAlive.pause(); }catch(e){} }
function ctx(){ if(!AC){ const C=window.AudioContext||window.webkitAudioContext; try{ AC=new C({latencyHint: (isLite() && !IOS_AUDIO) ? 'playback' : 'interactive'}); }catch(e){ AC=new C(); }
    master=AC.createGain(); master.connect(AC.destination);
    AC.onstatechange=()=>{ if(AC.state!=='running' && AC.state!=='closed' && (metro.on||pad.on) && !document.hidden) AC.resume().catch(()=>{}); }; }
  if(AC.state!=='running' && AC.state!=='closed'){ const r=AC.resume(); if(r&&r.catch) r.catch(()=>{}); }
  return AC; }
function audioCheck(){ setTimeout(()=>{ if(AC && AC.state!=='running' && (metro.on||pad.on)){ AC.resume().catch(()=>{}); toast('O aparelho bloqueou o som — toque no ▶ de novo e confira o volume'); } }, 900); }
window.__wcAudio = () => AC ? AC.state : 'sem áudio';
// destrava o áudio no primeiro toque (o iPhone só libera som dentro de um toque do usuário)
function unlockAudio(){ try{ const a=ctx(); const s=a.createBufferSource(); s.buffer=a.createBuffer(1,1,22050); s.connect(a.destination); s.start(0); }catch(e){}
  if(AC && AC.state==='running'){ ['touchend','pointerdown','keydown','click'].forEach(ev=>document.removeEventListener(ev,unlockAudio,true)); } }
['touchend','pointerdown','keydown','click'].forEach(ev=>document.addEventListener(ev,unlockAudio,true));
/* relógio do metrônomo num Worker: não trava quando a tela está ocupada nem quando a aba fica em segundo plano */
const TICKER=(()=>{ try{ return new Worker(URL.createObjectURL(new Blob(["let t=null;onmessage=e=>{clearInterval(t);t=null;if(e.data>0)t=setInterval(()=>postMessage(0),e.data)}"],{type:'text/javascript'}))); }catch(e){ return null; } })();
const LOOKAHEAD=0.3; // segundos agendados à frente (aguenta engasgos de até ~0,25 s sem falhar)
/* cada som de clique é gerado uma vez e reaproveitado (antes eram vários osciladores e ruído a cada batida) */
const CLICKS={};
/* "Beep": som gravado (bip de 440 Hz de faixa de metrônomo); o 1º tempo usa o mesmo bip mais agudo */
const BEEP_WAV={n:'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AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=', a:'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'};
function b64buf(x){ const s=atob(x), u=new Uint8Array(s.length); for(let i=0;i<s.length;i++) u[i]=s.charCodeAt(i); return u.buffer; }
function clickBuf(kind,lvl){ const k=kind+'|'+lvl; if(k in CLICKS) return CLICKS[k];
  if(kind==='beep2'){ CLICKS[k]=null; if(!AC) { delete CLICKS[k]; return null; }
    const src=(lvl>=2)?BEEP_WAV.a:BEEP_WAV.n; const p=AC.decodeAudioData(b64buf(src), d=>{ CLICKS[k]=d; }, ()=>{}); if(p&&p.then) p.then(d=>{ CLICKS[k]=d; }).catch(()=>{}); return null; }
  CLICKS[k]=null; try{ const sr=AC?AC.sampleRate:44100, OC=window.OfflineAudioContext||window.webkitOfflineAudioContext; const oc=new OC(1, Math.ceil(sr*0.7), sr);
    metroSound(oc, oc.destination, 0.004, lvl, kind); const r=oc.startRendering(); const done=b=>{ CLICKS[k]=b; };
    if(r && r.then) r.then(done).catch(()=>{}); else oc.oncomplete=e=>done(e.renderedBuffer); }catch(e){} return null; }
function warmClicks(){ if(prefs.snd==='beep2' && !AC) ctx(); [2,1.5,1,0.45].forEach(l=>clickBuf(prefs.snd,l)); }
const metro = {
  on:false, next:0, beat:0, timer:null, queue:[], gain:null, raf:0,
  start(){ const a=ctx(); audioKeepAlive(true); if(!this.gain){ this.gain=a.createGain(); this.gain.connect(master); } this.gain.gain.value=prefs.mvol;
    this.on=true; this.beat=0; this.queue=[]; clearInterval(this.timer); setPlay('#metroBtn',true);
    warmClicks();
    const go=()=>{ if(!this.on) return; this.next=a.currentTime+0.08; clearInterval(this.timer);
      if(TICKER){ TICKER.onmessage=()=>this.tick(); TICKER.postMessage(25); } else this.timer=setInterval(()=>this.tick(),25);
      this.tick(); this.draw(); };
    if(a.state==='running') go(); else a.resume().then(go).catch(go); audioCheck(); },
  stop(){ this.on=false; clearInterval(this.timer); if(TICKER) TICKER.postMessage(0); cancelAnimationFrame(this.raf); setPlay('#metroBtn',false); drawBeats(-1); if(!pad.on) audioKeepAlive(false); },
  toggle(){ this.on?this.stop():this.start(); },
  tick(){ const a=AC, spb=60/bpm/prefs.sub, per=prefs.sig*prefs.sub;
    if(a.state!=='running'){ a.resume().catch(()=>{}); return; }
    if(this.next < a.currentTime-0.2) this.next=a.currentTime+0.05; // voltou de uma pausa (ligação, tela bloqueada): não dispara cliques atrasados
    while(this.next < a.currentTime+LOOKAHEAD){ const b=this.beat%per, main=b%prefs.sub===0, bn=Math.floor(b/prefs.sub);
      const lvl = !main ? 0.45 : (!prefs.accent ? 1 : (b===0 ? 2 : (prefs.sig===6 && bn===3 ? 1.5 : 1)));
      this.click(this.next,lvl); if(main) this.queue.push({t:this.next,b:bn}); this.next+=spb; this.beat++; } },
  click(t,lvl,ctxOverride,outOverride){ const a=ctxOverride||AC, out=outOverride||this.gain;
    const b=!ctxOverride && clickBuf(prefs.snd,lvl);
    if(b && b.sampleRate===a.sampleRate){ const src=a.createBufferSource(); src.buffer=b;
      if(prefs.snd==='beep2' && lvl<1){ const g=a.createGain(); g.gain.value=0.35; src.connect(g); g.connect(out); } else src.connect(out); src.start(Math.max(a.currentTime, t-0.004)); return; }
    return metroSound(a, out, t, lvl, prefs.snd); },
  draw(){ if(!this.on) return; const lat=(AC.outputLatency||AC.baseLatency||0); let shown=null; while(this.queue.length && this.queue[0].t+lat<=AC.currentTime) shown=this.queue.shift(); if(shown) drawBeats(shown.b); this.raf=requestAnimationFrame(()=>this.draw()); }
};
let bvHitT=0;
function bigBeats(b){ const L=document.getElementById('bvLights'); if(!L) return;
  if(L.children.length!==prefs.sig){ L.innerHTML=''; for(let i=0;i<prefs.sig;i++){ const d=document.createElement('i'); d.textContent=i+1; if(!i) d.className='first'; L.appendChild(d);} }
  for(let i=0;i<L.children.length;i++) L.children[i].classList.toggle('on', i===b);
  const box=L.parentElement; if(b>=0){ box.classList.toggle('acc', b===0 && !!prefs.accent); box.classList.add('hit'); clearTimeout(bvHitT); bvHitT=setTimeout(()=>box.classList.remove('hit'), Math.min(140, 30000/bpm)); } else box.classList.remove('hit','acc'); }
function drawBeats(b){ bigBeats(b); const el=$('#beats'); if(el.children.length!==prefs.sig){ el.innerHTML=''; for(let i=0;i<prefs.sig;i++){ const d=document.createElement('i'); if(!i) d.className='first'; el.appendChild(d);} } [...el.children].forEach((d,i)=>d.classList.toggle('on',i===b)); }
function setPlay(sel,on){ const b=$(sel); setTimeout(()=>{ if(typeof syncBig==='function') syncBig(); updateNowPlaying(); }); if(sel==='#padBtn') stageBtnState('#stagePad',on,'Pad'); if(sel==='#metroBtn') stageBtnState('#stageMetro',on,'Metrônomo'); b.classList.toggle('on',on); b.innerHTML = on ? '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="5" width="4.5" height="14" rx="1"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>'; b.setAttribute('aria-label', on?'Parar':'Tocar'); }
$('#metroBtn').onclick=()=>{ metro.toggle(); if(typeof syncStageMetro==='function') syncStageMetro(); };
function updateBpm(save=true){ bpm=Math.max(30,Math.min(260,Math.round(bpm))); $('#bpmVal').textContent=bpm; const bb=document.getElementById('bvBpm'); if(bb) bb.textContent=bpm; $('#bpmInput').value=bpm;
  if(cur){ const orig=cur.bpm; $('#bpmSrc').textContent = orig ? (bpm===orig ? (cur.bpmSrc==='songbpm'?'Original (via songbpm.com — confira)':'Original da setlist') : `Original: ${orig}`) : 'Música sem BPM na setlist — ajuste aqui'; }
  if(save && cur){ setOv(cur.id,{bpm: bpm!==(cur.bpm||120) ? bpm : undefined}); const f=$$('#facts .fact'); f.forEach(x=>{ if(x.firstChild && x.firstChild.textContent==='BPM') x.querySelector('b').textContent=bpm; }); }
  drawBeats(-1); }
$('#bpmDown').onclick=()=>{ bpm--; updateBpm(); };
$('#bpmUp').onclick=()=>{ bpm++; updateBpm(); };
$$('[data-bpm]').forEach(b=> b.onclick=()=>{ bpm+=+b.dataset.bpm; updateBpm(); });
$('#bpmInput').addEventListener('change', e=>{ const v=parseInt(e.target.value,10); if(v){ bpm=v; updateBpm(); } });
let taps=[];
$('#tapBtn').onclick=()=>{ const t=performance.now(); taps=taps.filter(x=>t-x<2500); taps.push(t); if(taps.length>=3){ const d=[]; for(let i=1;i<taps.length;i++) d.push(taps[i]-taps[i-1]); bpm=60000/(d.reduce((a,b)=>a+b)/d.length); updateBpm(); } };
function seg(id,key,cb){ const el=$(id); const sync=()=>el.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed', String(b.dataset.v)===String(prefs[key])));
  el.onclick=e=>{ const b=e.target.closest('button'); if(!b) return; const v=b.dataset.v; prefs[key]=isNaN(+v)?v:+v; savePrefs(); sync(); cb&&cb(); }; sync(); }
seg('#sigSeg','sig',()=>{ drawBeats(-1); if(typeof renderBig==='function') renderBig(); }); seg('#subSeg','sub'); seg('#sndSeg','snd',()=>{ warmClicks(); if(!metro.on){ const a=ctx(); if(!metro.gain){ metro.gain=a.createGain(); metro.gain.connect(master);} metro.gain.gain.value=prefs.mvol; metro.click(a.currentTime+0.02, prefs.accent?2:1); metro.click(a.currentTime+0.02+60/bpm, 1); } }); seg('#accSeg','accent');
$('#metroVol').value=prefs.mvol; $('#metroVol').oninput=e=>{ prefs.mvol=+e.target.value; savePrefs(); if(metro.gain) metro.gain.gain.value=prefs.mvol; };

/* pad */
function padList(s){ const l=[s.pad,...(s.padAlt||[])].filter(Boolean); if(!l.length && s.key) l.push(s.key); return l; }
function padRoot(){ if(!cur) return null; const fx=padFixed(cur); if(fx) return fx; const o=ov(cur);
  if(o.pad){ const p=parseKey(o.pad); return p?{r:p.r+semi,minor:p.minor}:null; }
  const l=padList(cur), ch=uget('padchoice',{})[cur.id]||0; const b=parseKey(l[ch]||l[0]); return b?{r:b.r+semi,minor:b.minor}:null; }
function padNote(){ const p=padRoot(); return p?keyName(p.r,p.minor):''; }
function updatePadLabel(){ $('#padVal').textContent=padNote()||'—'; $('#padBtn').disabled=!padRoot(); if(typeof renderSongTimbre==='function') renderSongTimbre();
  const pc=$('#padChoice'), o=ov(cur); let l=padList(cur); if(o.pad) l=[o.pad];
  const ch=o.pad?0:(uget('padchoice',{})[cur.id]||0);
  pc.innerHTML=l.map((p,i)=>{ const k=parseKey(p); return `<button data-v="${i}" aria-pressed="${i===ch}">${k?keyName(k.r+semi,k.minor):p}</button>`; }).join('')||'<span class="src">—</span>';
  pc.onclick=e=>{ const b=e.target.closest('button'); if(!b||o.pad) return; const m=uget('padchoice',{}); m[cur.id]=+b.dataset.v; uset('padchoice',m); updatePadLabel(); renderSong(); if(pad.on) pad.retune(); };
  const fx=uget('padkey',{})[cur.id]||''; $('#padChoiceRow').style.display=fx?'none':'';
  const ks=$('#padKeySel'); if(ks){ const names=[0,1,2,3,4,5,6,7,8,9,10,11];
    ks.innerHTML='<option value="">Automático — segue o tom da música'+(padNote()&&!fx?' ('+padNote()+')':'')+'</option><optgroup label="Maiores">'+names.map(r=>`<option value="${keyName(r,false)}">Pad em ${keyName(r,false)}</option>`).join('')+'</optgroup><optgroup label="Menores">'+names.map(r=>`<option value="${keyName(r,true)}">Pad em ${keyName(r,true)}</option>`).join('')+'</optgroup>';
    ks.value=fx; } }
$('#padKeySel').onchange=e=>{ if(!cur) return; const m=uget('padkey',{}); if(e.target.value) m[cur.id]=e.target.value; else delete m[cur.id]; uset('padkey',m);
  updatePadLabel(); renderSong(); if(pad.on) pad.retune(); toast(e.target.value?`Pad desta música: ${e.target.value} (salvo para ${profile})`:'Pad volta a seguir o tom da música'); };
function makeReverb(a,secs=4.5){ const len=a.sampleRate*secs, buf=a.createBuffer(2,len,a.sampleRate); for(let c=0;c<2;c++){ const d=buf.getChannelData(c); for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,2.6); } const cv=a.createConvolver(); cv.buffer=buf; return cv; }
const synth={ on:false, voices:null, out:null,
  ensure(){ const a=ctx(); if(!this.out){ this.out=a.createGain(); this.out.gain.value=prefs.pvol; const rev=makeReverb(a), wet=a.createGain(), dry=a.createGain(); wet.gain.value=.55; dry.gain.value=.6;
    this.bus=a.createGain(); this.bus.connect(dry); this.bus.connect(rev); rev.connect(wet); dry.connect(this.out); wet.connect(this.out); this.out.connect(master); } },
  build(root){ const a=AC, t=a.currentTime, g=a.createGain(); g.gain.setValueAtTime(0.0001,t); g.gain.exponentialRampToValueAtTime(1,t+2.2);
    const lp=a.createBiquadFilter(); lp.type='lowpass'; lp.Q.value=0.6; const base=prefs.tone==='air'?2600:prefs.tone==='organ'?1800:1100; lp.frequency.value=base;
    const lfo=a.createOscillator(), lg=a.createGain(); lfo.frequency.value=0.09; lg.gain.value=base*0.35; lfo.connect(lg); lg.connect(lp.frequency); lfo.start();
    lp.connect(g); g.connect(this.bus);
    const f0=440*Math.pow(2,(mod12(root.r)-9)/12)/2, rootF=f0<120?f0*2:f0;
    const iv=[[-12,.55],[0,.75],[7,.5],[12,.42],[19,.18],[24,.12]]; if(prefs.third) iv.push([root.minor?15:16,.22]);
    const oscs=[lfo];
    for(const [st,amp] of iv){ const f=rootF*Math.pow(2,st/12); const types=prefs.tone==='organ'?['sine','triangle']:prefs.tone==='air'?['triangle','sawtooth']:['sawtooth','sawtooth'];
      [-7,7].forEach((det,ix)=>{ const o=a.createOscillator(); o.type=types[ix]; o.frequency.value=f; o.detune.value=det+(Math.random()*4-2); const vg=a.createGain(); vg.gain.value=amp*(types[ix]==='sawtooth'?0.06:0.12); o.connect(vg); vg.connect(lp); o.start(t); oscs.push(o); }); }
    return {g,oscs}; },
  start(){ const p=padRoot(); if(!p) return; this.ensure(); this.out.gain.value=prefs.pvol; this.voices=this.build(p); this.on=true; },
  fade(v,dur=2.5){ if(!v) return; const t=AC.currentTime; v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(Math.max(v.g.gain.value,0.0001),t); v.g.gain.exponentialRampToValueAtTime(0.0001,t+dur); v.oscs.forEach(o=>{ try{o.stop(t+dur+0.1);}catch(e){} }); },
  stop(){ if(!this.on) return; this.fade(this.voices,2.2); this.voices=null; this.on=false; },
  retune(fast){ if(!this.on) return; const old=this.voices, p=padRoot(); if(!p){ this.stop(); return; } this.voices=this.build(p); this.fade(old,fast?1.2:2.4); } };

/* --- pads from YouTube (1-hour worship pad videos, one per key) --- */
const YT_PADS = {
  deep:    {name:'Deep Worship Pads', ids:{1:'FBF0WKzk9Ag',2:'oOY8_eUalDA',4:'kEhHYrG4zMI',5:'qG5qM02UOhc',6:'diePwkBKCTU',7:'1hdfzFgQqjw',8:'efMdOJJoIjc',9:'gCl4MYnn6Sk',11:'83Z9g-PHaOA'}},
  shimmer: {name:'Ambient Shimmer Pads', ids:{0:'2wVGy1jcpGA',2:'--FfDXmoL1U',3:'JxhoKHDWfwU',4:'v5-JyS7Y6jg',7:'bsU7Kr4iJxI',9:'FwukygTzCoc',10:'cR-nbUpRbtA',11:'aDPTPnt_pEE'}}
};
let myYt = store.get('myYtPads', {});   // {root: videoId}
const ytIdOf = u => { const m=/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/.exec(u||''); return m?m[1]:(/^[\w-]{11}$/.test(u||'')?u:null); };
function ytPadId(r){ r=mod12(r);
  if(prefs.padSrc==='mine') return myYt[r] || null;
  const first=YT_PADS[prefs.padSrc==='shimmer'?'shimmer':'deep'], other=YT_PADS[prefs.padSrc==='shimmer'?'deep':'shimmer'];
  return first.ids[r] || other.ids[r] || null; }
/* key detection from a title or file name: "Pad C#", "Key of Bb", "Tom de Ré", "pad_em_F_sustenido" */
function keyFromText(t){
  const s=' '+(t||'').replace(/[_\-.]+/g,' ')+' ';
  const sol={'do':0,'dó':0,'re':2,'ré':2,'mi':4,'fa':5,'fá':5,'sol':7,'la':9,'lá':9,'si':11};
  let m=/\b(?:key of|tom de|tom|em|in|pad)\s+([A-G])\s*(#|b|♯|♭|sustenido|bemol)?(?!\w)/i.exec(s) || /(?:^|\s)([A-G])(#|b|♯|♭)?(?:\s*(?:\/|maior|major|m(?:enor)?\b))?(?=\s)/.exec(s);
  if(m){ let r=IDX[m[1].toUpperCase()]; const acc=(m[2]||'').toLowerCase(); if(/#|♯|sust/.test(acc)) r++; else if(/^b$|♭|bemol/.test(acc)) r--; return mod12(r); }
  m=/\b(dó|do|ré|re|mi|fá|fa|sol|lá|la|si)\s*(#|sustenido|b|bemol)?\b/i.exec(s);
  if(m){ let r=sol[m[1].toLowerCase()]; if(m[2]){ if(/#|sust/i.test(m[2])) r++; else r--; } return mod12(r); }
  return null; }
let ytApi=null;
function loadYT(){ if(ytApi) return ytApi; ytApi=new Promise((ok,err)=>{ if(window.YT && YT.Player) return ok();
  const prev=window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady=()=>{ prev&&prev(); ok(); };
  const sc=document.createElement('script'); sc.src='https://www.youtube.com/iframe_api'; sc.onerror=()=>{ ytApi=null; err(new Error('sem internet')); }; document.head.appendChild(sc);
  setTimeout(()=>{ if(!(window.YT&&YT.Player)){ ytApi=null; err(new Error('YouTube não respondeu')); } },9000); }); return ytApi; }
const ytPad={ on:false, player:null, vid:null, fadeT:0,
  async start(){ const p=padRoot(); if(!p) return; const id=ytPadId(p.r); if(!id) throw new Error('sem vídeo para o tom '+keyName(p.r,false));
    this.on=true; $('#ytBox').classList.add('show'); $('#ytKey').textContent='Pad '+keyName(p.r,p.minor);
    await loadYT(); if(!this.on) return;
    if(!this.player){ await new Promise(ok=>{ this.player=new YT.Player('ytPlayer',{ width:'160', height:'90', videoId:id,
        playerVars:{autoplay:1, controls:0, start:45, playsinline:1, modestbranding:1, rel:0, disablekb:1},
        events:{ onReady:e=>{ e.target.setVolume(0); e.target.playVideo(); this.fadeTo(prefs.pvol*100,2500); ok(); },
                 onStateChange:e=>{ if(e.data===YT.PlayerState.ENDED && ytPad.on){ e.target.seekTo(45,true); e.target.playVideo(); } } } }); }); this.vid=id; }
    else { this.player.setVolume(0); if(this.vid!==id){ this.player.loadVideoById({videoId:id,startSeconds:45}); this.vid=id; } else this.player.playVideo(); this.fadeTo(prefs.pvol*100,2500); } },
  fadeTo(target,ms,done){ clearInterval(this.fadeT); if(!this.player||!this.player.getVolume) return done&&done(); const from=this.player.getVolume(), steps=Math.max(1,Math.round(ms/80)); let i=0;
    this.fadeT=setInterval(()=>{ i++; const v=from+(target-from)*i/steps; try{ this.player.setVolume(Math.round(v)); }catch(e){} if(i>=steps){ clearInterval(this.fadeT); done&&done(); } },80); },
  stop(force){ if(!this.on && !force) return; const was=this.on; this.on=false;
    if(!was){ try{ this.player&&this.player.pauseVideo(); }catch(e){} $('#ytBox').classList.remove('show'); return; }
    this.fadeTo(0,1500,()=>{ if(this.on) return; try{ this.player.pauseVideo(); }catch(e){} $('#ytBox').classList.remove('show'); }); },
  retune(){ if(!this.on||!this.player) return; const p=padRoot(); if(!p) return this.stop(); const id=ytPadId(p.r); $('#ytKey').textContent='Pad '+keyName(p.r,p.minor); if(!id){ this.stop(); toast('Sem vídeo de pad para '+keyName(p.r,false)); return; } if(id===this.vid) return;
    this.fadeTo(0,1200,()=>{ if(!this.on) return; this.player.loadVideoById({videoId:id,startSeconds:45}); this.vid=id; this.fadeTo(prefs.pvol*100,2200); }); },
  volume(){ if(this.on&&this.player&&this.player.setVolume) this.player.setVolume(Math.round(prefs.pvol*100)); } };

/* --- pads from the user's own audio files (stored offline in IndexedDB) --- */
const padDB = { db:null,
  open(){ if(this.db) return Promise.resolve(this.db); return new Promise((ok,err)=>{ let fresh=false; const r=indexedDB.open('worship-church',1); r.onupgradeneeded=()=>{ fresh=true; r.result.createObjectStore('pads',{keyPath:'id'}); }; r.onsuccess=()=>{ this.db=r.result; if(fresh) this.migrate().finally(()=>ok(this.db)); else ok(this.db); }; r.onerror=()=>err(r.error); }); },
  // copy pads saved by older versions (legacy database name) into the new one
  migrate(){ const LEG=['louvor','b'+'dn'].join('-'); return new Promise(done=>{ try{ const r=indexedDB.open(LEG,1); let none=false;
    r.onupgradeneeded=()=>{ none=true; r.transaction.abort(); };
    r.onerror=()=>{ if(none) try{ indexedDB.deleteDatabase(LEG); }catch(e){} done(); };
    r.onsuccess=()=>{ const old=r.result; if(!old.objectStoreNames.contains('pads')){ old.close(); done(); return; }
      const q=old.transaction('pads').objectStore('pads').getAll();
      q.onsuccess=()=>{ const recs=q.result||[]; old.close(); if(!recs.length){ indexedDB.deleteDatabase(LEG); done(); return; }
        const t=this.db.transaction('pads','readwrite'); recs.forEach(x=>t.objectStore('pads').put(x)); t.oncomplete=()=>{ indexedDB.deleteDatabase(LEG); done(); }; t.onerror=()=>done(); };
      q.onerror=()=>{ old.close(); done(); }; }; }catch(e){ done(); } }); },
  async all(){ const db=await this.open(); return new Promise((ok,err)=>{ const q=db.transaction('pads').objectStore('pads').getAll(); q.onsuccess=()=>ok(q.result||[]); q.onerror=()=>err(q.error); }); },
  async put(rec){ const db=await this.open(); return new Promise((ok,err)=>{ const t=db.transaction('pads','readwrite'); t.objectStore('pads').put(rec); t.oncomplete=()=>ok(); t.onerror=()=>err(t.error); }); },
  async del(id){ const db=await this.open(); return new Promise((ok,err)=>{ const t=db.transaction('pads','readwrite'); t.objectStore('pads').delete(id); t.oncomplete=()=>ok(); t.onerror=()=>err(t.error); }); } };
/* pads que já vêm no app (pasta pads/, ficam guardados para uso offline) — tônica+5ª servem p/ maior e menor */
const PAD_FAMS={ambiente:'Ambiente', soft:'Soft Pad', classico:'Clássico', guitarra:'Guitarra', worship:'Worship (longo)', shimmer:'Shimmer', suave:'Suave', despertar:'Som do Despertar', extra:'Extra', meus:'Meus áudios'};
const KIDX={C:0,'C#':1,D:2,'D#':3,E:4,F:5,'F#':6,G:7,'G#':8,A:9,'A#':10,B:11};
const BUILTIN_PADS=[
  ...[['A','ambiente','A'],['B','ambiente','B'],['Cs','ambiente','C#'],['D','ambiente','D'],['E','ambiente','E'],['G','ambiente','G'],
      ['Cm','soft','Cm'],['Em-2','soft','Em'],['Em','soft','Em','variação'],['Bm','soft','Bm']].map(([f,fam,k,x])=>({f,fam,k,x})),
  ...['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'].map(k=>({fam:'classico',k})),
  ...['D','E','F#','G','G#','Cm','C#m','D#m','Em','Fm','F#m','Am','Bm'].map(k=>({fam:'guitarra',k})),
  ...['E','Em','G'].map(k=>({fam:'worship',k})), {fam:'shimmer',k:'C'},
  ...['A','B','Em'].map(k=>({fam:'suave',k})), {fam:'despertar',k:'Bm'}, {fam:'extra',k:'G#'} ]
  .map(({f,fam,k,x})=>{ const minor=/m$/.test(k), rk=k.replace(/m$/,''); const file=f||(fam+'-'+k.replace(/#/g,'s'));
    return {id:'app:'+file, fam, name:PAD_FAMS[fam]+' · '+k+(x?' ('+x+')':''), root:KIDX[rk], minor, builtin:true, url:'pads/'+file+'.m4a'}; });
let userPadFiles=[], padFiles=BUILTIN_PADS.slice(); const bufCache=new Map();
async function loadPadFiles(){ try{ userPadFiles=await padDB.all(); }catch(e){ userPadFiles=[]; } userPadFiles.forEach(f=>{ f.fam='meus'; }); padFiles=userPadFiles.concat(BUILTIN_PADS); renderPadFiles(); if($('#setPanel').classList.contains('open')) renderSettings(); }
async function padBytes(f){ if(f.blob) return f.blob.arrayBuffer(); const r=await fetch(f.url); if(!r.ok) throw new Error('pad não encontrado'); return r.arrayBuffer(); }
async function padBuffer(f){ let b=bufCache.get(f.id); if(!b){ b=await ctx().decodeAudioData(await padBytes(f)); bufCache.set(f.id,b); } return b; }
/* escolha do timbre: música (do usuário) → configuração do tom → timbre padrão → automático */
const padCfg = () => uget('padcfg', {fam:'', keys:{}});
const padKeyName = (r,minor) => SHARP[mod12(r)]+(minor?'m':'');
function bestIn(list, r, minor){ let best=null; list.forEach(f=>{ if(f.root==null) return; const d=normSemi(r-f.root); let sc=Math.abs(d)*10;
    if(f.minor){ sc+= minor ? -2 : 25; } else if(minor) sc+=1; if(f.fam==='meus') sc-=1;
    if(!best||sc<best.sc) best={f,shift:d,sc}; }); return best; }
function resolvePadChoice(v, r, minor){ if(!v) return null;
  if(v.startsWith('id:')){ const f=padFiles.find(x=>x.id===v.slice(3)); return f&&f.root!=null ? {f, shift:normSemi(r-f.root)} : null; }
  if(v.startsWith('fam:')){ return bestIn(padFiles.filter(x=>x.fam===v.slice(4)), r, minor); } return null; }
function pickPadFile(r, minor, songId){ r=mod12(r); const list=padFiles.filter(f=>f.root!=null); if(!list.length) return padFiles[0]?{f:padFiles[0],shift:0}:null;
  const sid = songId!==undefined ? songId : (cur&&cur.id); const cfg=padCfg();
  const pick = (sid!=null && resolvePadChoice(uget('padsong',{})[sid], r, minor)) || resolvePadChoice(cfg.keys[padKeyName(r,minor)], r, minor) || resolvePadChoice(cfg.fam, r, minor);
  if(pick) return pick;
  let best=bestIn(list, r, minor);
  return best; }
const filePad={ on:false, voice:null, gen:0, voices:new Set(),
  /* toca em loop sem fim: trechos que se sobrepõem com crossfade suave, até apertar pausa */
  async voiceFor(r, minor){ const a=ctx(); const pick=pickPadFile(r, minor); if(!pick) throw new Error('nenhum áudio de pad salvo');
    const buf=await padBuffer(pick.f); synth.ensure();
    const rate=Math.pow(2,pick.shift/12), d=buf.duration;
    const X=Math.min(6, d/4);                        // duração do crossfade
    const a0=d>20?Math.min(3,d*0.05):0, a1=d>20?d-Math.min(3,d*0.05):d; // pula entrada/saída do arquivo
    const segLen=(a1-a0)/rate;                       // tempo real de cada passada
    const g=a.createGain(); g.gain.setValueAtTime(0.0001,a.currentTime); g.gain.exponentialRampToValueAtTime(1,a.currentTime+2.5); g.connect(synth.out);
    const v={g, srcs:new Set(), timer:null, alive:true, file:pick.f}; this.voices.add(v);
    const play=(t, first)=>{ if(!v.alive) return; const src=a.createBufferSource(); src.buffer=buf; src.playbackRate.value=rate;
      const sg=a.createGain(); src.connect(sg); sg.connect(g);
      if(first) sg.gain.setValueAtTime(1,t); else { sg.gain.setValueAtTime(0,t); sg.gain.linearRampToValueAtTime(1,t+X); }
      const end=t+segLen; sg.gain.setValueAtTime(1,end-X); sg.gain.linearRampToValueAtTime(0,end);
      src.start(t, a0, a1-a0); src.stop(end+0.05); v.srcs.add(src); src.onended=()=>v.srcs.delete(src);
      const nextAt=end-X; v.timer=setTimeout(()=>play(nextAt,false), Math.max(0,(nextAt-a.currentTime-1.5)*1000)); };
    play(a.currentTime+0.02, true); return v; },
  fade(v,dur){ if(!v) return; this.voices.delete(v); v.alive=false; clearTimeout(v.timer); const t=AC.currentTime; v.g.gain.cancelScheduledValues(t); v.g.gain.setValueAtTime(Math.max(v.g.gain.value,0.0001),t); v.g.gain.exponentialRampToValueAtTime(0.0001,t+dur); v.srcs.forEach(src=>{ try{ src.stop(t+dur+0.1); }catch(e){} }); },
  /* gen: cada start/stop muda o número; um áudio que terminou de carregar depois de um "parar" é descartado na hora
     (antes ele ficava tocando sem botão que o parasse) */
  async start(){ const p=padRoot(); if(!p) return; const g=++this.gen; this.on=true; synth.ensure(); synth.out.gain.value=prefs.pvol;
    const v=await this.voiceFor(p.r, p.minor); if(g!==this.gen || !this.on){ this.fade(v,0.3); return; } this.voice=v; },
  stop(){ this.gen++; [...this.voices].forEach(v=>this.fade(v,2.2)); this.voice=null; this.on=false; },
  async retune(){ if(!this.on) return; const p=padRoot(); if(!p) return this.stop(); const g=this.gen, old=this.voice; let v=null;
    try{ v=await this.voiceFor(p.r, p.minor); }catch(e){}
    if(g!==this.gen || !this.on){ if(v) this.fade(v,0.3); return; } if(v){ this.voice=v; this.fade(old,2.4); } } };

const pad={ get on(){ return synth.on||ytPad.on||filePad.on; },
  gen:0,
  async start(){ if(!padRoot()) return; const g=++this.gen; ctx(); audioKeepAlive(true); audioCheck(); setPlay('#padBtn',true); $('#padUnit').classList.add('pad-on');
    if(prefs.padSrc==='files'){ try{ await filePad.start(); return; }catch(e){ filePad.on=false; if(g!==this.gen) return; toast('Pad: '+e.message+' — usando pad sintetizado'); } }
    else if(prefs.padSrc!=='synth'){ try{ await ytPad.start(); if(g!==this.gen) ytPad.stop(true); return; }catch(e){ ytPad.on=false; $('#ytBox').classList.remove('show'); if(g!==this.gen) return; toast('Pad do YouTube indisponível ('+e.message+') — usando pad sintetizado'); } }
    if(g!==this.gen) return; synth.start(); },
  stop(){ this.gen++; synth.stop(); ytPad.stop(true); filePad.stop(); setPlay('#padBtn',false); $('#padUnit').classList.remove('pad-on'); if(!metro.on) audioKeepAlive(false); },
  retune(fast){ if(ytPad.on) ytPad.retune(); if(synth.on) synth.retune(fast); if(filePad.on) filePad.retune(); },
  restart(){ if(this.on){ synth.stop(); filePad.stop(); ytPad.on=false; try{ ytPad.player&&ytPad.player.pauseVideo(); }catch(e){} $('#ytBox').classList.remove('show'); this.start(); } },
  toggle(){ this.on?this.stop():this.start(); } };
$('#padBtn').onclick=()=>pad.toggle();
seg('#toneSeg','tone',()=>synth.retune()); seg('#thirdSeg','third',()=>synth.retune());
if(!prefs.padSrc || !prefs.padMig2){ prefs.padSrc='files'; prefs.padMig2=1; savePrefs(); }
seg('#padSrcSeg','padSrc',()=>{ syncPadRows(); pad.restart(); });
function syncPadRows(){ const v=prefs.padSrc;
  $$('.synth-only').forEach(r=>r.style.display=v==='synth'?'':'none');
  $$('.yt-only').forEach(r=>r.style.display=(v==='deep'||v==='shimmer'||v==='mine')?'':'none');
  $$('.mine-only').forEach(r=>r.style.display=v==='mine'?'':'none');
  $$('.files-only').forEach(r=>r.style.display=v==='files'?'':'none'); }
syncPadRows();
$('#ytStop').onclick=()=>pad.stop();
$('#padVol').value=prefs.pvol; $('#padVol').oninput=e=>{ prefs.pvol=+e.target.value; savePrefs(); if(synth.out) synth.out.gain.setTargetAtTime(prefs.pvol,AC.currentTime,.05); ytPad.volume(); };

/* pad files UI */
function keySelectHTML(v){ return '<option value="">Tom?</option>'+SHARP.map((n,i)=>`<option value="${i}" ${v===i?'selected':''}>${keyName(i,false)}</option>`).join(''); }
function renderPadFiles(){ const L=$('#padFileList'); if(!L) return; L.innerHTML='';
  const covered=new Set(padFiles.map(f=>f.root));
  const head=t=>{ const h=document.createElement('div'); h.className='src pfhead'; h.textContent=t; L.appendChild(h); };
  const rowFor=f=>{ const row=document.createElement('div'); row.className='pfrow'+(f.builtin?' builtin':'');
    row.innerHTML=(f.builtin?`<b class="kk">${keyName(f.root,!!f.minor)}</b>`:`<select>${keySelectHTML(f.root)}</select>`)+`<span class="nm"></span><span class="src">${f.builtin?'no app':(f.size/1048576).toFixed(1)+' MB'}</span><button class="mini" aria-label="Ouvir">▶</button>`+(f.builtin?'':`<button class="mini" aria-label="Excluir">✕</button>`);
    row.querySelector('.nm').textContent=f.name;
    const sel=row.querySelector('select'); if(sel) sel.onchange=async e=>{ f.root=e.target.value===''?null:+e.target.value; await padDB.put(f); renderPadFiles(); if(filePad.on) filePad.retune(); };
    const [play,del]=row.querySelectorAll('button');
    play.onclick=()=>previewPad(f,0);
    if(del) del.onclick=async()=>{ if(!confirm('Excluir o áudio "'+f.name+'"?')) return; await padDB.del(f.id); bufCache.delete(f.id); loadPadFiles(); };
    L.appendChild(row); };
  { const c=document.createElement('div'); c.className='src pfhead'; c.innerHTML='O app tem '+BUILTIN_PADS.length+' pads em '+(Object.keys(PAD_FAMS).length-1)+' timbres. Escolha o timbre de cada tom em <button class="linkbtn" id="padGoSet">⚙ Configurações</button>.'; L.appendChild(c); c.querySelector('button').onclick=()=>{ closePanels(); openSettings(); }; }
  head('Meus áudios'); if(!userPadFiles.length){ const e=document.createElement('div'); e.className='src'; e.textContent='Nenhum ainda. Adicione MP3/M4A/WAV — ficam guardados neste aparelho e têm preferência sobre os do app.'; L.appendChild(e); }
  userPadFiles.slice().sort((a,b)=>(a.root??99)-(b.root??99)).forEach(rowFor);
  $('#padFileInfo').textContent='O pad toca em loop até você pausar. Tons sem arquivo no timbre escolhido usam o mais próximo com a afinação ajustada.';
}
let pvNode=null;
async function previewPad(f, shift){ const a=ctx(); try{ if(pvNode){ try{ pvNode.stop(); }catch(e){} } const buf=await padBuffer(f); const s=a.createBufferSource(); s.buffer=buf; s.playbackRate.value=Math.pow(2,(shift||0)/12);
    const g=a.createGain(); g.gain.setValueAtTime(0.0001,a.currentTime); g.gain.exponentialRampToValueAtTime(Math.max(0.05,prefs.pvol),a.currentTime+0.5); g.gain.exponentialRampToValueAtTime(0.0001,a.currentTime+5); s.connect(g); g.connect(master);
    s.start(a.currentTime, Math.min(5,buf.duration/3)); s.stop(a.currentTime+5.1); pvNode=s; }catch(e){ toast('Não consegui tocar este pad'+(navigator.onLine?'':' (sem internet e ainda não baixado)')); } }
/* opções de timbre para um tom: arquivos do mesmo tom primeiro, depois timbres (ajustados) */
function padOptionsHTML(r, minor, val, first){ const fams=Object.keys(PAD_FAMS).filter(fm=>padFiles.some(f=>f.fam===fm));
  let h=`<option value="">${first}</option><optgroup label="Timbre (o app escolhe o arquivo mais próximo)">`;
  fams.forEach(fm=>{ const b=bestIn(padFiles.filter(f=>f.fam===fm), r, minor); if(!b) return; const adj=(b.shift?` (ajustado ${b.shift>0?'+':''}${b.shift})`:'')+(b.f.minor&&!minor?' (pad menor)':'');
    h+=`<option value="fam:${fm}" ${val==='fam:'+fm?'selected':''}>${PAD_FAMS[fm]}${adj}</option>`; });
  h+='</optgroup><optgroup label="Arquivo específico">';
  padFiles.filter(f=>f.root!=null).map(f=>({f,d:normSemi(r-f.root)})).sort((a,b)=>Math.abs(a.d)-Math.abs(b.d)||(a.f.minor!==minor)-(b.f.minor!==minor)).forEach(({f,d})=>{
    h+=`<option value="id:${esc(f.id)}" ${val==='id:'+f.id?'selected':''}>${esc(f.name)}${d?` (ajustado ${d>0?'+':''}${d})`:''}</option>`; });
  return h+'</optgroup>'; }
function openSettings(){ renderSettings(); $('#setMetroSlot').appendChild($('#metroPrefs')); openPanel('#setPanel'); }
function renderSettings(){ const cfg=padCfg();
  $('#setFam').innerHTML='<option value="">Automático (o mais parecido com o tom)</option>'+Object.keys(PAD_FAMS).filter(fm=>padFiles.some(f=>f.fam===fm)).map(fm=>`<option value="fam:${fm}" ${cfg.fam==='fam:'+fm?'selected':''}>${PAD_FAMS[fm]} (${padFiles.filter(f=>f.fam===fm).length} tons)</option>`).join('');
  const L=$('#setKeys'); L.innerHTML='';
  [false,true].forEach(minor=>{ const h=document.createElement('div'); h.className='src pfhead'; h.textContent=minor?'Tons menores':'Tons maiores'; L.appendChild(h);
    for(let r=0;r<12;r++){ const k=padKeyName(r,minor); const row=document.createElement('div'); row.className='pfrow setrow';
      row.innerHTML=`<b class="kk">${keyName(r,minor)}</b><select aria-label="Pad para ${keyName(r,minor)}">${padOptionsHTML(r,minor,cfg.keys[k]||'','Padrão')}</select><button class="mini" aria-label="Ouvir">▶</button>`;
      row.querySelector('select').onchange=e=>{ const c=padCfg(); if(e.target.value) c.keys[k]=e.target.value; else delete c.keys[k]; uset('padcfg',c); toast('Pad de '+keyName(r,minor)+' salvo para '+profile); if(filePad.on) filePad.retune(); };
      row.querySelector('button').onclick=()=>{ const p=pickPadFile(r,minor,null); if(p) previewPad(p.f,p.shift); };
      L.appendChild(row); } });
  updateSetDl(); }
$('#setFam').onchange=e=>{ const c=padCfg(); c.fam=e.target.value; uset('padcfg',c); renderSettings(); if(filePad.on) filePad.retune(); toast('Timbre padrão salvo para '+profile); };
$('#setReset').onclick=()=>{ if(!confirm('Voltar todos os tons para o padrão?')) return; uset('padcfg',{fam:'',keys:{}}); renderSettings(); if(filePad.on) filePad.retune(); };
$('#setBtn').onclick=openSettings;
async function updateSetDl(){ const box=$('#setDlInfo'); if(!window.caches){ box.textContent=''; return; }
  try{ const c=await caches.open('worship-church-pads'); let n=0; for(const f of BUILTIN_PADS){ if(await c.match(f.url)) n++; } box.textContent=`${n} de ${BUILTIN_PADS.length} pads já guardados neste aparelho.`; }catch(e){ box.textContent=''; } }
$('#setDl').onclick=async()=>{ if(!window.caches) return toast('Este navegador não permite guardar os pads');
  const b=$('#setDl'); b.disabled=true; let n=0, err=0; const c=await caches.open('worship-church-pads');
  if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
  for(const f of BUILTIN_PADS){ try{ if(!(await c.match(f.url))){ const r=await fetch(f.url,{cache:'no-cache'}); if(!r.ok) throw 0; await c.put(f.url, r); } }catch(e){ err++; } n++; b.textContent=`Baixando… ${n}/${BUILTIN_PADS.length}`; }
  b.disabled=false; b.textContent='⬇ Baixar todos os pads para usar sem internet'; updateSetDl(); toast(err?`${err} pad(s) não baixaram — tente de novo com internet`:'Todos os pads guardados para usar sem internet ✔'); };
/* timbre do pad desta música (fica salvo no usuário e na música) */
function renderSongTimbre(){ const sel=$('#padTimbre'); if(!sel||!cur) return; const p=padRoot(); if(!p){ sel.innerHTML='<option>—</option>'; sel.disabled=true; return; } sel.disabled=false;
  sel.innerHTML=padOptionsHTML(p.r,p.minor,uget('padsong',{})[cur.id]||'','Igual às Configurações do tom ('+keyName(p.r,p.minor)+')'); }
$('#padTimbre').onchange=e=>{ const m=uget('padsong',{}); if(e.target.value) m[cur.id]=e.target.value; else delete m[cur.id]; uset('padsong',m);
  if(e.target.value && prefs.padSrc!=='files'){ prefs.padSrc='files'; savePrefs(); $$('#padSrcSeg button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==='files')); syncPadRows(); }
  toast('Timbre salvo nesta música para '+profile); if(pad.on) pad.restart(); };
$('#padFileAdd').onclick=()=>$('#padFileInput').click();
$('#padFileInput').onchange=async e=>{ const files=[...e.target.files]; e.target.value=''; let n=0;
  for(const f of files){ if(f.size>80*1048576){ toast(f.name+' é grande demais (máx. 80 MB)'); continue; }
    try{ await padDB.put({id:'f'+Date.now().toString(36)+Math.random().toString(36).slice(2,6), name:f.name, root:keyFromText(f.name), size:f.size, type:f.type, blob:f}); n++; }catch(err){ toast('Sem espaço para salvar '+f.name); } }
  if(navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(()=>{});
  await loadPadFiles(); if(n) toast(n+' áudio(s) salvo(s) para uso offline ✔'); };
loadPadFiles();
if(prefs.padPick && Object.keys(prefs.padPick).length){ const c=padCfg(); Object.entries(prefs.padPick).forEach(([k,id])=>{ const m=/^(\d+)(m?)$/.exec(k); if(m){ const nk=padKeyName(+m[1],!!m[2]); if(!c.keys[nk]) c.keys[nk]='id:'+id; } }); uset('padcfg',c); delete prefs.padPick; savePrefs(); }

/* my YouTube pads (user's own playlist / links per key) */
function renderMyYt(){ const L=$('#myYtList'); if(!L) return; L.innerHTML='';
  for(let i=0;i<12;i++){ const row=document.createElement('div'); row.className='pfrow';
    row.innerHTML=`<b class="kk">${keyName(i,false)}</b><input type="url" placeholder="link do vídeo do pad em ${keyName(i,false)}" value="${myYt[i]?'https://youtu.be/'+myYt[i]:''}">`;
    row.querySelector('input').onchange=e=>{ const id=ytIdOf(e.target.value.trim()); if(id) myYt[i]=id; else delete myYt[i]; store.set('myYtPads',myYt); if(ytPad.on) ytPad.retune(); };
    L.appendChild(row); } }
renderMyYt();
$('#myYtImport').onclick=async()=>{ const u=$('#myYtPl').value.trim(); const m=/list=([\w-]+)/.exec(u); if(!m) return toast('Cole o link da playlist (com list=…)');
  $('#myYtStatus').textContent='Lendo playlist…';
  try{ await loadYT();
    const host=document.createElement('div'); host.id='ytScan'; host.style.cssText='position:fixed;left:-9999px;top:0;width:200px;height:120px'; document.body.appendChild(host);
    const found={}; let n=0;
    await new Promise((ok,err)=>{ let p; const to=setTimeout(()=>err(new Error('YouTube não respondeu')),20000);
      p=new YT.Player('ytScan',{width:'200',height:'120',playerVars:{listType:'playlist',list:m[1],autoplay:0,mute:1},events:{onReady:async e=>{
        let ids=e.target.getPlaylist()||[]; for(let k=0;!ids.length&&k<20;k++){ await new Promise(r=>setTimeout(r,300)); ids=e.target.getPlaylist()||[]; }
        for(let i=0;i<ids.length;i++){ e.target.cueVideoById(ids[i]); await new Promise(r=>setTimeout(r,700)); const t=(e.target.getVideoData()||{}).title||''; const r=keyFromText(t); n++;
          $('#myYtStatus').textContent=`Lendo ${i+1}/${ids.length}: ${t}`; if(r!=null && found[r]==null) found[r]=ids[i]; }
        clearTimeout(to); try{ e.target.destroy(); }catch(x){} host.remove(); ok(); }}}); });
    Object.assign(myYt,found); store.set('myYtPads',myYt); renderMyYt();
    $('#myYtStatus').textContent=`${n} vídeos lidos · ${Object.keys(found).length} tons reconhecidos pelo título. Confira e complete abaixo.`;
    prefs.padSrc='mine'; savePrefs(); $$('#padSrcSeg button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.v==='mine')); syncPadRows();
  }catch(e){ $('#myYtStatus').textContent='Não consegui ler a playlist ('+e.message+'). Cole os links de cada tom abaixo.'; } };

/* ================= panels / keys ================= */
function openPanel(id){ $(id).classList.add('open'); document.body.classList.add('modal'); }
function closePanels(){ $$('.panel.open').forEach(p=>p.classList.remove('open')); document.body.classList.remove('modal'); if(typeof placeMetroPrefs==='function') placeMetroPrefs(); }
$$('.panel').forEach(p=>p.addEventListener('click',e=>{ if(e.target===p || e.target.closest('[data-close]')) closePanels(); }));
$('#metroMore').onclick=()=>{ updateBpm(false); $('#metroPrefsHome').appendChild($('#metroPrefs')); openPanel('#metroPanel'); };
$('#padMore').onclick=()=>openPanel('#padPanel');
$('#facts').addEventListener('click',e=>{ const f=e.target.closest('.fact'); if(f && f.classList.contains('fpad')){ updatePadLabel(); openPanel('#padPanel'); } });
/* barra de espaço = liga/desliga o metrônomo (computador), em qualquer tela — menos quando está digitando */
const typing = el => !!el && (el.isContentEditable || /^(textarea)$/i.test(el.tagName) || (/^input$/i.test(el.tagName) && !/^(checkbox|radio|button|range|submit)$/i.test(el.type)));
function spaceKey(e){ return (e.code==='Space' || e.key===' ') && !e.ctrlKey && !e.metaKey && !e.altKey; }
document.addEventListener('keydown',e=>{
  if(!spaceKey(e) || typing(e.target) || $$('.panel.open').some(p=>p.id!=='metroPanel')) return;
  e.preventDefault(); e.stopPropagation(); if(e.repeat) return;
  if(document.activeElement && document.activeElement!==document.body && !typing(document.activeElement)) document.activeElement.blur(); // evita "clicar" o botão focado
  metro.toggle(); if(typeof syncStageMetro==='function') syncStageMetro();
  toast(metro.on ? `Metrônomo ligado · ${bpm} bpm (espaço para parar)` : 'Metrônomo parado');
}, true);
document.addEventListener('keyup',e=>{ if(spaceKey(e) && !typing(e.target)) e.preventDefault(); }, true);
document.addEventListener('keydown',e=>{
  if((e.ctrlKey||e.metaKey) && (e.key==='k'||e.key==='K')){ e.preventDefault(); closePanels(); if(cur) closeSong(); setView('songs'); $('#q').focus(); return; }
  if(e.key==='Escape'){ if($('#stage').classList.contains('open')) closeStage(); closePanels(); return; }
  const pageKeys={PageDown:1,ArrowDown:1,ArrowRight:1,Enter:1,PageUp:-1,ArrowUp:-1,ArrowLeft:-1};
  if(($('#stage').classList.contains('open') || prefs.layout==='fit') && pageKeys[e.key] && !document.body.classList.contains('modal') || ($('#stage').classList.contains('open') && pageKeys[e.key])){ e.preventDefault(); turnPage(pageKeys[e.key]); return; }
  if($('#stage').classList.contains('open')){ if(e.key==='r'||e.key==='R'){ e.preventDefault(); scrollOn?stopScroll():startScroll(); } else if(e.key==='+'||e.key==='=') stageFont(prefs.stageFont+2); else if(e.key==='-') stageFont(prefs.stageFont-2); return; }
  if(!cur || document.body.classList.contains('modal') || /input|select|textarea/i.test(e.target.tagName)) return;
  if(e.key==='p') pad.toggle(); else if(e.key==='f'||e.key==='F'){ e.preventDefault(); $('#stageBtn').click(); }
  else if(e.key==='ArrowUp'){ bpm++; updateBpm(); } else if(e.key==='ArrowDown'){ bpm--; updateBpm(); } });
document.addEventListener('visibilitychange',()=>{ if(!document.hidden && AC && AC.state!=='running' && (metro.on||pad.on)){ AC.resume().catch(()=>{}); audioKeepAlive(true); } });

/* ================= init ================= */
renderProfileBtn(); drawBeats(-1); applyShell(); setView('home'); commRefresh(); setTimeout(syncLibBodies, 1500);

/* ================= conta Google: sincroniza ajustes, medleys, playlists e favoritas ================= */
// Os dados ficam num arquivo privado do app no Google Drive do usuário (pasta oculta "appDataFolder").
const GSYNC_FILE='worship-church-sync.json';
const GDRIVE_SCOPE='https://www.googleapis.com/auth/drive.appdata';
const GS_NOSCOPE='Falta a permissão do Google Drive. Toque em "Sincronizar agora" e, na tela do Google, MARQUE a caixa do Google Drive ("ver, criar e excluir os próprios dados de configuração").';
const gcfg = () => (store.get('gClientId','') || (window.WC_CONFIG && window.WC_CONFIG.googleClientId) || '').trim();
const isSyncKey = k => k==='profiles' || k==='myYtPads' || /^u:.+:(overrides|custom|playlists|favs|padchoice|padcfg|padsong|lib|recent|padkey)$/.test(k);
const GS = { token:null, exp:0, busy:false, timer:0, applying:false, client:null, fileId:null,
  meta: store.get('gsync', {}) };            // {email, name, ts:{key:ms}, last:ms, merged:bool}
GS.meta.ts = GS.meta.ts || {};
function gsSaveMeta(){ try{ localStorage.setItem('wc:gsync', JSON.stringify(GS.meta)); }catch(e){} }
syncHook = k => { if(GS.applying || !isSyncKey(k)) return; GS.meta.ts[k]=Date.now(); gsSaveMeta(); gsSchedule(); };
function gsSchedule(){ if(!GS.meta.email) return; clearTimeout(GS.timer); GS.timer=setTimeout(()=>gsSync(false), 2500); }
function gsLocalKeys(){ const out=[]; for(let i=0;i<localStorage.length;i++){ const k=localStorage.key(i); if(k&&k.startsWith('wc:')&&isSyncKey(k.slice(3))) out.push(k.slice(3)); } return out; }
async function gsLoadLib(){ if(window.google && google.accounts && google.accounts.oauth2) return; await loadScript('https://accounts.google.com/gsi/client'); }
function gsToken(interactive){ return new Promise(async (ok,err)=>{
  if(GS.token && Date.now()<GS.exp-60000) return ok(GS.token);
  const cid=gcfg(); if(!cid) return err(new Error('noclient'));
  try{ await gsLoadLib(); }catch(e){ return err(new Error('Sem conexão com o Google')); }
  GS.client = google.accounts.oauth2.initTokenClient({ client_id:cid,
    scope:GDRIVE_SCOPE+' openid email profile', include_granted_scopes:true,
    callback:r=>{ if(r.error) return err(new Error(r.error));
      // no login o Google deixa desmarcar a permissão do Drive; sem ela o token só serve para o e-mail (Drive dá erro 403)
      if(google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, GDRIVE_SCOPE)){
        GS.token=null; GS.meta.needConsent=true; return err(new Error('noscope')); }
      GS.meta.needConsent=false; GS.token=r.access_token; GS.exp=Date.now()+(r.expires_in||3600)*1000; ok(GS.token); },
    error_callback:e=>err(new Error(e && e.type || 'cancelado')) });
  GS.client.requestAccessToken({ prompt: interactive ? ((GS.meta.email && !GS.meta.needConsent)?'':'consent') : '', hint: GS.meta.email||undefined });
}); }
async function gapi(path, opt={}){ const t=await gsToken(false);
  const r=await fetch(path.startsWith('http')?path:'https://www.googleapis.com'+path, {...opt, headers:{Authorization:'Bearer '+t, ...(opt.headers||{})}});
  if(r.status===401){ GS.token=null; throw new Error('Sessão do Google expirou — toque em Sincronizar'); }
  if(r.status===403){ let why=''; try{ why=JSON.stringify(await r.clone().json()); }catch(e){}
    if(/insufficient|SCOPE|PERMISSION_DENIED|Insufficient Permission/i.test(why) || !why){ GS.token=null; GS.meta.needConsent=true; throw new Error('noscope'); }
    if(/accessNotConfigured|SERVICE_DISABLED/i.test(why)) throw new Error('A Google Drive API não está ativada no projeto do Google Cloud');
    if(/rateLimit|userRateLimit/i.test(why)) throw new Error('Google ocupado — tente de novo em 1 minuto');
    GS.token=null; GS.meta.needConsent=true; throw new Error('noscope'); }
  if(!r.ok) throw new Error('Google Drive: erro '+r.status); return r; }
async function gsPull(){ const q=encodeURIComponent(`name='${GSYNC_FILE}'`);
  const r=await (await gapi(`/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,modifiedTime)`)).json();
  const f=(r.files||[])[0]; if(!f){ GS.fileId=null; return null; } GS.fileId=f.id;
  return await (await gapi(`/drive/v3/files/${f.id}?alt=media`)).json(); }
async function gsPush(doc){ const body=JSON.stringify(doc);
  if(GS.fileId){ await gapi(`/upload/drive/v3/files/${GS.fileId}?uploadType=media`, {method:'PATCH', headers:{'Content-Type':'application/json'}, body}); return; }
  const fd=new FormData(); fd.append('metadata', new Blob([JSON.stringify({name:GSYNC_FILE, parents:['appDataFolder']})],{type:'application/json'})); fd.append('file', new Blob([body],{type:'application/json'}));
  const r=await (await gapi('/upload/drive/v3/files?uploadType=multipart&fields=id', {method:'POST', body:fd})).json(); GS.fileId=r.id; }
// junta listas pelo id (usado só na primeira vez que um aparelho entra na conta, para não perder nada de nenhum lado)
function gsUnion(a,b){ if(Array.isArray(a)&&Array.isArray(b)){ if(a.every(x=>x&&typeof x==='object'&&'id' in x)&&b.every(x=>x&&typeof x==='object'&&'id' in x)){ const m=new Map(); b.forEach(x=>m.set(String(x.id),x)); a.forEach(x=>m.set(String(x.id),x)); return [...m.values()]; } return [...new Set(b.concat(a))]; }
  if(a&&b&&typeof a==='object'&&typeof b==='object') return {...b, ...a}; return a!==undefined?a:b; }
function gsMerge(remote){ // devolve {doc, changedLocal}
  const rd=(remote&&remote.data)||{}, rt=(remote&&remote.ts)||{}; const lt=GS.meta.ts; const first=!GS.meta.merged;
  const keys=new Set([...Object.keys(rd), ...gsLocalKeys(), ...Object.keys(lt)]); const data={}, ts={}; const apply={};
  keys.forEach(k=>{ const lv=store.get(k, undefined), rv=rd[k]; const tl=lt[k]||0, tr=rt[k]||0;
    let v, t;
    if(first && lv!==undefined && rv!==undefined){ v=gsUnion(lv,rv); t=Date.now(); }
    else if(tr>tl){ v=rv; t=tr; } else { v=lv; t=tl; }
    if(k==='profiles' && Array.isArray(v) && Array.isArray(lv)) v=[...new Set(v.concat(first?lv:[]))];
    if(v!==undefined){ data[k]=v; ts[k]=t; }
    if(JSON.stringify(v)!==JSON.stringify(lv)) apply[k]=v; });
  return {doc:{v:1, app:'worship-church', saved:Date.now(), data, ts}, apply};
}
async function gsSync(interactive){
  if(GS.busy) return; GS.busy=true; gsUI('Sincronizando…');
  try{
    await gsToken(interactive);
    if(!GS.meta.email){ try{ const u=await (await gapi('https://www.googleapis.com/oauth2/v3/userinfo')).json(); GS.meta.email=u.email; GS.meta.name=u.name||''; gsSaveMeta(); }catch(e){} }
    const remote=await gsPull(); const {doc, apply}=gsMerge(remote);
    const ks=Object.keys(apply);
    if(ks.length){ GS.applying=true; ks.forEach(k=>{ if(apply[k]===undefined) store.del(k); else store.set(k, apply[k]); }); GS.applying=false;
      Object.assign(GS.meta.ts, doc.ts); gsReloadState(); }
    else Object.assign(GS.meta.ts, doc.ts);
    if(!remote || JSON.stringify(remote.data)!==JSON.stringify(doc.data)) await gsPush(doc);
    GS.meta.merged=true; GS.meta.last=Date.now(); gsSaveMeta(); gsUI();
    if(interactive) toast(ks.length?'Sincronizado com a conta Google ✔ (dados de outro aparelho carregados)':'Sincronizado com a conta Google ✔');
  }catch(e){ GS.applying=false; const m=e.message==='noclient'?'Falta configurar o login do Google (veja abaixo)':e.message==='noscope'?GS_NOSCOPE:(/popup_closed|cancel|access_denied/.test(e.message)?'Login cancelado':e.message);
    gsUI(m); if(interactive) toast(m); }
  finally{ GS.busy=false; } }
function gsReloadState(){ profiles=store.get('profiles',profiles)||profiles; if(!profiles.includes(profile)) profile=profiles[0];
  myYt=store.get('myYtPads',{}); switchProfile(profile, true); }
function gsUI(msg){ const box=$('#gBox'); if(!box) return; const on=!!GS.meta.email;
  $('#gState').textContent = on ? `Conectado: ${GS.meta.email}` : 'Não conectado';
  $('#gInfo').textContent = msg || (on ? (GS.meta.last?'Última sincronização: '+new Date(GS.meta.last).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}):'') : 'Entre com sua conta Google para levar ajustes, letras editadas, anotações, medleys, playlists e favoritas para outros aparelhos.');
  $('#gLogin').style.display = on?'none':''; $('#gSyncNow').style.display = on?'':'none'; $('#gLogout').style.display = on?'':'none';
  $('#gCfg').style.display = gcfg() ? 'none' : ''; $('#profBtn').classList.toggle('synced', on); }
$('#gLogin').onclick=()=>gsSync(true);
$('#gSyncNow').onclick=()=>gsSync(true);
$('#gLogout').onclick=()=>{ if(!confirm('Sair da conta Google neste aparelho? Seus dados continuam aqui e na conta.')) return;
  try{ if(GS.token && window.google) google.accounts.oauth2.revoke(GS.token,()=>{}); }catch(e){}
  GS.token=null; GS.fileId=null; GS.meta={ts:GS.meta.ts}; gsSaveMeta(); gsUI(); toast('Saiu da conta Google'); };
$('#gCidSave').onclick=()=>{ const v=$('#gCid').value.trim(); if(!/\.apps\.googleusercontent\.com$/.test(v)) return toast('Cole o "ID do cliente" que termina em .apps.googleusercontent.com');
  store.set('gClientId', v); gsUI(); toast('ID salvo — agora toque em Entrar com Google'); };
gsUI();
// ao abrir o app (e ao voltar para ele), puxa o que mudou em outros aparelhos
if(GS.meta.email && gcfg()){
  gsLoadLib().catch(()=>{});
  const kick=()=>{ document.removeEventListener('pointerdown',kick,true); gsSync(false); };
  document.addEventListener('pointerdown', kick, true);   // o Google pede um toque na tela para renovar o acesso
  document.addEventListener('visibilitychange',()=>{ if(document.visibilityState==='visible' && GS.token) gsSync(false); });
}

if(!checkSharedPlaylist()){ const m=/^#m([\w]+)/.exec(location.hash); if(m){ history.replaceState({id:m[1]},'',location.hash); openSong(m[1],false); } }
{ const sp=document.getElementById('splash'), t0=performance.timing?performance.timing.navigationStart:Date.now(); if(sp) setTimeout(()=>{ sp.classList.add('hide'); setTimeout(()=>sp.remove(),600); }, Math.max(0, 900-(Date.now()-t0))); }
if('serviceWorker' in navigator && location.protocol==='https:') navigator.serviceWorker.register('sw.js').catch(()=>{});
/* ---- instalar como app ---- */
let installEvt=null;
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone===true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform==='MacIntel' && navigator.maxTouchPoints>1);
function syncInstall(){ const show=!isStandalone(); $$('.install-btn').forEach(b=>b.style.display=show?'':'none'); }
window.addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); installEvt=e; syncInstall(); maybeInstallBanner(); });
window.addEventListener('appinstalled', ()=>{ installEvt=null; $('#installBar').classList.remove('show'); syncInstall(); toast('App instalado ✔'); });
async function doInstall(){
  if(installEvt){ installEvt.prompt(); const r=await installEvt.userChoice.catch(()=>null); installEvt=null; $('#installBar').classList.remove('show'); if(r&&r.outcome==='accepted') toast('Instalando…'); return; }
  $('#installBar').classList.remove('show'); openPanel('#installPanel'); }
$$('.install-btn').forEach(b=>b.onclick=doInstall);
$('#installYes').onclick=doInstall;
$('#installNo').onclick=()=>{ store.set('installDismissed', Date.now()); $('#installBar').classList.remove('show'); };
$('#installIos').style.display = isIOS ? '' : 'none'; $('#installOther').style.display = isIOS ? 'none' : '';
/* iPhone: o Safari não deixa esconder a barra de endereço num site; só instalando (Tela de Início) o app abre em tela cheia */
if(isIOS){ const ua=navigator.userAgent, v=+((/OS (\d+)_/.exec(ua)||[])[1]||0);
  const inApp=/FBAN|FBAV|Instagram|WhatsApp|Line\/|GSA\/|LinkedInApp|Snapchat|TikTok/i.test(ua), chrome=/CriOS/.test(ua), ff=/FxiOS/.test(ua), edge=/EdgiOS/.test(ua);
  const SH='<span class="ios-ic" aria-hidden="true">⎙</span>';
  let h='';
  if(inApp) h=`<p><b>Você abriu o link dentro de outro app</b> (WhatsApp, Instagram…). Daqui não dá para instalar.</p><ol><li>Toque em <b>⋯</b> ou no ícone de navegador e escolha <b>Abrir no Safari</b> — ou copie o link abaixo e cole no Safari.</li><li>No Safari, siga os passos de instalação que vão aparecer.</li></ol><button class="btn" id="iosCopy">Copiar link do app</button>`;
  else if(chrome||edge||ff) h=`<p>No ${chrome?'Chrome':edge?'Edge':'Firefox'} do iPhone:</p><ol><li>Toque no botão <b>Compartilhar</b> ${SH} ${chrome?'na barra de endereço, lá em cima à direita':'no menu do navegador'}.</li><li>Role e toque em <b>Adicionar à Tela de Início</b>.</li><li>Toque em <b>Adicionar</b>.</li></ol><p class="src">Se não aparecer a opção, abra este site no <b>Safari</b> e faça por lá.</p>`;
  else if(v>=26) h=`<p>No Safari do iPhone:</p><ol><li>Toque em <b>⋯</b> (três pontinhos) ao lado da barra de endereço, embaixo.</li><li>Toque em <b>Compartilhar</b> ${SH}.</li><li>Role e toque em <b>Adicionar à Tela de Início</b>.</li><li>Deixe ligado <b>Abrir como App Web</b> e toque em <b>Adicionar</b>.</li></ol>`;
  else h=`<p>No Safari do iPhone:</p><ol><li>Toque no botão <b>Compartilhar</b> ${SH} (quadrado com seta para cima) na barra de baixo.</li><li>Role e toque em <b>Adicionar à Tela de Início</b>.</li><li>Toque em <b>Adicionar</b>.</li></ol>`;
  h+=`<p class="src">Depois abra pelo ícone <b>Worship Church</b> na tela do iPhone: ele abre em <b>tela cheia</b>, sem a barra de endereço, e funciona sem internet.</p><p class="src"><b>Importante:</b> no iPhone o app instalado guarda os dados separados do Safari. Antes, entre com a <b>conta Google</b> (botão do usuário, lá em cima) aqui no Safari e depois de novo no app instalado — suas músicas e playlists vão junto.</p>`;
  $('#installIos').innerHTML=h;
  const cp=$('#iosCopy'); if(cp) cp.onclick=async()=>{ const u=location.origin+location.pathname; try{ await navigator.clipboard.writeText(u); toast('Link copiado ✔ Cole no Safari'); }catch(e){ prompt('Copie o link:', u); } };
  $('#installBar small').textContent='No iPhone, instale na Tela de Início para usar em tela cheia, sem a barra de endereço.'; $('#installYes').textContent='Como instalar'; }
function maybeInstallBanner(){ if(isStandalone()) return; const d=store.get('installDismissed',0); if(d && Date.now()-d < 7*864e5) return;
  if(installEvt || isIOS) $('#installBar').classList.add('show'); }
syncInstall(); setTimeout(maybeInstallBanner, 1500);
})();
