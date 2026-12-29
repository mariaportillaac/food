const $=i=>document.getElementById(i),esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt()+';');
const pad=n=>String(n).padStart(2,'0'),iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()),today=()=>iso(new Date());
const fdate=s=>String(s||'').split('-').reverse().join('/');
const uidn=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const norm=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const initial=n=>esc((String(n||'').trim()[0]||'·').toUpperCase());
// ---------- estado
const S={tab:'vender',biz:{},P:new Map,C:new Map,L:new Map,A:new Map,R:new Map,ok:{},role:null,uid:null,owner:false,client:null,dlg:null,draft:{items:[],cid:'',cname:''}};
const B=window.backend,dls={async save({filename,data}){const a=document.createElement('a');a.href=URL.createObjectURL(data);a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),20000)}};let assets=null,dateTouched=false,subs=[],late=null,busy=false;
const cur=()=>S.biz.currency||'$',money=c=>(c<0?'-':'')+cur()+(Math.abs(c)/100).toLocaleString('es-EC',{minimumFractionDigits:2,maximumFractionDigits:2});
const plain=c=>(c/100).toFixed(2);
// Acepta 1.50, 1,50 y 1.250,50. Devuelve centavos, o null si no es un valor válido.
function cents(s){s=String(s).replace(/[^\d.,-]/g,'');if(!/^\d[\d.,]*$|^[.,]\d+$/.test(s))return null;const i=Math.max(s.lastIndexOf('.'),s.lastIndexOf(','));let a=s,b='';if(i>=0&&s.length-i-1<=2){a=s.slice(0,i);b=s.slice(i+1)}a=a.replace(/[.,]/g,'');const n=Number(a||0)*100+Number((b+'00').slice(0,2));return n<=1e9?n:null}
const all=()=>{const o=[];for(const [b,d] of S.L)for(const [id,e] of Object.entries(d.e||{}))o.push({...e,id,b});return o.sort((x,y)=>x.d<y.d?-1:x.d>y.d?1:x.t-y.t)};
const effect=e=>e.x?0:e.k==='a'?-e.v:e.s==='debt'?e.v:0;
const balances=()=>{const m=new Map;for(const e of all())if(e.c)m.set(e.c,(m.get(e.c)||0)+effect(e));return m};
const cname=id=>S.C.get(id)?.name||(id?'Cliente':'Cliente ocasional');
const who=id=>id&&id===S.uid?'ti':S.A.get(id)?.name||'';
// Pago hecho al comprar cuando se paga solo una parte: es un abono con el id de la venta más "p".
const move=id=>S.L.get('todo')?.e?.[id],first=e=>{const p=e.k==='v'&&e.s==='debt'?move(e.id+'p'):null;return p&&!p.x?p.v:0},isFirst=e=>e.k==='a'&&e.id?.endsWith('p')&&move(e.id.slice(0,-1))?.k==='v';
const what=e=>isFirst(e)?'Pagó una parte al comprar':e.k==='a'?'Abono'+(e.m?' en '+e.m.toLowerCase():''):(e.items||[]).map(i=>i.n).join(', ');
const admin=()=>S.role==='admin';
let tt;const toast=m=>{const t=$('toast');t.textContent=m;t.hidden=false;clearTimeout(tt);tt=setTimeout(()=>t.hidden=true,4500)};
const banner=m=>{$('banner').hidden=!m;$('banner').firstChild.textContent=m||''};
const why=e=>e?.say||({quota_exceeded:'El espacio de datos está lleno. No se guardó.',invalid_argument:'Tu cuenta no tiene permiso para guardar esto.',revoked:'Se perdió el acceso a los datos. Vuelve a abrir el aplicativo.',quota_or_state:'El espacio para fotos está lleno.',too_large:'La foto es demasiado pesada.',unsupported_type:'Ese tipo de imagen no sirve. Usa JPG o PNG.'})[e?.code]||'No se guardó. Revisa tu conexión e intenta de nuevo.';
const retry=async f=>{try{return await f()}catch(e){if(e?.code!=='unavailable')throw e;await new Promise(r=>setTimeout(r,600+Math.random()*600));return f()}};
const addMove=(id,e,part)=>retry(()=>B.save.move(id,e,part)),editMove=(b,id,ch)=>retry(()=>B.save.editMove(id,ch));
// ---------- fotos
async function shrink(file,max){const url=URL.createObjectURL(file);try{const im=new Image;im.src=url;try{await im.decode()}catch{throw{say:'No se pudo leer esa imagen. Usa una foto JPG o PNG.'}}const k=Math.min(1,max/Math.max(im.naturalWidth,im.naturalHeight)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(im.naturalWidth*k));c.height=Math.max(1,Math.round(im.naturalHeight*k));const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);return await new Promise((r,j)=>c.toBlob(b=>b?r(b):j({say:'No se pudo preparar la foto.'}),'image/jpeg',.84))}finally{URL.revokeObjectURL(url)}}
const upload=async(file,max=900)=>B.photos.upload(await shrink(file,max));
const drop=id=>{if(id)B.photos.remove(id)};
const pic=p=>/^[\w-]+$/.test(p.image||'')?`<img src="${esc(B.photos.url(p.image))}" alt="" data-ini="${initial(p.name)}" loading="lazy">`:`<span class="ph" aria-hidden="true">${initial(p.name)}</span>`;
document.addEventListener('error',e=>{if(e.target.matches?.('.tile img')){const s=document.createElement('span');s.className='ph';s.textContent=e.target.dataset.ini;e.target.replaceWith(s)}},true);
// ---------- pintar
function paintBiz(){const b=S.biz;$('bname').textContent=b.name||'Mi negocio';$('bsub').textContent=b.sub||'Ventas y abonos';$('logo').innerHTML=/^[\w-]+$/.test(b.logo||'')?`<img src="${esc(B.photos.url(b.logo))}" alt="">`:`<span class="ini" aria-hidden="true">${initial(b.name||'Mi negocio')}</span>`;brand(b.color)}
function brand(c){if(!/^#[0-9a-f]{6}$/i.test(c||''))c='#ffc21a';const l=[1,3,5].map(i=>parseInt(c.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4),y=.2126*l[0]+.7152*l[1]+.0722*l[2];const r=document.documentElement.style;r.setProperty('--brand',c);r.setProperty('--on',(1.05/(y+.05))>((y+.05)/.06)?'#fff':'#2a1710')}
const TABS=[['vender','Vender'],['cuentas','Clientes'],['ventas','Ventas'],['productos','Productos'],['negocio','Negocio']];
const allowed=()=>TABS.filter(t=>admin()||!['productos','negocio'].includes(t[0]));
function paint(){const on=!!S.role;$('gate').hidden=on;$('nav').hidden=!on;if(on&&!allowed().some(t=>t[0]===S.tab))S.tab='vender';
 for(const [t] of TABS)$('v-'+t).hidden=!on||t!==S.tab;if(!on)return;
 $('nav').innerHTML=allowed().map(([t,n])=>`<button data-tab="${t}" ${t===S.tab?'aria-current="page"':''}>${n}</button>`).join('');
 ({vender:paintSale,cuentas:paintAcc,ventas:paintMoves,productos:paintProds,negocio:paintTeam})[S.tab]()}
const wait='<p class="mute">Cargando…</p>';
const prods=()=>[...S.P].map(([id,p])=>({id,...p})).sort((a,b)=>String(a.name).localeCompare(String(b.name),'es'));
function paintGrid(){const q=norm($('qprod').value),ps=prods().filter(p=>!p.off&&norm(p.name).includes(q)),sel=new Set(S.draft.items.map(i=>i.p));
 $('qprod').hidden=S.P.size<7;
 $('grid').innerHTML=ps.map(p=>`<button type="button" class="tile" data-pick="${esc(p.id)}" aria-pressed="${sel.has(p.id)}">${pic(p)}<div>${esc(p.name)}<b>${esc(money(p.price))}</b></div></button>`).join('')||(!S.ok.products?wait:q?'<p class="mute">Ningún producto coincide.</p>':`<div class="empty"><h3>Tu menú está vacío</h3><p>${admin()?'Agrega tu primer producto con su foto, precio y costo para empezar a vender.':'La administradora todavía no agrega productos.'}</p>${admin()?'<button class="main" data-open="product">Agregar producto</button>':''}</div>`)}
function paintItems(){$('items').innerHTML=S.draft.items.map((i,n)=>`<div class="item"><span>${esc(i.n)}</span><input data-price="${n}" inputmode="decimal" aria-label="Valor de ${esc(i.n)}" value="${esc(i.raw)}"><button type="button" data-rm="${n}" aria-label="Quitar ${esc(i.n)}">×</button></div>`).join('')||'<p class="mute">Toca un producto para agregarlo. Puedes cambiar su valor aquí.</p>';paintTotal()}
let seen=false;const io=new IntersectionObserver(([e])=>{seen=e.isIntersecting;paintTotal()},{rootMargin:'0px 0px -160px'});
const dtotal=()=>S.draft.items.reduce((s,i)=>s+(cents(i.raw)||0),0);
function paintTotal(){$('total').textContent=money(dtotal());paintRest();const n=S.draft.items.length;$('jump').hidden=!n||seen;$('jump').textContent=`Completar venta, ${money(dtotal())}`}
function paintSug(){const q=norm($('cli').value),box=$('sug');if(!q||S.draft.cid){box.innerHTML=S.draft.cid&&S.ok.ledger?(b=>b>0?`<p class="mute">Debe ${esc(money(b))} hasta ahora.</p>`:'')(balances().get(S.draft.cid)||0):'';return}
 const hit=[...S.C].filter(([,c])=>!c.off&&norm(c.name).includes(q)).slice(0,5),same=[...S.C].some(([,c])=>!c.off&&norm(c.name)===q);
 box.innerHTML=hit.map(([id,c])=>`<button type="button" data-cli="${esc(id)}"><span>${esc(c.name)}</span><small>${esc(c.phone)}</small></button>`).join('')+(same||!S.ok.clients?'':`<button type="button" data-newcli>Crear cliente “${esc($('cli').value.trim())}”</button>`)}
function paintSale(){paintGrid();if(!$('items').contains(document.activeElement))paintItems();if(!$('sug').contains(document.activeElement))paintSug();if(!dateTouched&&document.activeElement!==$('sdate'))$('sdate').value=today()}
const sum=a=>a.map(([v,l,c])=>`<div><b class="${c||''}">${esc(v)}</b>${l}</div>`).join('');
function paintAcc(){const det=S.client&&S.C.has(S.client);$('clist').hidden=det;$('cdet').hidden=!det;if(det)return paintDet();
 const bal=balances(),cs=[...S.C].map(([id,c])=>({id,...c,b:bal.get(id)||0}));
 const owe=cs.filter(c=>c.b>0),L=S.ok.ledger;$('csum').innerHTML=sum([[L?money(owe.reduce((s,c)=>s+c.b,0)):'…','por cobrar','debt'],[L?owe.length:'…','clientes deben'],[S.ok.clients?cs.filter(c=>!c.off).length:'…','clientes en total']]);
 const q=norm($('qcli').value),f=$('fcli').value,r=cs.filter(c=>(f==='off'?c.off:!c.off||c.b!==0)&&(f!=='debt'||c.b>0)&&norm(c.name+' '+(c.phone||'')).includes(q)).sort((a,b)=>b.b-a.b||String(a.name).localeCompare(String(b.name),'es'));
 $('crows').innerHTML=!S.ok.clients?wait:r.map(c=>`<button class="li" data-client="${esc(c.id)}"><span><b>${esc(c.name)}</b><small>${esc(c.phone||'Sin teléfono')}</small></span><span>${L?`<b class="${c.b>0?'debt':''}">${esc(money(Math.abs(c.b)))}</b><small>${c.b>0?'debe':c.b<0?'a favor':'al día'}</small>`:'…'}</span></button>`).join('')||`<div class="empty"><h3>${S.C.size?'No hay clientes en esta lista':'Aún no hay clientes'}</h3><p>${S.C.size?'Prueba con otra búsqueda o filtro.':'Agrégalos aquí, o escribe su nombre al registrar una venta.'}</p></div>`}
function statement(id,from='',to=''){let bal=0,prev=0,buy=0,pay=0;const rows=[];for(const e of all()){if(e.c!==id)continue;if(to&&e.d>to)continue;if(from&&e.d<from){prev+=effect(e);bal=prev;continue}bal+=effect(e);if(!e.x){if(e.k==='v')buy+=e.v;if(e.k==='a'||e.s==='paid')pay+=e.v}rows.push({...e,bal})}return{rows,prev,bal,buy,pay}}
const label=e=>isFirst(e)?'Pago parcial':e.k==='a'?'Abono':first(e)?'Pagó una parte':e.s==='debt'?'Queda debiendo':'Pagada';
const moveRow=(e,name)=>{const w=who(e.by);return `<${admin()?'button':'div'} class="li ${e.x?'void':''}" ${admin()?`data-open="move" data-id="${esc(e.b+'|'+e.id)}"`:''}><span><b>${esc(name?cname(e.c):what(e))}</b><small>${esc([fdate(e.d),name?what(e):'',e.n,w&&'registró '+w].filter(Boolean).join(' · '))}</small></span><span><b class="${!e.x&&e.k==='v'&&e.s==='debt'?'debt':''}">${e.k==='a'?'-':''}${esc(money(e.v))}</b><small>${e.x?'Anulado':label(e)}${name?'':'<br>saldo '+esc(money(e.bal))}</small></span></${admin()?'button':'div'}>`};
function paintDet(){const id=S.client,c=S.C.get(id),now=statement(id),r=statement(id,$('from').value,$('to').value),b=now.bal;
 if(!S.ok.ledger){$('chero').innerHTML=wait;$('srows').innerHTML='';return}
 const w=waLink(c.phone);
 $('chero').innerHTML=`<h2>${esc(c.name)}</h2><p class="mute">${esc([c.phone,c.note].filter(Boolean).join(' · ')||'Estado de cuenta')}</p><p class="big ${b>0?'debt':''}">${esc(money(Math.abs(b)))}</p><p>${b>0?'Saldo pendiente':b<0?'Saldo a favor del cliente':'Está al día'}</p><p style="margin-block:8px 16px">Compró ${esc(money(r.buy))} y pagó ${esc(money(r.pay))}${$('from').value||$('to').value?' en estas fechas':' en total'}.</p><div class="row"><button class="main" data-open="pay" data-id="${esc(id)}">Registrar abono</button>${w?`<a class="btn" id="wa" target="_blank" rel="noopener" href="${esc(w)}">Enviar por WhatsApp</a>`:''}<button data-act="copy">Copiar estado</button>${dls?'<button data-act="img">Descargar imagen</button>':''}<button data-open="client" data-id="${esc(id)}">Editar cliente</button></div>`;
 $('srows').innerHTML=r.rows.slice().reverse().map(e=>moveRow(e)).join('')+($('from').value?`<div class="li"><span>Saldo anterior</span><span><b>${esc(money(r.prev))}</b></span></div>`:'')||'<p class="mute">No hay movimientos.</p>'}
function stText(){const c=S.C.get(S.client),r=statement(S.client,$('from').value,$('to').value),v=r.rows.filter(e=>!e.x),l=v.slice(-15);
 return[`*${S.biz.name||'Estado de cuenta'}*`,`Estado de cuenta de ${c.name}`,`Al ${fdate($('to').value||today())}`,'',...(l.length<v.length?[`Últimos ${l.length} movimientos:`]:[]),...l.map(e=>`${fdate(e.d)} ${what(e)}: ${e.k==='a'?'-':''}${money(e.v)}${e.k==='v'?first(e)?' (pagó una parte)':e.s==='debt'?' (pendiente)':' (pagado)':''}`),'',r.bal<0?`Saldo a favor: ${money(-r.bal)}`:`*Saldo pendiente: ${money(r.bal)}*`,S.biz.foot||''].join('\n').trim()}
function waLink(p){let n=String(p||'').replace(/\D/g,'');const cc=String(S.biz.cc??'593').replace(/\D/g,'');if(n.length<7)return'';if(n.startsWith('00'))n=n.slice(2);else if(n[0]==='0')n=cc+n.slice(1);else if(!String(p).includes('+')&&!(cc&&n.startsWith(cc)&&n.length>10))n=cc+n;return'https://wa.me/'+n+'?text='+encodeURIComponent(stText())}
function stImage(){const c=S.C.get(S.client),r=statement(S.client,$('from').value,$('to').value),v=r.rows.filter(e=>!e.x),l=v.slice(-60),W=900,H=330+l.length*58+110,k=document.createElement('canvas');k.width=W;k.height=H;const x=k.getContext('2d'),css=getComputedStyle(document.documentElement),T=(s,X,Y,f,col,al='left',mw)=>{x.font=f;x.fillStyle=col;x.textAlign=al;s=String(s);if(mw&&x.measureText(s).width>mw){while(s&&x.measureText(s+'…').width>mw)s=s.slice(0,-1);s+='…'}x.fillText(s,X,Y)};
 const on=css.getPropertyValue('--on').trim(),F='Figtree,sans-serif',D='"Lilita One",sans-serif';x.fillStyle='#fff';x.fillRect(0,0,W,H);x.fillStyle=css.getPropertyValue('--brand').trim();x.fillRect(0,0,W,130);
 T(S.biz.name||'Mi negocio',40,65,'44px '+D,on,'left',820);T([S.biz.phone,S.biz.addr].filter(Boolean).join(' · '),40,103,'22px '+F,on,'left',820);
 T(c.name,40,185,'34px '+D,'#2a1710','left',520);T('Estado de cuenta al '+fdate($('to').value||today()),40,220,'22px '+F,'#6e5648');T(money(Math.abs(r.bal)),860,190,'44px '+D,r.bal>0?'#bd1f10':'#2a1710','right');T(r.bal<0?'saldo a favor':'saldo pendiente',860,222,'22px '+F,'#6e5648','right');
 let y=280;T('Fecha',40,y,'600 20px '+F,'#6e5648');T('Detalle',180,y,'600 20px '+F,'#6e5648');T('Valor',700,y,'600 20px '+F,'#6e5648','right');T('Saldo',860,y,'600 20px '+F,'#6e5648','right');
 for(const e of l){y+=58;x.fillStyle='#e6d5bf';x.fillRect(40,y-38,820,1);T(fdate(e.d),40,y,'20px '+F,'#2a1710');T(what(e)+(e.k==='v'?first(e)?' (pagó una parte)':e.s==='debt'?' (debe)':' (pagado)':''),180,y,'20px '+F,'#2a1710','left',390);T((e.k==='a'?'-':'')+money(e.v),700,y,'20px '+F,'#2a1710','right');T(money(e.bal),860,y,'600 20px '+F,'#2a1710','right')}
 T(S.biz.foot||'',40,y+75,'22px '+F,'#6e5648','left',820);return new Promise(r=>k.toBlob(r,'image/png'))}
const MES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'],mname=m=>{const t=MES[m.slice(5)-1]+' de '+m.slice(0,4);return t[0].toUpperCase()+t.slice(1)};
const shift=(m,n)=>iso(new Date(+m.slice(0,4),+m.slice(5)-1+n,1)).slice(0,7);
// Reporte de un mes. Las deudas son las que había al cierre del mes (o hasta hoy, si es el mes actual).
function report(m){const o={sold:0,cost:0,cash:0,ab:0,credit:0,n:0,nocost:0,prods:new Map,cl:new Map,pays:[]},g=id=>{let c=o.cl.get(id);if(!c)o.cl.set(id,c={buy:0,pay:0,bal:0});return c};
 for(const e of all()){if(e.x)continue;const em=e.d.slice(0,7);if(em>m)continue;const c=g(e.c||'');c.bal+=effect(e);if(em!==m)continue;
  if(isFirst(e)){o.cash+=e.v;c.pay+=e.v;continue}if(e.k==='a'){o.ab+=e.v;c.pay+=e.v;o.pays.push(e);continue}
  o.n++;o.sold+=e.v;c.buy+=e.v;if(e.s==='debt')o.credit+=Math.max(0,e.v-first(e));else{o.cash+=e.v;c.pay+=e.v}
  const it=e.items||[];if(!e.full)o.nocost++;o.cost+=e.cost||0;for(const i of it){const q=o.prods.get(i.p)||{n:i.n,t:0,v:0};q.t++;q.v+=i.v;q.n=i.n;o.prods.set(i.p,q)}}
 o.owe=[...o.cl].filter(([id,c])=>id&&c.bal>0).sort((a,b)=>b[1].bal-a[1].bal);o.debt=o.owe.reduce((s,[,c])=>s+c.bal,0);o.act=[...o.cl].filter(([,c])=>c.buy||c.pay).sort((a,b)=>b[1].buy-a[1].buy);return o}
let mon=today().slice(0,7);
function paintRep(){const now=today().slice(0,7),first=(all()[0]?.d||now).slice(0,7),ms=[];for(let m=now;ms.length<120&&(m>=first||m===now);m=shift(m,-1))ms.push(m);if(!ms.includes(mon))ms.push(mon);
 if(document.activeElement!==$('rmon'))$('rmon').innerHTML=ms.sort().reverse().map(m=>`<option value="${m}" ${m===mon?'selected':''}>${mname(m)}</option>`).join('');
 document.querySelector('[data-mon="1"]').disabled=mon>=now;document.querySelector('[data-mon="-1"]').disabled=mon<=first;$('rtitle').textContent=mname(mon);$('rcsv').hidden=!dls;
 if(!S.ok.ledger||!S.ok.clients){$('rbody').innerHTML=wait;return}const r=report(mon),li=(a,b,c,d,k='')=>`<div class="li"><span><b>${esc(a)}</b><small>${esc(b)}</small></span><span><b class="${k}">${esc(c)}</b><small>${esc(d)}</small></span></div>`,none=t=>`<p class="mute" style="margin-top:10px">${t}</p>`,s=(n,w,p)=>n+' '+(n===1?w:p);
 $('rbody').innerHTML=`<div class="sum">${sum([[money(r.sold),`vendido en ${s(r.n,'venta','ventas')}`],[money(r.cost),'costo de lo vendido'],[money(r.sold-r.cost),'ganancia']])}</div>${r.nocost?`<p class="mute">${s(r.nocost,'venta no tiene','ventas no tienen')} costo registrado, así que la ganancia real es menor.</p>`:''}
 <div class="cols" style="margin-top:22px"><div><h3>Pagos recibidos: ${esc(money(r.cash+r.ab))}</h3><div class="list">${li('Pagado al comprar','',money(r.cash),'')}${li('Abonos de clientes',s(r.pays.length,'abono','abonos'),money(r.ab),'')}${r.pays.slice().reverse().map(e=>li(cname(e.c),[fdate(e.d),e.m,e.n].filter(Boolean).join(' · '),money(e.v),'abono')).join('')}</div></div>
 <div><h3>${r.owe.length===1?'1 cliente debe':r.owe.length+' clientes deben'}: <span class="debt">${esc(money(r.debt))}</span></h3><p class="mute">${mon===now?'Saldos hasta hoy':'Saldos al cierre del mes'}. En este mes se vendió ${esc(money(r.credit))} a crédito.</p><div class="list">${r.owe.map(([id,c])=>li(cname(id),`compró ${money(c.buy)} y pagó ${money(c.pay)} en el mes`,money(c.bal),'debe','debt')).join('')||none('Nadie debe.')}</div></div>
 <div><h3>Ventas por cliente</h3><div class="list">${r.act.map(([id,c])=>li(cname(id),'pagó '+money(c.pay),money(c.buy),'compró')).join('')||none('Sin ventas este mes.')}</div></div>
 <div><h3>Productos vendidos</h3><div class="list">${[...r.prods.values()].sort((a,b)=>b.v-a.v).map(q=>li(q.n,'en '+s(q.t,'venta','ventas'),money(q.v),'')).join('')||none('Sin ventas este mes.')}</div></div></div>`}
function repCsv(){const r=report(mon),x=[['Reporte de ventas',mname(mon)],[],['Total vendido',pc(r.sold)],['Costo de lo vendido',pc(r.cost)],['Ganancia',pc(r.sold-r.cost)],['Pagado al comprar',pc(r.cash)],['Abonos recibidos',pc(r.ab)],['Total recibido',pc(r.cash+r.ab)],['Vendido a crédito',pc(r.credit)],['Clientes que deben',r.owe.length],['Total por cobrar',pc(r.debt)],[],['Cliente','Compró en el mes','Pagó en el mes','Saldo al cierre'],...[...r.cl].filter(([id,c])=>c.buy||c.pay||c.bal).map(([id,c])=>[cname(id),pc(c.buy),pc(c.pay),num(c.bal)]),[],['Abonos'],['Fecha','Cliente','Valor','Forma de pago','Nota'],...r.pays.map(e=>[fdate(e.d),cname(e.c),pc(e.v),e.m,e.n]),[],['Producto','Ventas','Total'],...[...r.prods.values()].map(q=>[q.n,q.t,pc(q.v)])];save('reporte-'+mon+'.csv',csv(x))}
function paintMoves(){const adm=admin(),rep=adm&&$('vm-rep').checked;$('vmode').hidden=!adm;$('rep').hidden=!rep;$('movs').hidden=rep;if(rep)return paintRep();const a=$('mfrom').value,b=$('mto').value,r=all().filter(e=>(!a||e.d>=a)&&(!b||e.d<=b)),ok=r.filter(e=>!e.x),T=f=>ok.filter(f).reduce((s,e)=>s+e.v,0);
 if(!S.ok.ledger){$('msum').innerHTML='';$('mrows').innerHTML=wait;return}
 $('msum').innerHTML=sum([[money(T(e=>e.k==='v')),'vendido'],[money(T(e=>e.k==='a'||e.s==='paid')),'recibido en total'],[money(ok.reduce((s,e)=>s+(e.k==='v'&&e.s==='debt'?Math.max(0,e.v-first(e)):0),0)),'vendido a crédito','debt']]);
 const n=r.length;$('mrows').innerHTML=r.reverse().slice(0,200).map(e=>moveRow(e,true)).join('')+(n>200?`<p class="mute">Se muestran los 200 más recientes de ${n}. Acorta las fechas para ver el resto.</p>`:'')||'<div class="empty"><h3>Sin movimientos en estas fechas</h3><p>Las ventas y los abonos que registres aparecen aquí.</p></div>'}
function paintProds(){$('pgrid').innerHTML=prods().sort((a,b)=>!!a.off-!!b.off).map(p=>`<button class="tile ${p.off?'off':''}" data-open="product" data-id="${esc(p.id)}">${pic(p)}<div>${esc(p.name)}${p.off?' (oculto)':''}<b>${esc(money(p.price))}</b><small class="mute">${p.cost!=null?'Costo '+esc(money(p.cost)):'Falta el costo'}</small></div></button>`).join('')||(S.ok.products?`<div class="empty"><h3>Agrega tu primer producto</h3><p>Solo necesitas nombre, precio, costo y una foto.</p></div>`:wait)}
let bizFilled=false;
function fillBiz(){if(bizFilled)return;const b=S.biz;$('b-name').value=b.name||'';$('b-sub').value=b.sub||'';$('b-color').value=b.color||'#ffc21a';$('b-phone').value=b.phone||'';$('b-addr').value=b.addr||'';$('b-cur').value=b.currency||'$';$('b-cc').value=b.cc??'593';$('b-foot').value=b.foot||'';bizFilled=!!S.ok.biz}
const COL=['#ffc21a','#ff7a1a','#d7261b','#f0437f','#5b2a86','#1557c0','#3f7d2c','#1d1a18'];$('sw').innerHTML=COL.map(c=>`<button type="button" data-col="${c}" style="background:${c}" aria-label="Color ${c}"></button>`).join('');
function paintTeam(){fillBiz();if(!logoBlob)paintLogo();$('team').innerHTML=`<p class="mute">Crea un usuario y una contraseña para cada persona. Si alguien la olvida, toca Cambiar y ponle una nueva.</p>`+[...S.A].sort((a,b)=>!!b[1].owner-!!a[1].owner||a[1].name.localeCompare(b[1].name,'es')).map(([id,a])=>`<div class="li"><span><b>${esc(a.name)}</b><small>${esc(a.username)} · ${a.owner?'Dueña':a.role==='admin'?'Administración':'Ventas y abonos'}${a.active?'':' · desactivada'}</small></span><button data-open="account" data-id="${esc(id)}">Cambiar</button></div>`).join('')}
// ---------- ventanas
const F=(id,l,v='',a='')=>`<label>${l}<input id="${id}" name="${id}" value="${esc(v)}" ${a}></label>`;
const two=(n,o,v)=>`<div class="two">${o.map(([k,l],i)=>`<label class="${k==='debt'?'d':''}"><input type="radio" name="${n}" id="${n}-${k}" value="${k}" ${k===v?'checked':''}><span>${l}</span></label>`).join('')}</div>`;
const amount=s=>{const v=cents(s);if(!v)throw{say:'Escribe un valor mayor que cero, por ejemplo 2.50.'};return v};
const need=(s,m)=>{s=String(s||'').trim();if(!s)throw{say:m};return s};
const D={
product:{html(id){const p=S.P.get(id)||{};return`<h2>${id?'Editar producto':'Nuevo producto'}</h2>${F('d-name','Nombre',p.name,'maxlength="60" required')}${F('d-price','Precio final',p.price!=null?plain(p.price):'','inputmode="decimal" placeholder="2.50" required')}${F('d-cost','Costo (lo que te cuesta a ti)',p.cost!=null?plain(p.cost):'','inputmode="decimal" placeholder="1.20" required')}${F('d-img',p.image?'Cambiar foto':'Foto','','type="file" accept="image/*"')}`},
 extra:id=>id?[S.P.get(id)?.off?'Mostrar en el menú':'Ocultar del menú',async()=>{const o=!S.P.get(id).off;await B.save.update('products',id,{off:o});return o?'Producto oculto':'Producto visible'}]:null,
 async save(id,f){const old=S.P.get(id),d={name:need(f.get('d-name'),'Escribe el nombre.'),price:amount(f.get('d-price')),cost:cents(f.get('d-cost'))},file=f.get('d-img');if(d.cost==null)throw{say:'Escribe el costo, por ejemplo 1.20. Puede ser 0.'};if(file?.size)d.image=await upload(file);await retry(()=>B.save.product(id||S.dlg.nid,d));if(d.image&&old?.image)drop(old.image);return'Producto guardado'}},
client:{html(id){const c=S.C.get(id)||{};return`<h2>${id?'Editar cliente':'Nuevo cliente'}</h2>${F('d-name','Nombre',c.name,'maxlength="80" required')}${F('d-phone','Teléfono (opcional)',c.phone,'maxlength="30" inputmode="tel"')}${F('d-note','Nota (opcional)',c.note,'maxlength="150"')}`},
 extra:id=>id?[S.C.get(id)?.off?'Reactivar cliente':'Archivar cliente',async()=>{const o=!S.C.get(id).off;if(o&&(!S.ok.ledger||(balances().get(id)||0)!==0))throw{say:'Solo puedes archivar a un cliente con saldo en cero.'};await B.save.update('clients',id,{off:o});return o?'Cliente archivado':'Cliente reactivado'}]:null,
 async save(id,f){const d={name:need(f.get('d-name'),'Escribe el nombre.'),phone:f.get('d-phone').trim(),note:f.get('d-note').trim()};if([...S.C].some(([k,c])=>k!==id&&!c.off&&norm(c.name)===norm(d.name)))throw{say:'Ya hay un cliente con ese nombre. Agrega un apellido o apodo.'};await retry(()=>id?B.save.update('clients',id,d):B.save.insert('clients',S.dlg.nid,d));return'Cliente guardado'}},
pay:{html(id){const b=balances().get(id)||0;return`<h2>Abono de ${esc(cname(id))}</h2><p>${b>0?`Debe ${esc(money(b))}.`:'No tiene deuda. El abono quedará como saldo a favor.'}</p>${F('d-v','Valor del abono','','inputmode="decimal" placeholder="5.00" required')}${b>0?`<button type="button" data-full="${plain(b)}">Paga todo: ${esc(money(b))}</button>`:''}${F('d-date','Fecha del abono',today(),'type="date" required')}<label>Forma de pago<select id="d-m" name="d-m"><option>Efectivo</option><option>Transferencia</option><option>Tarjeta</option></select></label>${F('d-n','Nota (opcional)','','maxlength="200"')}`},
 async save(id,f){const v=amount(f.get('d-v'));await addMove(S.dlg.nid,{k:'a',c:id,v,d:S.dlg.touched?need(f.get('d-date'),'Elige la fecha.'):today(),m:f.get('d-m'),n:f.get('d-n').trim(),by:S.uid||'',t:Date.now()});return'Abono guardado'}},
move:{get(id){const i=id.indexOf('|'),b=id.slice(0,i),k=id.slice(i+1);return[b,k,S.L.get(b)?.e?.[k]||{}]},
 html(id){const[,k,e]=this.get(id);return`<h2>${e.k==='a'?'Abono':'Venta'}${e.x?' (anulada)':''}</h2><p>${esc(cname(e.c))}: ${esc(what(e))}</p>${F('d-v',e.k==='a'?'Valor del abono':'Total de la venta',plain(e.v||0),'inputmode="decimal" required')}${F('d-date','Fecha',e.d,'type="date" required')}${e.k==='v'&&e.c&&move(k+'p')?`<p>Pagó ${esc(money(move(k+'p').v))} al comprar. Si paga más, regístralo como abono.</p>`:e.k==='v'&&e.c?`<fieldset><legend>¿Cómo queda?</legend>${two('d-s',[['paid','Pagada'],['debt','Queda debiendo']],e.s)}</fieldset>`:''}${F('d-n','Nota',e.n,'maxlength="200"')}`},
 extra(id){const[b,k,e]=this.get(id);return[e.x?'Quitar anulación':'Anular',async()=>{await editMove(b,e.k==='v'&&move(k+'p')?[k,k+'p']:k,{x:!e.x,xb:S.uid||''});return e.x?'Movimiento recuperado':'Movimiento anulado. Ya no cuenta en el saldo.'}]},
 async save(id,f){const[b,k,e]=this.get(id),ch={d:need(f.get('d-date'),'Elige la fecha.'),n:f.get('d-n').trim()},v=amount(f.get('d-v'));if(v!==e.v)ch.v=v;if(f.get('d-s'))ch.s=f.get('d-s');if(e.k==='v'&&ch.d!==e.d&&move(k+'p'))await editMove(b,k+'p',{d:ch.d});await editMove(b,k,ch);return'Cambios guardados'}},
account:{html(id){const a=S.A.get(id)||{role:'seller'};return`<h2>${id?'Cuenta de '+esc(a.name):'Crear cuenta'}</h2>${F('d-name','Nombre',a.name,'maxlength="60" required')}${id?`<p>Usuario: <b>${esc(a.username)}</b></p>`:F('d-user','Usuario para entrar','','maxlength="30" autocapitalize="none" spellcheck="false" placeholder="luis.vera" required')}${id===S.uid||a.owner?'':F('d-pass',id?'Nueva contraseña (vacío para no cambiarla)':'Contraseña (mínimo 8 caracteres)','','maxlength="72" autocomplete="new-password" autocapitalize="none" spellcheck="false" '+(id?'':'required'))+`<fieldset><legend>Qué puede hacer</legend>${two('d-r',[['seller','Ventas y abonos'],['admin','Administrar todo']],a.role)}</fieldset><p class="mute">“Ventas y abonos” no ve costos, reportes, Productos ni Negocio, y no puede anular movimientos.</p>`}`},
 extra(id){const a=S.A.get(id);return!a||a.owner||id===S.uid?null:[a.active?'Desactivar cuenta':'Activar cuenta',async()=>{await B.save.update('users',id,{active:!a.active});return a.active?'Cuenta desactivada. Ya no puede ver ni guardar nada.':'Cuenta activada'}]},
 async save(id,f){const name=need(f.get('d-name'),'Escribe el nombre.'),pass=f.get('d-pass')||'',role=f.get('d-r');if(pass&&pass.length<8)throw{say:'La contraseña debe tener al menos 8 caracteres.'};
  if(!id){await B.team.create(name,need(f.get('d-user'),'Escribe el usuario.'),need(pass,'Escribe la contraseña.'),role);return'Cuenta creada. Entrégale su usuario y contraseña.'}
  await B.save.update('users',id,{name,...(role&&role!==S.A.get(id).role&&{role})});if(pass)await B.team.password(id,pass);return'Cuenta guardada'}},
me:{html(){const a=S.A.get(S.uid)||{};return`<h2>${esc(a.name||'Mi cuenta')}</h2><p class="mute">${esc(a.username)}</p>${F('d-old','Contraseña actual','','type="password" maxlength="72" autocomplete="current-password" required')}${F('d-pass','Nueva contraseña','','type="password" minlength="8" maxlength="72" autocomplete="new-password" required')}`},
 extra:()=>['Cerrar sesión',async()=>{await B.auth.signOut();return'Sesión cerrada'}],
 async save(id,f){await B.auth.password(f.get('d-old'),f.get('d-pass'));return'Contraseña cambiada'}}};
function openD(kind,id=null,vals=null,nid=null,touched=false){S.dlg={kind,id,nid:nid||uidn(),touched};const x=D[kind].extra?.(id);$('dform').innerHTML=D[kind].html(id)+`<p class="err" id="derr" role="alert"></p><div class="row"><button class="main grow">Guardar</button><button type="button" data-act="close">Cerrar</button></div>${x?`<button type="button" data-act="extra">${x[0]}</button>`:''}`;
 if(vals)for(const e of $('dform').elements)if(e.name in vals&&e.type!=='file'){if(e.type==='radio')e.checked=e.value===vals[e.name];else e.value=vals[e.name]}if(!$('dlg').open)$('dlg').showModal()}
$('dlg').addEventListener('close',()=>{S.dlg=null});
async function run(form,err,f){if(busy)return;busy=true;err.textContent='';const bs=[...form.querySelectorAll('button')];bs.forEach(b=>b.disabled=true);try{return await f()}catch(e){err.textContent=why(e);err.scrollIntoView({block:'nearest'})}finally{busy=false;bs.forEach(b=>b.disabled=false)}}
$('dform').addEventListener('submit',e=>{e.preventDefault();const{kind,id}=S.dlg,fd=new FormData(e.target);run(e.target,$('derr'),async()=>{const m=await D[kind].save(id,fd);$('dlg').close();toast(m);paint()})});
$('dform').addEventListener('input',e=>{if(e.target.id==='d-date'&&S.dlg)S.dlg.touched=true});
$('dlg').addEventListener('cancel',e=>{if(busy)e.preventDefault()});
// ---------- venta
$('ticket').addEventListener('submit',e=>{e.preventDefault();run(e.target,$('serr'),async()=>{const d=S.draft,mode=$('ticket').elements.st.value,st=mode==='paid'?'paid':'debt';if(!d.items.length)throw{say:'Elige al menos un producto.'};
 const items=d.items.map(i=>{const v=cents(i.raw);if(v==null)throw{say:`Revisa el valor de ${i.n}.`};return{p:i.p,n:i.n,v}}),v=items.reduce((s,i)=>s+i.v,0);if(!v)throw{say:'El total debe ser mayor que cero.'};
 if(!d.cid&&$('cli').value.trim()){const q=norm($('cli').value),h=[...S.C].filter(([,c])=>!c.off&&norm(c.name)===q);if(h.length===1)d.cid=h[0][0];else throw{say:'Elige el cliente de la lista, o toca “Crear cliente”.'}}
 const part=mode==='part'?amount($('spart').value):0;if(part>=v)throw{say:`Lo que paga debe ser menor que el total, ${money(v)}. Si paga todo, elige “Paga todo”.`};
 if(st==='debt'&&!d.cid)throw{say:'Para dejar una deuda, escribe el nombre del cliente.'};
 const date=dateTouched?need($('sdate').value,'Elige la fecha de compra.'):today();d.sid||=uidn();
 await addMove(d.sid,{k:'v',c:d.cid||'',items,v,s:st,d:date,n:$('snote').value.trim(),by:S.uid||'',t:Date.now()},part);
 toast(st==='debt'?`Venta guardada. ${cname(d.cid)} queda debiendo ${money(v-part)}${part?' de esta compra':''}.`:'Venta guardada como pagada.');S.draft={items:[],cid:'',cname:''};e.target.reset();dateTouched=false;$('qprod').value='';stLabel();paintItems();paintSug();paint();scrollTo(0,0)})});
function stLabel(){const m=$('ticket').elements.st.value;$('clilab').textContent=m==='paid'?'Cliente (opcional si paga todo)':'Cliente que queda debiendo';$('partbox').hidden=m!=='part';paintRest()}
function paintRest(){const v=cents($('spart').value),t=dtotal();$('srest').textContent=v&&v<t?`Queda debiendo ${money(t-v)}.`:v&&t?'Debe ser menor que el total.':''}
$('spart').addEventListener('input',paintRest);
$('ticket').addEventListener('change',stLabel);
$('cli').addEventListener('input',()=>{S.draft.cid='';paintSug()});$('sdate').addEventListener('input',()=>dateTouched=true);
$('items').addEventListener('input',e=>{const n=e.target.dataset.price;if(n!=null){S.draft.items[n].raw=e.target.value;paintTotal()}});
$('qprod').addEventListener('input',paintGrid);for(const i of['qcli','fcli','from','to'])$(i).addEventListener('input',()=>paintAcc());$('vmode').addEventListener('change',paintMoves);$('rmon').addEventListener('change',e=>{mon=e.target.value;e.target.blur();paintRep()});for(const i of['mfrom','mto'])$(i).addEventListener('input',paintMoves);
$('b-color').addEventListener('input',e=>brand(e.target.value));
$('biz').addEventListener('submit',e=>{e.preventDefault();run(e.target,$('berr'),async()=>{if(!S.ok.biz)throw{say:'Espera a que carguen los datos del negocio.'};const old=S.biz.logo,d={name:need($('b-name').value,'Escribe el nombre.'),sub:$('b-sub').value.trim(),color:$('b-color').value,phone:$('b-phone').value.trim(),addr:$('b-addr').value.trim(),currency:$('b-cur').value.trim()||'$',cc:$('b-cc').value.replace(/\D/g,''),foot:$('b-foot').value.trim()},f=logoBlob;d.logo=f?await B.photos.upload(f):noLogo?'':old||'';await retry(()=>B.save.business(d));if((f||noLogo)&&old)drop(old);logoBlob=null;noLogo=false;S.biz=d;paintLogo();toast('Negocio actualizado')})});
// ---------- recorte circular del logo
let logoBlob=null,noLogo=false,cr=null;
function drawCrop(){const c=$('cv'),x=c.getContext('2d'),k=cr.min*(cr.max/cr.min)**($('zoom').value/100),w=cr.im.naturalWidth*k,h=cr.im.naturalHeight*k,lim=(v,a)=>{const m=Math.abs(560-a)/2;return Math.max(-m,Math.min(m,v))};cr.x=lim(cr.x,w);cr.y=lim(cr.y,h);x.fillStyle='#fff';x.fillRect(0,0,560,560);x.drawImage(cr.im,280-w/2+cr.x,280-h/2+cr.y,w,h)}
$('b-logo').addEventListener('change',async e=>{const f=e.target.files[0];if(!f)return;const im=new Image,u=URL.createObjectURL(f);im.src=u;try{await im.decode()}catch{$('berr').textContent='No se pudo leer esa imagen. Usa una foto JPG o PNG.';e.target.value='';URL.revokeObjectURL(u);return}$('berr').textContent='';const a=560/im.naturalWidth,b=560/im.naturalHeight,min=Math.min(a,b),cov=Math.max(a,b);cr={im,u,x:0,y:0,min,max:cov*4};$('zoom').value=Math.round(100*Math.log(cov/min)/Math.log(cr.max/min));$('crop').showModal();drawCrop()});
$('zoom').addEventListener('input',drawCrop);
$('cv').addEventListener('pointerdown',e=>{$('cv').setPointerCapture(e.pointerId);cr.p=[e.clientX,e.clientY]});
$('cv').addEventListener('pointermove',e=>{if(!cr?.p)return;const k=560/$('cv').clientWidth;cr.x+=(e.clientX-cr.p[0])*k;cr.y+=(e.clientY-cr.p[1])*k;cr.p=[e.clientX,e.clientY];drawCrop()});
for(const t of['pointerup','pointercancel'])$('cv').addEventListener(t,()=>{if(cr)cr.p=null});
$('cv').addEventListener('keydown',e=>{const d={ArrowLeft:[-12,0],ArrowRight:[12,0],ArrowUp:[0,-12],ArrowDown:[0,12]}[e.key];if(d){e.preventDefault();cr.x+=d[0];cr.y+=d[1];drawCrop()}});
$('crop').addEventListener('close',()=>{$('b-logo').value='';if(cr)URL.revokeObjectURL(cr.u);cr=null});
let pu='';function paintLogo(){if(pu)URL.revokeObjectURL(pu);pu=logoBlob?URL.createObjectURL(logoBlob):'';const src=pu||(!noLogo&&/^[\w-]+$/.test(S.biz.logo||'')?B.photos.url(S.biz.logo):'');$('lprev').hidden=$('nologo').hidden=!src;if(src)$('lprev').src=src}
// ---------- toques
const csvq=s=>{s=String(s??'');if(/^[=+\-@\t]/.test(s))s="'"+s;return'"'+s.replace(/"/g,'""')+'"'};
const pc=c=>plain(c).replace('.',','),num=c=>({n:pc(c)}),csv=x=>new Blob(['\ufeff'+x.map(l=>l.map(v=>v?.n!=null?'"'+v.n+'"':csvq(v)).join(';')).join('\r\n')],{type:'text/csv'});
const save=async(filename,data)=>{try{await dls.save({filename,data});}catch(e){if(!/declin|cancel|denied/i.test(e?.code||''))toast('No se pudo descargar el archivo.')}};
const ACT={out(){B.auth.signOut()},code(){gate('code')},login(){gate('login')},cropok(){$('cv').toBlob(b=>{logoBlob=b;noLogo=false;$('crop').close();paintLogo();toast('Toca “Guardar cambios” para aplicarlo')},'image/jpeg',.9)},cropno(){$('crop').close()},nologo(){logoBlob=null;noLogo=true;paintLogo()},repcsv(){if(S.ok.ledger)repCsv()},back(){S.client=null;paint();scrollTo(0,0)},close(){if(!busy)$('dlg').close()},
 extra(){const{kind,id}=S.dlg,x=D[kind].extra(id);run($('dform'),$('derr'),async()=>{const m=await x[1]();$('dlg').close();toast(m);paint()})},
 async copy(){try{await navigator.clipboard.writeText(stText());toast('Estado de cuenta copiado')}catch{toast('No se pudo copiar en este dispositivo.')}},
 async img(){save('estado-de-cuenta-'+(norm(cname(S.client)).replace(/[^a-z0-9]+/g,'-')||'cliente')+'.png',await stImage())},
 backup(){if(!S.ok.ledger)return toast('Espera a que carguen los datos.');const r=[['Fecha','Tipo','Cliente','Detalle','Valor','Costo','Estado','Forma de pago','Nota','Registró','Anulado'],...all().map(e=>[fdate(e.d),e.k==='a'?'Abono':'Venta',cname(e.c),what(e),pc(e.v),e.k==='a'?'':pc(e.cost||0),e.k==='a'?'':label(e),e.m,e.n,S.A.get(e.by)?.name||'',e.x?'Sí':''])];save('respaldo-ventas-'+today()+'.csv',csv(r))}};
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;
 if(d.tab){S.tab=d.tab;S.client=null;history.replaceState(null,'','#'+d.tab);paint();scrollTo(0,0)}
 else if(d.pick){const i=S.draft.items.findIndex(x=>x.p===d.pick),p=S.P.get(d.pick);if(i>=0)S.draft.items.splice(i,1);else if(p)S.draft.items.push({p:d.pick,n:p.name,raw:plain(p.price)});b.setAttribute('aria-pressed',i<0);paintItems()}
 else if(d.rm){S.draft.items.splice(d.rm,1);paintItems();paintGrid()}
 else if(d.cli){S.draft.cid=d.cli;$('cli').value=cname(d.cli);paintSug()}
 else if('newcli'in d)run($('ticket'),$('serr'),async()=>{const name=$('cli').value.trim(),id=uidn();await retry(()=>B.save.insert('clients',id,{name:name.slice(0,80)}));if($('cli').value.trim()===name){S.draft.cid=id;$('cli').value=name.slice(0,80)}$('sug').innerHTML='';toast('Cliente creado')});
 else if(d.mon){mon=shift(mon,+d.mon);paintRep()}
 else if(d.client){S.client=d.client;$('from').value=$('to').value='';paint();scrollTo(0,0)}
 else if(d.open)openD(d.open,d.id||null)
 else if(d.full)$('d-v').value=d.full
 else if(d.col){$('b-color').value=d.col;brand(d.col)}
 else if(b.id==='jump')$('ticket').scrollIntoView({block:'start'})
 else if(d.act)ACT[d.act]()});
// ---------- ingreso y datos
let gateNow='';function gate(k){if(gateNow===k)return;gateNow=k;$('gate').innerHTML=`<div class="empty">${({
 setup:'<h2>Falta conectar la base de datos</h2><p>Completa public/config.js con los datos de Supabase.</p>',
 off:'<h2>Tu cuenta está desactivada</h2><p>Habla con la administradora para volver a entrar.</p><button data-act="out">Cerrar sesión</button>',
 login:'<h2>Entra a tu cuenta</h2><form id="login" class="stackv" style="width:min(320px,100%);text-align:left"><label>Usuario<input id="l-user" autocomplete="username" autocapitalize="none" spellcheck="false" required></label><label>Contraseña<input id="l-pass" type="password" autocomplete="current-password" required></label><p class="err" id="lerr" role="alert"></p><button class="main">Entrar</button><button type="button" data-act="code">Tengo un código de activación</button></form>',
 code:'<h2>Activa tu cuenta de administradora</h2><form id="own" class="stackv" style="width:min(320px,100%);text-align:left"><label>Código<input id="o-code" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label><label>Tu nombre<input id="o-name" maxlength="60" required></label><label>Usuario para entrar<input id="o-user" maxlength="30" autocomplete="username" autocapitalize="none" spellcheck="false" required></label><label>Contraseña (mínimo 8 caracteres)<input id="o-pass" type="password" minlength="8" maxlength="72" autocomplete="new-password" required></label><p class="err" id="oerr" role="alert"></p><button class="main">Activar</button><button type="button" data-act="login">Volver</button></form>'})[k]}</div>`;
 if(k==='code')$('own').addEventListener('submit',e=>{e.preventDefault();run(e.target,$('oerr'),async()=>{await B.auth.activate($('o-code').value,$('o-name').value,$('o-user').value,$('o-pass').value);history.replaceState(null,'','#');await boot()})});
 if(k==='login')$('login').addEventListener('submit',e=>{e.preventDefault();run(e.target,$('lerr'),async()=>{await B.auth.signIn($('l-user').value,$('l-pass').value);await boot()})})}
const conn={};function state(k,on){conn[k]=on;if(on)S.ok[k]=true;const bad=Object.values(conn).includes(false);if(bad)banner('No hay conexión con los datos. Lo que ves puede no estar al día.');else if(Object.values(S.ok).length){clearTimeout(late);banner('')}}
const watch=(t,key,f)=>B.watch(t,m=>{f(m);S.ok[key]=true;t==='users'?access():S.role&&paint()},on=>state(key,on));
function access(){const a=S.A.get(S.uid),r=a?.active?a.role:null;
 if(r&&!subs.length){late=setTimeout(()=>banner('Los datos están tardando en cargar. Revisa tu conexión.'),10000);
  subs=[watch('business','biz',m=>{S.biz=m.get('true')||{};paintBiz()}),watch('products','products',m=>S.P=new Map(m)),watch('clients','clients',m=>S.C=new Map(m)),watch('moves','ledger',m=>S.L=new Map([['todo',{e:Object.fromEntries(m)}]]))]}
 if(!r){subs.forEach(u=>u());subs=[];for(const k of['biz','products','clients','ledger']){delete S.ok[k];delete conn[k]}S.P.clear();S.C.clear();S.L.clear();if($('dlg').open)$('dlg').close();if(S.ok.accounts)gate('off')}
 S.role=r;$('me').hidden=!r;paint()}
async function boot(){S.uid=await B.auth.session();if(!S.uid)return gate(location.hash==='#activar'?'code':'login');watch('users','accounts',m=>S.A=new Map(m))}
async function start(){io.observe($('ticket'));const t=location.hash.slice(1);if(TABS.some(x=>x[0]===t))S.tab=t;$('mfrom').value=$('mto').value=today();$('sdate').value=today();
 paintBiz();if(!B.ready)return gate('setup');B.auth.onOut(()=>location.reload());
 B.cover().then(b=>{if(!S.ok.biz){S.biz=b;paintBiz()}},()=>{});for(;;)try{await boot();banner('');break}catch{banner('No hay conexión. Volviendo a intentar…');await new Promise(r=>setTimeout(r,4000))}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&S.role)paint()});
addEventListener('hashchange',()=>{const t=location.hash.slice(1);if(S.role&&t!==S.tab&&allowed().some(x=>x[0]===t)){S.tab=t;paint()}});
start();
