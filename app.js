
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2';
import {URL,KEY} from './config.js';

const db=createClient(URL,KEY),
app=document.querySelector('#app'),
status=document.querySelector('#status'),
err=document.querySelector('#error');

let user,campaign,rows=[],secrets=[],tab='quest',
channel,selected=null,link=false,editing=null,version=0;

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

  if(!editing&&!document.querySelector('#board')?.hasPointerCapture?.(1)){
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
            style="left:${Number(x.meta.x)||0}px;top:${Number(x.meta.y)||0}px">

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
      location.reload()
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
  let b=document.querySelector('#board'),
  svg=document.querySelector('#lines');

  function draw(){
    svg.innerHTML=rows.filter(x=>x.kind==='edge').map(x=>{

      let a=b.querySelector(`[data-id="${x.meta.a}"]`),
      c=b.querySelector(`[data-id="${x.meta.b}"]`);

      return a&&c?`
        <line
          x1="${a.offsetLeft+75}"
          y1="${a.offsetTop+8}"
          x2="${c.offsetLeft+75}"
          y2="${c.offsetTop+8}"
          stroke="#c55b46"
          stroke-width="2"/>
      `:''
    }).join('')
  }

  b.querySelectorAll('.note').forEach(el=>{

    let x=rows.find(r=>r.id===el.dataset.id);

    el.onpointerdown=e=>{

      if(e.target.closest('button'))return;

      if(link){

        if(!selected){
          selected=x.id;
          render()
        }else if(selected!==x.id){

          run(async()=>{

            let edge=rows.find(r=>
              r.kind==='edge'&&
              [r.meta.a,r.meta.b].includes(selected)&&
              [r.meta.a,r.meta.b].includes(x.id)
            );

            check(await(
              edge?
                db.from('entries').delete().eq('id',edge.id):

                db.from('entries').insert({
                  campaign:campaign.id,
                  kind:'edge',
                  meta:{
                    a:selected,
                    b:x.id
                  }
                })
            ));

            selected=null;
            await refresh()
          })
        }

        return
      }

      let sx=e.clientX,
      sy=e.clientY,
      ox=el.offsetLeft,
      oy=el.offsetTop;

      el.setPointerCapture(e.pointerId);

      el.onpointermove=v=>{

        el.style.left=Math.max(
          0,
          Math.min(
            b.clientWidth-el.offsetWidth,
            ox+v.clientX-sx
          )
        )+'px';

        el.style.top=Math.max(
          0,
          Math.min(
            b.clientHeight-el.offsetHeight,
            oy+v.clientY-sy
          )
        )+'px';

        draw()
      };

      el.onpointerup=()=>{

        el.onpointermove=null;

        run(async()=>{

          check(await db.from('entries').update({
            meta:{
              ...x.meta,
              x:el.offsetLeft,
              y:el.offsetTop
            }
          }).eq('id',x.id));

          await refresh()
        })
      }
    }
  });

  draw()
}

run(start);
