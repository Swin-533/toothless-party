
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {URL,KEY} from './config.js';

const db=createClient(URL,KEY),
app=document.querySelector('#app'),
status=document.querySelector('#status'),
err=document.querySelector('#error');

let user,campaign,rows=[],secrets=[],tab='quest',
channel,selected=null,link=false,editing=null,version=0;

let boardInteracting=false;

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
  return r.data
};

const run=async f=>{
  try{
    err.textContent='';
    await f()
  }catch(e){
    err.textContent=e.message
  }
};

const button=(t,a)=>`<button type="button" data-a="${a}">${t}</button>`;

async function start(){
  user=(await db.auth.getSession()).data.session?.user;

  if(!user){
    app.innerHTML=`
      <form id="auth">
        <h2>Вход в кампанию</h2>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" minlength="8" placeholder="Пароль (от 8 символов)" required>
        <button name="mode" value="login">Войти</button>
        <button name="mode" value="signup">Регистрация</button>
      </form>`;
    return
  }

  await lobby()
}

async function lobby(){
  if(channel)await db.removeChannel(channel);
  campaign=null;
  status.textContent=user.email;

  let cs=check(await db.from('campaigns').select('*'));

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
      <div style="display:flex;align-items:center;gap:8px;margin:8px 0">
        ${button(esc(c.name),'open:'+c.id)}

        ${c.owner===user.id?`
          <button type="button"
            style="color:#ffaaa0;border-color:#98584c"
            data-a="delete-campaign:${c.id}">
            Удалить
          </button>
        `:''}
      </div>
    `).join('')}

    <form id="create">
      <input name="name" required placeholder="Название кампании">
      <button>Создать кампанию</button>
    </form>

    <form id="join">
      <input name="code" required placeholder="Код приглашения">
      <button>Присоединиться</button>
    </form>`
}

async function open(id){
  if(channel)await db.removeChannel(channel);

  campaign=check(
    await db.from('campaigns')
      .select('*')
      .eq('id',id)
      .single()
  );

  editing=null;

  channel=db.channel('campaign-'+id)
    .on('postgres_changes',{
      event:'*',
      schema:'public',
      table:'entries'
    },()=>run(refresh));

  if(master()){
    channel.on('postgres_changes',{
      event:'*',
      schema:'public',
      table:'secrets'
    },()=>run(refresh))
  }

  channel.subscribe(s=>{
    if(!campaign)return;

    status.textContent=campaign.name+' · '+
      (master()?'Мастер':'Игрок')+' · '+
      (s==='SUBSCRIBED'?'Онлайн':s);

    if(s==='SUBSCRIBED')run(refresh)
  });

  await refresh()
}

async function refresh(){
  if(!campaign)return;

  let v=++version,c=campaign.id;

  let a=check(
    await db.from('entries')
      .select('*')
      .eq('campaign',c)
      .order('created_at')
  );

  let b=master()?check(
    await db.from('secrets')
      .select('*')
      .eq('campaign',c)
  ):[];

  if(v!==version||campaign?.id!==c)return;

  rows=a;
  secrets=b;

  if(!editing && !boardInteracting){
    render()
  }
}

function render(){
  let all=[...rows,...secrets];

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

    ${(master()||tab==='note')?button('+ Создать','new'):''}

    ${tab==='note'?
      button(link?'Отменить связь':'Соединить','link')
    :''}

    <div id="editor"></div>

    ${tab==='note'?`
      <p>Перетаскивайте карточки или соединяйте их попарно.</p>

      <div id="board">
        <svg id="lines"
          style="position:absolute;width:100%;height:100%;pointer-events:none">
        </svg>

        ${rows.filter(x=>x.kind==='note').map(x=>`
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
              touch-action:none;
            ">

            <b>${esc(x.title)}</b>
            <p>${esc(x.body)}</p>

            ${button('✎','edit:'+x.id)}
            ${button('×','delete:'+x.id)}
          </div>
        `).join('')}
      </div>
    `:all.filter(x=>x.kind===tab).map(x=>`
      <article class="${tab==='news'?'paper':''}">

        <small>
          ${secrets.includes(x)?'СЕКРЕТ МАСТЕРА · ':''}
          ${esc(x.meta.status||x.meta.issue||'')}
        </small>

        <h2>${esc(x.title)}</h2>
        <p style="white-space:pre-wrap">${esc(x.body)}</p>

        ${esc(x.meta.reward||'')}

        ${!secrets.includes(x)?
          button('На доску','pin:'+x.id)
        :''}

        ${master()?
          button('Изменить','edit:'+x.id)+
          button('Удалить','delete:'+x.id)+
          (secrets.includes(x)?
            button('Опубликовать','publish:'+x.id)
          :'')
        :''}
      </article>
    `).join('')}
  `;

  if(tab==='note')board()
}

function editor(x={}){
  editing=x;

  document.querySelector('#editor').innerHTML=`
    <form id="entry">

      <input name="title" required
        placeholder="Название"
        value="${esc(x.title)}">

      <textarea name="body"
        placeholder="Описание">${esc(x.body)}</textarea>

      ${tab==='quest'?`
        <select name="status">
          ${['Активно','Завершено','Провалено'].map(s=>`
            <option ${x.meta?.status===s?'selected':''}>
              ${s}
            </option>
          `).join('')}
        </select>

        <input name="reward"
          placeholder="Награда"
          value="${esc(x.meta?.reward)}">

      `:tab==='news'?`
        <input name="issue"
          placeholder="Выпуск"
          value="${esc(x.meta?.issue||'1')}">
      `:''}

      ${master()&&!x.id&&tab!=='note'?`
        <label>
          <input style="width:auto" type="checkbox" name="secret">
          Секрет мастера
        </label>
      `:''}

      <button>Сохранить</button>
      ${button('Отмена','cancel')}

    </form>`
}

app.addEventListener('submit',e=>{
  e.preventDefault();

  run(async()=>{
    let f=new FormData(e.target),
    id=e.target.id;

    if(id==='auth'){
      let args={
        email:f.get('email'),
        password:f.get('password')
      };

      let r=check(await (
        e.submitter.value==='signup'?

        db.auth.signUp({
          ...args,
          options:{
            emailRedirectTo:new window.URL(
              "./",window.location.href
            ).href
          }
        }):

        db.auth.signInWithPassword(args)
      ));

      if(!r.session){
        status.textContent='Подтвердите почту и войдите.';
        return
      }

      await start()
    }

    if(id==='create'||id==='join'){
      let c=check(await db.rpc(
        id==='create'?'create_campaign':'join_campaign',
        id==='create'?
          {n:f.get('name')}:
          {invite:f.get('code')}
      ));

      await open(c)
    }

    if(id==='entry'){
      let x=editing;

      let table=
        f.has('secret')||
        secrets.some(s=>s.id===x.id)?
        'secrets':'entries';

      let meta={...x.meta};

      for(let k of ['status','reward','issue']){
        if(f.has(k))meta[k]=f.get(k)
      }

      if(tab==='note'&&!x.id){
        Object.assign(meta,{x:20,y:20})
      }

      let obj={
        campaign:campaign.id,
        kind:tab,
        title:f.get('title'),
        body:f.get('body'),
        meta
      };

      check(await (
        x.id?
          db.from(table).update(obj).eq('id',x.id):
          db.from(table).insert(obj)
      ));

      editing=null;
      await refresh()
    }
  })
});

app.addEventListener('click',e=>{
  let b=e.target.closest('[data-a]');
  if(!b)return;

  run(async()=>{
    let [a,id]=b.dataset.a.split(':');

    let x=[...rows,...secrets].find(r=>r.id===id);

    
    if(a==='logout'){
        check(await db.auth.signOut());
        location.reload();
    }
    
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
    
            check(await db.rpc('delete_my_account'));
    
            if(channel){
                await db.removeChannel(channel);
                channel=null;
            }
    
            await db.auth.signOut({
                scope:'local'
            });
    
            user=null;
            campaign=null;
            rows=[];
            secrets=[];
    
            alert('Учётная запись успешно удалена.');
    
            location.reload();
    
        }finally{
    
            b.disabled=false;
    
        }
    
        return;
    }

    if(a==='lobby')await lobby();

    if(a==='open')await open(id);

    if(a==='delete-campaign'){

      if(!confirm(
        'Удалить эту кампанию навсегда? Все задания, газеты, улики и секреты будут удалены.'
      ))return;

      b.disabled=true;

      try{
        check(await db.rpc(
          'delete_campaign',
          {c:id}
        ));

        await lobby()

      }finally{
        b.disabled=false
      }
    }

    if(a==='copy'){
      await navigator.clipboard.writeText(campaign.code)
    }

    if(a==='tab'){
      tab=id;
      editing=null;
      render()
    }

    if(a==='new')editor();

    if(a==='edit')editor(x);

    if(a==='cancel'){
      editing=null;
      render()
    }

    if(a==='link'){
      link=!link;
      selected=null;
      render()
    }

    if(a==='delete'){
      if(!confirm('Удалить запись?'))return;

      check(await db.from(
        secrets.includes(x)?'secrets':'entries'
      ).delete().eq('id',id));

      await refresh()
    }

    if(a==='publish'){
      check(await db.rpc('publish_secret',{e:id}));
      await refresh()
    }

    if(a==='pin'){
      check(await db.from('entries').insert({
        campaign:campaign.id,
        kind:'note',
        title:x.title,
        body:x.body,
        meta:{
          x:20,
          y:20,
          source:x.id
        }
      }));

      tab='note';
      await refresh()
    }
  })
});


function board(){

  const b=document.querySelector('#board');
  const svg=document.querySelector('#lines');

  if(!b || !svg)return;

  b.style.position='relative';
  b.style.overflow='hidden';
  b.style.touchAction='none';

  svg.style.inset='0';
  svg.style.pointerEvents='none';

  const clamp=(v,min,max)=>
    Math.max(min,Math.min(v,Math.max(min,max)));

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

  b.querySelectorAll('.note').forEach(el=>{

    const x=rows.find(
      r=>r.id===el.dataset.id
    );

    if(!x)return;

    el.style.position='absolute';
    el.style.cursor='grab';
    el.style.userSelect='none';
    el.style.touchAction='none';
    el.style.boxSizing='border-box';
    el.style.minWidth='0';
    el.style.minHeight='0';
    el.style.maxWidth='none';
    el.style.maxHeight='none';
    el.style.overflow='hidden';
    el.style.paddingBottom='26px';

    // Восстанавливаем сохранённые размеры.

    el.style.width=clamp(
      Number(x.meta.w)||180,
      Math.min(120,b.clientWidth),
      b.clientWidth
    )+'px';

    el.style.height=clamp(
      Number(x.meta.h)||140,
      Math.min(90,b.clientHeight),
      b.clientHeight
    )+'px';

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

    // Прокручиваемое содержимое карточки.

    const content=document.createElement('div');

    content.style.height='100%';
    content.style.overflow='auto';
    content.style.overflowWrap='anywhere';

    while(el.firstChild){
      content.appendChild(el.firstChild);
    }

    el.appendChild(content);

    // Создаём уголок изменения размера.

    const handle=document.createElement('div');

    handle.className='resize-handle';
    handle.textContent='◢';
    handle.title='Изменить размер';

    Object.assign(handle.style,{
      position:'absolute',
      right:'0',
      bottom:'0',
      width:'24px',
      height:'24px',
      cursor:'nwse-resize',
      background:'#bda477',
      color:'#59432b',
      textAlign:'center',
      lineHeight:'24px',
      fontSize:'17px',
      touchAction:'none',
      userSelect:'none',
      zIndex:'5'
    });

    el.appendChild(handle);

    el.onpointerdown=e=>{

      if(e.target.closest('button'))return;
      if(e.button!==0)return;
      if(boardInteracting)return;

      const resizing=
        e.target.closest('.resize-handle');

      // Режим соединения карточек.

      if(link && !resizing){

        if(!selected){

          selected=x.id;
          render();

        }else if(selected!==x.id){

          run(async()=>{

            const edge=rows.find(r=>
              r.kind==='edge' &&
              [r.meta.a,r.meta.b].includes(selected) &&
              [r.meta.a,r.meta.b].includes(x.id)
            );

            check(await(
              edge
                ? db.from('entries')
                    .delete()
                    .eq('id',edge.id)
                : db.from('entries').insert({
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

      function move(v){

        if(v.pointerId!==pointer)return;

        const dx=v.clientX-startX;
        const dy=v.clientY-startY;

        if(frame!==null){
          cancelAnimationFrame(frame);
        }

        frame=requestAnimationFrame(()=>{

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
              Math.min(90,maxH),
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

          frame=null;

        });
      }

      async function finish(v){

        if(v.pointerId!==pointer)return;
        if(finished)return;

        finished=true;

        if(frame!==null){
          cancelAnimationFrame(frame);
          frame=null;
        }

        // Учитываем последнюю позицию указателя.

        if(v.type==='pointerup'){

          const dx=v.clientX-startX;
          const dy=v.clientY-startY;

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
              Math.min(90,maxH),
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
        )||x;

        const meta={
          ...latest.meta,
          x:el.offsetLeft,
          y:el.offsetTop,
          w:el.offsetWidth,
          h:el.offsetHeight
        };

        try{

          await run(async()=>{

            check(
              await db.from('entries')
                .update({meta})
                .eq('id',x.id)
            );

          });

        }finally{

          boardInteracting=false;

          await run(refresh);

        }
      }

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

  });

  draw();
}


run(start);
