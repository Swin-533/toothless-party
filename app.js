
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {URL,KEY} from './config.js';

const db=createClient(URL,KEY),
app=document.querySelector('#app'),
status=document.querySelector('#status'),
err=document.querySelector('#error');

let user,campaign,rows=[],secrets=[],tab='quest',
channel,selected=null,link=false,editing=null;

let boardInteracting=false;
let busy=false;
let refreshTimer=null;
let refreshFlight=null;
let refreshAgain=false;
let generation=0;
let syncBoard=null;
let boardZoom=1;

function paint(){
  if(editing || boardInteracting)return;
  if(tab==='note' && syncBoard && document.querySelector('#board'))syncBoard();
  else render();
}

function mergeRecord(table,record){
  const cache=table==='secrets'?secrets:rows;
  const i=cache.findIndex(r=>r.id===record.id);
  if(i<0)cache.push(record);else cache[i]=record;
  cache.sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));
}


// ========================================
// УПРАВЛЕНИЕ ПОДПИСКАМИ И ЗАПРОСАМИ
// ========================================

async function closeChannel(){
  generation++;
  syncBoard=null;

  clearTimeout(refreshTimer);

  refreshTimer=null;
  refreshFlight=null;
  refreshAgain=false;

  const old=channel;

  channel=null;
  campaign=null;
  rows=[];
  secrets=[];
  editing=null;
  selected=null;
  link=false;

  if(old)await db.removeChannel(old);
}

function scheduleRefresh(){
  if(!campaign || refreshTimer!==null)return;

  refreshTimer=setTimeout(()=>{
    refreshTimer=null;

    refresh().catch(e=>{
      err.textContent=e.message;
    });

  },150);
}

async function action(f){
  if(busy || boardInteracting)return;

  busy=true;

  try{
    await run(f);
  }finally{
    busy=false;
  }
}

// ========================================
// ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ
// ========================================

const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({
  '&':'&amp;',
  '<':'&lt;',
  '>':'&gt;',
  '"':'&quot;',
  "'":'&#39;'
}[c]));

const master=()=>campaign?.owner===user?.id;

const check=r=>{
  if(r.error)throw Error(r.error.message);
  return r.data;
};

const run=async f=>{
  try{
    err.textContent='';
    await f();
  }catch(e){
    err.textContent=e.message;
  }
};

const button=(t,a)=>
  `<button type="button" data-a="${a}">${t}</button>`;

// ========================================
// АВТОРИЗАЦИЯ
// ========================================

async function start(){

  user=(await db.auth.getSession()).data.session?.user;

  if(!user){

    app.innerHTML=`
      <form id="auth">

        <h2>Вход в кампанию</h2>

        <input
          name="email"
          type="email"
          placeholder="Email"
          required>

        <input
          name="password"
          type="password"
          minlength="8"
          placeholder="Пароль (от 8 символов)"
          required>

        <button name="mode" value="login">
          Войти
        </button>

        <button name="mode" value="signup">
          Регистрация
        </button>

      </form>`;

    return;
  }

  await lobby();
}

// ========================================
// СПИСОК КАМПАНИЙ
// ========================================

async function lobby(){

  await closeChannel();

  status.textContent=user.email;

  const cs=check(
    await db.from('campaigns').select('*')
  );

  app.innerHTML=`

    ${button('Выйти','logout')}

    <button
      type="button"
      data-a="delete-account"
      style="color:#ffaaa0;border-color:#98584c">
      Удалить аккаунт
    </button>

    <h2>Мои кампании</h2>

    ${cs.map(c=>`

      <div style="
        display:flex;
        align-items:center;
        gap:8px;
        margin:8px 0">

        ${button(esc(c.name),'open:'+c.id)}

        ${c.owner===user.id?`

          <button
            type="button"
            style="color:#ffaaa0;border-color:#98584c"
            data-a="delete-campaign:${c.id}">
            Удалить
          </button>

        `:''}

      </div>

    `).join('')}

    <form id="create">

      <input
        name="name"
        required
        placeholder="Название кампании">

      <button>Создать кампанию</button>

    </form>

    <form id="join">

      <input
        name="code"
        required
        placeholder="Код приглашения">

      <button>Присоединиться</button>

    </form>`;
}

// ========================================
// ОТКРЫТИЕ КАМПАНИИ
// ========================================


function applyRealtime(table, payload) {

  if (!campaign) return;

  // При полной загрузке выполняем контрольную
  // синхронизацию, чтобы не потерять изменения.
  if (refreshFlight) {
    refreshAgain = true;
    return;
  }

  const cache = table === 'secrets'
    ? secrets
    : rows;

  const type = payload.eventType;

  if (type === 'DELETE') {

    const id = payload.old?.id;

    if (!id) {
      scheduleRefresh();
      return;
    }

    const index = cache.findIndex(
      item => item.id === id
    );

    if (index === -1) return;

    cache.splice(index, 1);

  } else {

    const record = payload.new;

    if (!record?.id) {
      scheduleRefresh();
      return;
    }

    if (record.campaign !== campaign.id) {
      return;
    }

    if(table==='entries' && record.hidden && !master()){
      const i=cache.findIndex(r=>r.id===record.id);
      if(i>=0)cache.splice(i,1);
      paint();return;
    }

    if (table === 'secrets' && !master()) {
      return;
    }

    const index = cache.findIndex(
      item => item.id === record.id
    );

    if (index === -1) {
      cache.push(record);
    } else {
      cache[index] = record;
    }

    cache.sort((a, b) =>
      String(a.created_at).localeCompare(
        String(b.created_at)
      )
    );
  }

  // Не прерываем редактирование и перетаскивание.
  if (editing || boardInteracting) return;

  paint();
}


async function open(id){

  await closeChannel();

  const g=generation;

  campaign=check(
    await db.from('campaigns')
      .select('*')
      .eq('id',id)
      .single()
  );

  const ch=db.channel(
    'campaign-'+id+'-'+g
  );

  channel=ch;

  const current=()=>
    generation===g && channel===ch;

  
  function subscribeTable(table) {
  
    for (const event of ['INSERT', 'UPDATE']) {
  
      ch.on('postgres_changes', {
        event,
        schema: 'public',
        table,
        filter: 'campaign=eq.' + id
  
      }, payload => {
  
        if (!current()) return;
  
        applyRealtime(table, payload);
  
      });
    }
  
    ch.on('postgres_changes', {
      event: 'DELETE',
      schema: 'public',
      table
  
    }, payload => {
  
      if (!current()) return;
  
      applyRealtime(table, payload);
  
    });
  }


  subscribeTable('entries');

  if(master()){
    subscribeTable('secrets');
  }

  ch.subscribe(state=>{

    if(!current())return;

    status.textContent=
      campaign.name+' · '+
      (master()?'Мастер':'Игрок')+' · '+
      (state==='SUBSCRIBED'?'Онлайн':state);

    if(state==='SUBSCRIBED'){
      scheduleRefresh();
    }

  });

  await refresh();
}

// ========================================
// ОПТИМИЗИРОВАННАЯ ЗАГРУЗКА ДАННЫХ
// ========================================

async function refresh(){

  if(!campaign)return;

  if(refreshFlight){

    refreshAgain=true;

    return refreshFlight;
  }

  const g=generation;
  const c=campaign.id;

  const job=(async()=>{

    do{

      refreshAgain=false;

      const [a,b]=await Promise.all([

        db.from('entries')
          .select('*')
          .eq('campaign',c)
          .order('created_at'),

        master()
          ? db.from('secrets')
              .select('*')
              .eq('campaign',c)
          : Promise.resolve({data:[]})

      ]);

      if(g!==generation)return;

      rows=check(a);
      secrets=check(b);

      if(!editing && !boardInteracting){
        paint();
      }

    }while(refreshAgain && g===generation);

  })();

  refreshFlight=job;

  try{

    await job;

  }finally{

    if(refreshFlight===job){
      refreshFlight=null;
    }

  }
}

// Обновление после восстановления сети.

window.addEventListener(
  'online',
  scheduleRefresh
);

document.addEventListener(
  'visibilitychange',
  ()=>{

    if(document.visibilityState==='visible'){
      scheduleRefresh();
    }

  }
);

// ========================================
// ОТОБРАЖЕНИЕ КАМПАНИИ
// ========================================

function render(){
  const previousScroll=document.querySelector('#board-scroll');
  const scrollX=previousScroll?.scrollLeft||0, scrollY=previousScroll?.scrollTop||0;
  syncBoard=null;

  if(!campaign)return;

  const all=[...rows,...secrets];

  app.innerHTML=`

    ${button('Кампаниям','lobby')}

    ${master()?`

      <p>

        Код приглашения:

        <code>${campaign.code}</code>

        ${button('Копировать','copy')}

      </p>

    `:''}

    <nav>

      ${button('Журнал','tab:quest')}

      ${button('Детективная доска','tab:note')}

      ${button('Газета','tab:news')}

    </nav>

    ${(master()||tab==='note')
      ?button('+ Создать','new')
      :''}

    ${tab==='note'
      ?button(
        link?'Отменить связь':'Соединить',
        'link'
      )
      :''}

    <div id="editor"></div>

    ${tab==='note'?`

      <p>
        Перетаскивайте карточки за заголовок,
        изменяйте их размеры
        или соединяйте попарно.
      </p>

      <div class="zoom-tools"><button type="button" data-zoom="out">−</button><button type="button" data-zoom="reset">100%</button><button type="button" data-zoom="in">+</button></div>
      <div id="board-scroll"><div id="board-stage"><div id="board">

        <svg
          id="lines"
          style="
            position:absolute;
            width:100%;
            height:100%;
            pointer-events:none">
        </svg>

        ${rows.filter(x=>x.kind==='note').map(cardMarkup).join('')}

      </div></div></div>

    `:all.filter(x=>x.kind===tab).map(x=>`

      <article class="${tab==='news'?'paper':''}">

        <small>

          ${secrets.includes(x)
            ?'СЕКРЕТ МАСТЕРА · '
            :''}

          ${esc(x.meta.status||x.meta.issue||'')}

        </small>

        <h2>${esc(x.title)}</h2>

        <p style="white-space:pre-wrap">
          ${esc(x.body)}
        </p>

        ${esc(x.meta.reward||'')}

        ${!secrets.includes(x)
          ?button('На доску','pin:'+x.id)
          :''}

        ${master()

          ?button('Изменить','edit:'+x.id)+

           button('Удалить','delete:'+x.id)+

           (secrets.includes(x)
             ?button('Опубликовать','publish:'+x.id)
             :'')

          :''}

      </article>

    `).join('')}

  `;

  if(tab==='note'){
    board();
    const viewport=document.querySelector('#board-scroll');
    viewport.scrollLeft=scrollX; viewport.scrollTop=scrollY;
  }
}

// ========================================
// РЕДАКТОР МАТЕРИАЛОВ
// ========================================

function editor(x={}){

  editing=x;

  document.querySelector('#editor').innerHTML=`

    <form id="entry">

      <input
        name="title"
        required
        placeholder="Название"
        value="${esc(x.title)}">

      <textarea
        name="body"
        placeholder="Описание">${esc(x.body)}</textarea>

      ${tab==='quest'?`

        <select name="status">

          ${[
            'Активно',
            'Завершено',
            'Провалено'
          ].map(s=>`

            <option
              ${x.meta?.status===s?'selected':''}>
              ${s}
            </option>

          `).join('')}

        </select>

        <input
          name="reward"
          placeholder="Награда"
          value="${esc(x.meta?.reward)}">

      `:tab==='news'?`

        <input
          name="issue"
          placeholder="Выпуск"
          value="${esc(x.meta?.issue||'1')}">

      `:''}

      ${master()&&!x.id&&tab!=='note'?`

        <label>

          <input
            style="width:auto"
            type="checkbox"
            name="secret">

          Секрет мастера

        </label>

      `:''}

      <button>Сохранить</button>

      ${button('Отмена','cancel')}

    </form>`;
}

// ========================================
// ОБРАБОТКА ФОРМ
// ========================================

app.addEventListener('submit',e=>{

  e.preventDefault();

  action(async()=>{

    const f=new FormData(e.target);
    const id=e.target.id;

    if(id==='auth'){

      const args={
        email:f.get('email'),
        password:f.get('password')
      };

      const r=check(await(

        e.submitter?.value==='signup'

          ?db.auth.signUp({

            ...args,

            options:{

              emailRedirectTo:new window.URL(
                "./",
                window.location.href
              ).href

            }

          })

          :db.auth.signInWithPassword(args)

      ));

      if(!r.session){

        status.textContent=
          'Подтвердите почту и войдите.';

        return;
      }

      await start();
    }

    if(id==='create'||id==='join'){

      const c=check(await db.rpc(

        id==='create'
          ?'create_campaign'
          :'join_campaign',

        id==='create'
          ?{n:f.get('name')}
          :{invite:f.get('code')}

      ));

      await open(c);
    }

    if(id==='entry'){

      const x=editing;

      const table=

        f.has('secret')||
        secrets.some(s=>s.id===x.id)

          ?'secrets'
          :'entries';

      const latest=[...rows,...secrets].find(r=>r.id===x.id);
      if(x.id&&!latest)throw Error('Запись была удалена');
      const meta={...(latest||x).meta};

      for(const k of [
        'status',
        'reward',
        'issue'
      ]){

        if(f.has(k)){
          meta[k]=f.get(k);
        }

      }

      if(tab==='note'&&!x.id){

        Object.assign(meta,{
          x:20,
          y:20,
          w:180,
          h:140
        });

      }

      const obj={

        campaign:campaign.id,
        kind:tab,
        title:f.get('title'),
        body:f.get('body'),
        meta

      };

      check(await(

        x.id

          ?db.from(table)
              .update(obj)
              .eq('id',x.id)

          :db.from(table)
              .insert(obj)

      ));

      editing=null;
      document.querySelector('#editor').innerHTML='';

      await refresh();
    }

  });

});

// ========================================
// ОБРАБОТКА КНОПОК
// ========================================

app.addEventListener('click',e=>{

  const b=e.target.closest('[data-a]');

  if(!b)return;

  action(async()=>{

    const [a,id]=b.dataset.a.split(':');

    const x=[...rows,...secrets]
      .find(r=>r.id===id);

    // Выход из аккаунта.

    if(a==='logout'){

      await closeChannel();

      check(await db.auth.signOut());

      location.reload();

      return;
    }

    // Удаление аккаунта.

    if(a==='delete-account'){

      const confirmation=prompt(

        'ВНИМАНИЕ!\n\n'+

        'Учётная запись будет удалена навсегда.\n'+

        'Ты потеряешь доступ ко всем кампаниям.\n\n'+

        'Для подтверждения введи УДАЛИТЬ'

      );

      if(confirmation!=='УДАЛИТЬ')return;

      b.disabled=true;

      try{

        check(
          await db.rpc('delete_my_account')
        );

        await closeChannel();

        await db.auth.signOut({
          scope:'local'
        });

        user=null;
        campaign=null;
        rows=[];
        secrets=[];

        alert(
          'Учётная запись успешно удалена.'
        );

        location.reload();

      }finally{

        b.disabled=false;

      }

      return;
    }

    // Возвращение к кампаниям.

    if(a==='lobby')await lobby();

    // Открытие кампании.

    if(a==='open')await open(id);

    // Удаление кампании.

    if(a==='delete-campaign'){

      if(!confirm(

        'Удалить эту кампанию навсегда? '+

        'Все задания, газеты, улики и секреты '+

        'будут удалены.'

      ))return;

      b.disabled=true;

      try{

        check(await db.rpc(
          'delete_campaign',
          {c:id}
        ));

        await lobby();

      }finally{

        b.disabled=false;

      }
    }

    // Копирование приглашения.

    if(a==='copy'){

      await navigator.clipboard.writeText(
        campaign.code
      );

    }

    // Переключение вкладок.

    if(a==='tab'){

      tab=id;
      editing=null;

      render();

    }

    // Создание материала.

    if(a==='new')editor();

    // Редактирование материала.

    if(a==='edit' && x)editor(x);

    // Отмена редактирования.

    if(a==='cancel'){

      editing=null;

      render();

    }

    // Режим соединения карточек.

    if(a==='link'){

      link=!link;
      selected=null;

      render();

    }

    // Удаление материала.

    if(a==='delete'){

      if(!x)return;

      if(!confirm('Удалить запись?'))return;

      check(await db.from(

        secrets.includes(x)
          ?'secrets'
          :'entries'

      ).delete().eq('id',id));

      await refresh();

    }

    // Публикация секрета мастера.

    if(a==='publish'){

      check(await db.rpc(
        'publish_secret',
        {e:id}
      ));

      await refresh();

    }

    // Перенос материала на доску.

    if(a==='pin'){

      if(!x)return;

      check(await db.from('entries').insert({

        campaign:campaign.id,
        kind:'note',
        title:x.title,
        body:x.body,

        meta:{
          x:20,
          y:20,
          w:180,
          h:140,
          source:x.id
        }

      }));

      tab='note';

      await refresh();

    }

  });

});

// ========================================
// ДЕТЕКТИВНАЯ ДОСКА
// ========================================

function cardMarkup(x){return `

          <div

            class="note ${selected===x.id?'selected':''}"

            data-id="${x.id}"

            style="
              left:${Number(x.meta.x)||0}px;
              top:${Number(x.meta.y)||0}px;
              width:${Number(x.meta.w)||180}px;
              height:${Number(x.meta.h)||140}px;
              box-sizing:border-box;
              overflow:auto;
              touch-action:auto;
            ">

            <b>${esc(x.title)}</b>

            <p>${esc(x.body)}</p>

            ${button('✎','edit:'+x.id)}

            ${button('×','delete:'+x.id)}

          </div>

        `;}

function board(){

  const b=document.querySelector('#board');
  const svg=document.querySelector('#lines');

  if(!b || !svg)return;

  b.style.position='relative';
  b.style.overflow='hidden';
  b.style.touchAction='auto';

  svg.style.inset='0';
  svg.style.pointerEvents='none';
  const viewport=document.querySelector('#board-scroll');
  const stage=document.querySelector('#board-stage');
  const reset=document.querySelector('[data-zoom="reset"]');
  let pinch=null, cancelDrag=null;
  function zoomTo(value,cx,cy,anchor){
    const rect=viewport.getBoundingClientRect();
    const px=cx-rect.left-viewport.clientLeft, py=cy-rect.top-viewport.clientTop;
    const ax=anchor?.x ?? (viewport.scrollLeft+px)/boardZoom;
    const ay=anchor?.y ?? (viewport.scrollTop+py)/boardZoom;
    boardZoom=Math.max(.35,Math.min(2.5,value));
    stage.style.width=(1000*boardZoom)+'px';
    stage.style.height=(800*boardZoom)+'px';
    b.style.transform=`scale(${boardZoom})`;
    reset.textContent=Math.round(boardZoom*100)+'%';
    viewport.scrollLeft=ax*boardZoom-px;
    viewport.scrollTop=ay*boardZoom-py;
  }
  const center=()=>{const r=viewport.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2];};
  zoomTo(boardZoom,...center());
  document.querySelectorAll('[data-zoom]').forEach(btn=>btn.onclick=()=>{
    if(boardInteracting)return;
    zoomTo(btn.dataset.zoom==='reset'?1:boardZoom*(btn.dataset.zoom==='in'?1.2:1/1.2),...center());
  });
  function geometry(t){const a=t[0],c=t[1];return {x:(a.clientX+c.clientX)/2,y:(a.clientY+c.clientY)/2,d:Math.max(1,Math.hypot(a.clientX-c.clientX,a.clientY-c.clientY))};}
  viewport.addEventListener('touchstart',e=>{
    if(e.touches.length<2)return;
    e.preventDefault();
    if(cancelDrag)cancelDrag();
    const g=geometry(e.touches),r=viewport.getBoundingClientRect();
    pinch={d:g.d,z:boardZoom,x:(viewport.scrollLeft+g.x-r.left-viewport.clientLeft)/boardZoom,y:(viewport.scrollTop+g.y-r.top-viewport.clientTop)/boardZoom};
  },{passive:false});
  viewport.addEventListener('touchmove',e=>{
    if(!pinch)return;
    e.preventDefault();
    if(e.touches.length<2)return;
    const g=geometry(e.touches);
    zoomTo(pinch.z*g.d/pinch.d,g.x,g.y,pinch);
  },{passive:false});
  for(const type of ['touchend','touchcancel'])viewport.addEventListener(type,e=>{if(e.touches.length===0)pinch=null;});


  const clamp=(v,min,max)=>

    Math.max(
      min,
      Math.min(v,Math.max(min,max))
    );

  // Отрисовка связей.

  function draw(){

    const cards=new Map(

      [...b.querySelectorAll('.note')]
        .map(el=>[el.dataset.id,el])

    );

    svg.innerHTML=rows

      .filter(x=>x.kind==='edge')

      .map(x=>{

        const a=cards.get(x.meta.a);
        const c=cards.get(x.meta.b);

        if(!a || !c)return '';

        return `

          <line

            x1="${a.offsetLeft+a.offsetWidth/2}"

            y1="${a.offsetTop+a.offsetHeight/2}"

            x2="${c.offsetLeft+c.offsetWidth/2}"

            y2="${c.offsetTop+c.offsetHeight/2}"

            stroke="#c55b46"

            stroke-width="2"

          />

        `;

      }).join('');
  }

  function position(el,x){
    // Восстановление размеров.

    el.style.width=clamp(

      Number(x.meta.w)||180,

      Math.min(120,b.clientWidth),

      b.clientWidth

    )+'px';

    el.style.height=clamp(

      Number(x.meta.h)||140,

      Math.min(140,b.clientHeight),

      b.clientHeight

    )+'px';

    // Восстановление координат.

    el.style.left=clamp(

      Number(x.meta.x)||0,

      0,

      b.clientWidth-el.offsetWidth

    )+'px';

    el.style.top=clamp(

      Number(x.meta.y)||0,

      0,

      b.clientHeight-el.offsetHeight

    )+'px';

  }

  function setup(el){

    const x=rows.find(
      r=>r.id===el.dataset.id
    );

    if(!x)return;

    Object.assign(el.style,{

      position:'absolute',
      cursor:'grab',
      userSelect:'none',
      touchAction:'auto',
      boxSizing:'border-box',
      minWidth:'0',
      minHeight:'0',
      maxWidth:'none',
      maxHeight:'none',
      overflow:'hidden',
      paddingBottom:'46px'

    });

    position(el,x);

    // Прокручиваемое содержимое.

    const content=document.createElement('div');

    content.style.height='100%';
    content.style.touchAction='pan-y';
    content.style.overflow='auto';
    content.style.overflowWrap='anywhere';

    while(el.firstChild){

      content.appendChild(el.firstChild);

    }

    const heading=content.querySelector('b');
    heading.classList.add('drag-handle');
    el.appendChild(heading);
    el.appendChild(content);
    content.style.height='calc(100% - 44px)';

    // Уголок изменения размера.

    const handle=document.createElement('div');

    handle.className='resize-handle';

    handle.textContent='◢';

    handle.title='Изменить размер';

    Object.assign(handle.style,{

      position:'absolute',
      right:'0',
      bottom:'0',
      width:'44px',
      height:'44px',
      cursor:'nwse-resize',
      background:'#bda477',
      color:'#59432b',
      textAlign:'center',
      lineHeight:'44px',
      fontSize:'17px',
      touchAction:'none',
      userSelect:'none',
      zIndex:'5'

    });

    el.appendChild(handle);

    // Начало взаимодействия.

    el.onpointerdown=e=>{

      if(e.target.closest('button'))return;

      if(!e.isPrimary || (e.pointerType==='mouse' && e.button!==0))return;

      if(boardInteracting || busy || editing || pinch)return;

      const resizing=

        e.target.closest('.resize-handle');

      if(!resizing && !e.target.closest('.drag-handle'))return;

      // Соединение карточек.

      if(link && !resizing){

        if(!selected){

          selected=x.id;

          render();

        }else if(selected!==x.id){

          action(async()=>{

            const edge=rows.find(r=>

              r.kind==='edge' &&

              [r.meta.a,r.meta.b].includes(selected) &&

              [r.meta.a,r.meta.b].includes(x.id)

            );

            check(await(

              edge

                ?db.from('entries')
                    .delete()
                    .eq('id',edge.id)

                :db.from('entries').insert({

                    campaign:campaign.id,
                    kind:'edge',

                    meta:{
                      a:selected,
                      b:x.id
                    }

                  })

            ));

            selected=null;

            await refresh();

          });

        }

        return;
      }

      e.preventDefault();

      boardInteracting=true;

      const pointer=e.pointerId;

      const startX=e.clientX;
      const startY=e.clientY;

      const oldX=el.offsetLeft;
      const oldY=el.offsetTop;

      const oldW=el.offsetWidth;
      const oldH=el.offsetHeight;

      el.style.zIndex='100';

      el.style.cursor=resizing

        ?'nwse-resize'

        :'grabbing';

      el.setPointerCapture(pointer);

      let frame=null;
      let finished=false;

      // Изменение координат или размеров.

      function applyPosition(dx,dy){

        if(resizing){

          const maxW=b.clientWidth-oldX;

          const maxH=b.clientHeight-oldY;

          el.style.width=clamp(

            oldW+dx,

            Math.min(120,maxW),

            maxW

          )+'px';

          el.style.height=clamp(

            oldH+dy,

            Math.min(140,maxH),

            maxH

          )+'px';

        }else{

          el.style.left=clamp(

            oldX+dx,

            0,

            b.clientWidth-el.offsetWidth

          )+'px';

          el.style.top=clamp(

            oldY+dy,

            0,

            b.clientHeight-el.offsetHeight

          )+'px';

        }

        draw();

      }

      // Плавное перемещение.

      function move(v){

        if(v.pointerId!==pointer)return;

        const dx=(v.clientX-startX)/boardZoom;

        const dy=(v.clientY-startY)/boardZoom;

        if(frame!==null){

          cancelAnimationFrame(frame);

        }

        frame=requestAnimationFrame(()=>{

          applyPosition(dx,dy);

          frame=null;

        });

      }

      // Завершение перемещения.

      async function finish(v){

        if(v.pointerId!==pointer)return;

        if(finished)return;

        finished=true;
        cancelDrag=null;

        if(frame!==null){

          cancelAnimationFrame(frame);

          frame=null;

        }

        if(v.type==='pointerup'){

          applyPosition(

            (v.clientX-startX)/boardZoom,

            (v.clientY-startY)/boardZoom

          );

        }

        el.removeEventListener(
          'pointermove',move
        );

        el.removeEventListener(
          'pointerup',finish
        );

        el.removeEventListener(
          'pointercancel',finish
        );

        el.removeEventListener(
          'lostpointercapture',finish
        );

        if(el.hasPointerCapture(pointer)){

          el.releasePointerCapture(pointer);

        }

        el.style.cursor='grab';

        el.style.zIndex='1';

        draw();

        const latest=rows.find(

          r=>r.id===x.id

        );
        if(!latest){boardInteracting=false;paint();return;}

        const meta={

          ...latest.meta,

          ...(resizing ? {w:el.offsetWidth,h:el.offsetHeight} : {x:el.offsetLeft,y:el.offsetTop})

        };

        try{
          if(v.type==='pointerup' && (oldX!==el.offsetLeft || oldY!==el.offsetTop || oldW!==el.offsetWidth || oldH!==el.offsetHeight)){
            const saved=check(await db.from('entries').update({meta})
              .eq('id',x.id).eq('campaign',campaign.id).select().single());
            mergeRecord('entries',saved);
            // Reconcile if an incoming event overlapped this write.
            if(refreshFlight)refreshAgain=true;
          }
        }catch(e){
          err.textContent=e.message;
          scheduleRefresh();
        }finally{
          boardInteracting=false;
          paint();
        }

      }

      cancelDrag=()=>finish({pointerId:pointer,type:'pointercancel'});
      el.addEventListener(
        'pointermove',move
      );

      el.addEventListener(
        'pointerup',finish
      );

      el.addEventListener(
        'pointercancel',finish
      );

      el.addEventListener(
        'lostpointercapture',finish
      );

    };

  }

  function reconcile(){
    const notes=rows.filter(r=>r.kind==='note');
    const existing=new Map([...b.querySelectorAll('.note')].map(el=>[el.dataset.id,el]));
    const ids=new Set(notes.map(r=>r.id));
    for(const [id,el] of existing)if(!ids.has(id))el.remove();
    if(selected && !ids.has(selected))selected=null;
    for(const x of notes){
      let el=existing.get(x.id);
      if(!el){
        b.insertAdjacentHTML('beforeend',cardMarkup(x));
        el=b.lastElementChild;
        setup(el);
      }
      el.classList.toggle('selected',selected===x.id);
      const title=el.querySelector('b'),body=el.querySelector('p');
      if(title.textContent!==String(x.title??''))title.textContent=x.title??'';
      if(body.textContent!==String(x.body??''))body.textContent=x.body??'';
      position(el,x);
    }
    draw();
  }
  b.querySelectorAll('.note').forEach(setup);
  syncBoard=reconcile;
  draw();

}

// ========================================
// ЗАПУСК ПРИЛОЖЕНИЯ
// ========================================

run(start);
