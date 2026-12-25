let token=localStorage.getItem('kb_token');
let user=null;
try { user=JSON.parse(localStorage.getItem('kb_user')||'null'); } catch { localStorage.removeItem('kb_user'); }
if(!user){token=null;localStorage.removeItem('kb_token')}
let lastSeq=0,ws,signup=false,matches=[],selected,recentInnings=null,recentBalls=[],inningsSummaries=[];
const $=s=>document.querySelector(s),esc=v=>{const e=document.createElement('div');e.textContent=v;return e.innerHTML};const api=async(u,o={})=>{const r=await fetch(u,{...o,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{}),...(o.headers||{})}}),b=await r.json();if(!r.ok)throw Error(b.error||'Something went wrong');return b};
function renderAuthButton(){
  $('#loginButton').textContent=user?.name?`${user.name} · Logout`:'Sign in';
  $('#loginButton').title=user?.name?'Click to log out':'Sign in';
}
renderAuthButton();
function renderRecent(){
  const container=$('#recentBalls');
  container.innerHTML=recentBalls.length?recentBalls.map(ball=>{
    const value=ball.wicket?'W':ball.extraType==='wide'?'WD':ball.extraType==='no-ball'?'NB':String(ball.runs);
    const label=ball.wicket?'Wicket':ball.extraType==='wide'?'Wide':ball.extraType==='no-ball'?'No ball':`${ball.runs} ${ball.runs===1?'run':'runs'}`;
    return `<span class="recent-ball${ball.wicket?' wicket':''}" role="listitem" aria-label="${label}" title="${label}">${value}</span>`;
  }).join(''):'<span class="recent-empty">—</span>';
}
function addRecentBall(ball){
  const innings=ball.innings||1;
  if(recentInnings!==innings){recentInnings=innings;recentBalls=[]}
  recentBalls.push(ball);
  if(recentBalls.length>6)recentBalls.shift();
  renderRecent();
}
function renderInningsSummaries(){
  const panel=$('#inningsSummaryPanel');
  const summaries=inningsSummaries.filter(summary=>summary.status!=='pending');
  panel.hidden=inningsSummaries.length===0;
  $('#inningsSummaryList').innerHTML=inningsSummaries.map(summary=>`<article><h3>Innings ${summary.innings}</h3>${summary.status==='complete'?`<ol>${summary.highlights.map(highlight=>`<li>${esc(highlight)}</li>`).join('')}</ol>`:`<p>${summary.status==='pending'?'Preparing three highlights...':esc(summary.error||'Summary unavailable.')}</p>`}</article>`).join('');
}
function updateInningsSummary(summary){
  const index=inningsSummaries.findIndex(item=>item.innings===summary.innings);
  if(index<0)inningsSummaries.push(summary);else inningsSummaries[index]=summary;
  inningsSummaries.sort((a,b)=>a.innings-b.innings);
  renderInningsSummaries();
}
function status(t,e=false){$('#appStatus').hidden=!t;$('#appStatus').textContent=t;$('#appStatus').classList.toggle('error',e)}function score(s){$('#runs').textContent=s.runs;$('#wickets').textContent=s.wickets;$('#overs').textContent=`${s.overs} OVERS`;$('#rr').textContent=Number(s.runRate||0).toFixed(2)}function batters(b){if(!b)return;$('#striker').childNodes[0].textContent=`${b.striker} `;$('#nonStriker').childNodes[0].textContent=`${b.nonStriker} `;$('#strikerStats').textContent=`${b.strikerRuns} (${b.strikerBalls})`;$('#nonStrikerStats').textContent=`${b.nonStrikerRuns} (${b.nonStrikerBalls})`}
function renderMatches(f='ALL'){$('#matchCards').innerHTML=matches.filter(m=>f==='ALL'||m.status===f).map(m=>`<a class="match-card ${m.status.toLowerCase()}" href="#match/${m.id}"><div><span>${m.status}</span><em>${m.format||'T20'}</em></div><h3>${m.title}</h3><p>${m.status==='UPCOMING'?m.startTime:m.result||`${m.score.runs}/${m.score.wickets} (${m.score.overs})`}</p><small>${m.venue}</small></a>`).join('')}
function renderBoard(rows){$('#leaderboard').innerHTML=rows.length?rows.map(r=>`<li>${r.rank}. ${esc(r.user.name)} <b>${r.points}</b></li>`).join(''):'<li class="empty">Be the first predictor.</li>'}function message(m,announce=true){const e=document.createElement('p');e.className='message';e.innerHTML=`<b>${esc(m.name)}</b>${esc(m.text)}`;const messages=$('#messages');messages.querySelector('.empty')?.remove();messages.append(e);messages.scrollTop=messages.scrollHeight;if(announce)$('#chatStatus').textContent=`${m.name}: ${m.text}`}
function updateCommentary(seq,line){const target=$(`#feed article[data-seq="${seq}"] .delivery-commentary`);if(target)target.textContent=line}
function delivery(b,prepend=true){if(b.seq<=lastSeq)return;lastSeq=b.seq;score(b.score);batters(b.batters);addRecentBall(b);const x=b.wicket?'W':b.extraType==='wide'?'WD':b.extraType==='no-ball'?'NB':b.runs,e=document.createElement('article');e.dataset.seq=b.seq;e.className=`delivery ${b.wicket?'wicket':''}`;e.innerHTML=`<span class="over">${b.over}.${b.ball}</span><span class="result" aria-hidden="true">${x}</span><p><b>${esc(b.bowler)} to ${esc(b.batter)}</b><br><span class="delivery-commentary">${esc(b.commentary)}</span></p>`;const f=$('#feed');f.querySelector('.empty')?.remove();prepend?f.prepend(e):f.append(e);$('#lastBall').textContent=x;$('#ballCount').textContent=`${b.seq} deliveries received`;if(prepend)$('#liveAnnouncement').textContent=`${b.over}.${b.ball}: ${b.commentary}`}
function renderDetails(){
  const s=selected.score,c=selected.scorecard;
  $('#scorecardMeta').textContent=`${selected.batting} ${s.runs}/${s.wickets} (${s.overs})`;
  if(c){
    $('#battingTable').innerHTML=`<div class="table-scroll"><table class="score-table"><caption class="visually-hidden">Batting scorecard</caption><thead><tr><th scope="col">Batter / dismissal</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead><tbody>${c.batting.map(b=>`<tr><th scope="row">${esc(b.name)}<small>${esc(b.dismissal||'not out')}</small></th><td>${b.runs}</td><td>${b.balls}</td><td>${b.fours}</td><td>${b.sixes}</td><td>${b.strikeRate}</td></tr>`).join('')}</tbody><tfoot><tr><th scope="row">Extras</th><td>${c.extras}</td><td colspan="4"></td></tr><tr><th scope="row">Total</th><td>${s.runs}/${s.wickets}</td><td>${s.overs}</td><td></td><td></td><td>RR ${s.runRate}</td></tr></tfoot></table></div><p class="did-not"><b>Did not bat:</b> ${c.didNotBat.map(esc).join(', ')||'—'}</p>`;
    $('#bowlingTable').innerHTML=`<div class="table-scroll"><table class="score-table"><caption class="visually-hidden">Bowling scorecard</caption><thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">NB</th><th scope="col">WD</th><th scope="col">ECO</th></tr></thead><tbody>${c.bowling.map(b=>`<tr><th scope="row">${esc(b.name)}</th><td>${b.overs}</td><td>${b.runs}</td><td>${b.wickets}</td><td>${b.noBalls}</td><td>${b.wides}</td><td>${b.economy}</td></tr>`).join('')}</tbody></table></div>`;
  }else{
    $('#battingTable').innerHTML='<p class="empty">Full player scorecard is available for the live demo match.</p>';
    $('#bowlingTable').innerHTML='';
  }
  const scale=[35,65,100].map(percent=>({percent,runs:Math.round(s.runs*percent/100)}));
  $('#chartBars').innerHTML=scale.map(item=>`<div><i style="height:${Math.max(18,Math.round(item.percent*1.2))}px"></i><b>${item.runs}</b></div>`).join('');
  $('#chartLabels').innerHTML=scale.map(item=>`<span>${item.percent}%</span>`).join('');
  $('#chartData').innerHTML=scale.map(item=>`<li>${item.percent}% of current score: ${item.runs} runs</li>`).join('');
}
function tabs(name){document.querySelectorAll('.tabs button').forEach(b=>{const selected=b.dataset.tab===name;b.classList.toggle('active',selected);b.setAttribute('aria-pressed',String(selected))});$('.grid').hidden=name!=='feed';$('.lower').hidden=name!=='feed';$('#scorecardView').hidden=name!=='scorecard';$('#chartsView').hidden=name!=='charts';if(name!=='feed')renderDetails()}
function connect(){const p=location.protocol==='https:'?'wss':'ws';ws=new WebSocket(`${p}://${location.host}/ws?matchId=demo&since=${lastSeq}`);ws.onmessage=e=>{const x=JSON.parse(e.data);if(x.type==='ball'){delivery(x);selected.score=x.score;selected.batters=x.batters}if(x.type==='commentary')updateCommentary(x.seq,x.commentary);if(x.type==='chat')message(x.message);if(x.type==='leaderboard')renderBoard(x.leaderboard);if(x.type==='inningsSummary')updateInningsSummary(x.summary)};ws.onclose=()=>location.hash==='#match/demo'&&setTimeout(connect,1500)}
async function openMatch(id){selected=matches.find(x=>x.id===id);if(!selected)return location.hash='#home';ws?.close();ws=null;lastSeq=0;recentInnings=null;recentBalls=[];inningsSummaries=[];renderRecent();renderInningsSummaries();tabs('feed');$('#homePage').hidden=true;$('#matchPage').hidden=false;$('#matchTitle').innerHTML=selected.title.replace(' vs ',' <small>vs</small> ');$('#venue').textContent=selected.venue;$('#matchStatus').textContent=`${selected.status} · ${selected.format}`;$('#battingTeam').childNodes[0].textContent=`${selected.batting.toUpperCase()} `;$('#messages').innerHTML='<p class="empty">Chat is available for the live demo match.</p>';if(id!=='demo'){score(selected.score);batters(selected.batters);$('#inningsLabel').textContent=selected.status==='FINISHED'?'Final score':'Innings 1';$('#lastBall').textContent='-';$('#ballCount').textContent=selected.subtitle||selected.result||'Score summary';$('#feed').innerHTML=`<p class="empty">${esc(selected.result||selected.subtitle||'Match details will appear here.')}</p>`;status(selected.result||'Live score snapshot. Interactive features are on the demo match.');return}status('Loading live match...');const [chat,board,balls,summaries]=await Promise.all([api('/api/matches/demo/chat'),api('/api/matches/demo/leaderboard'),api('/api/matches/demo/balls?since=0'),api('/api/matches/demo/innings-summaries')]);inningsSummaries=summaries.summaries;renderInningsSummaries();score(selected.score);batters(selected.batters);$('#inningsLabel').textContent=`Innings ${selected.currentInnings}`;$('#feed').innerHTML='';balls.balls.forEach(b=>delivery(b,false));chat.messages.forEach(item=>message(item,false));renderBoard(board.leaderboard);status('');connect()}
function renderInfo(page){
  const pages={
    schedule:{eyebrow:'FIXTURES',title:'Match Schedule',cards:matches.map(m=>`<article class="info-card"><span class="tag">${esc(m.status)}</span><h2>${esc(m.title)}</h2><p>${esc(m.venue)}</p><p>${esc(m.startTime||m.result||m.status)}</p><a href="#match/${m.id}">${m.status==='UPCOMING'?'View fixture':'Open match'} →</a></article>`)},
    news:{eyebrow:'LATEST NEWS',title:'Cricket News',cards:[
      ['SQUADS','India name a bold squad for the season ahead','The team prepares for a packed calendar of international cricket.','A new era of Indian cricket'],
      ['MATCH PREVIEW','India and Australia gear up for the live T20','Two star-studded sides meet in the Krikbuzz Live match centre.','Preview the contest'],
      ['RESULT','Pakistan seal an 18-run win','Pakistan finish their T20 with a strong 176-run total.','View match result']
    ].map(n=>`<article class="info-card news-card"><span class="tag">${n[0]}</span><h2>${n[1]}</h2><p>${n[2]}</p><a href="#match/demo">${n[3]} →</a></article>`)},
    series:{eyebrow:'ACTIVE SERIES',title:'Cricket Series',cards:[
      ['Australia tour of India','T20 Series','India vs Australia','Live at Krikbuzz Arena'],
      ['England in New Zealand','ODI Series','England vs New Zealand','Live at Lord\'s'],
      ['Women\'s Challenge','ODI Series','India Women vs Australia Women','Finished']
    ].map(s=>`<article class="info-card"><span class="tag">${esc(s[1])}</span><h2>${esc(s[0])}</h2><p>${esc(s[2])}</p><p>${esc(s[3])}</p><a href="#home">View matches →</a></article>`)},
    teams:{eyebrow:'TEAM DIRECTORY',title:'Teams',cards:[
      ['India','Men','T20 & ODI'],
      ['Australia','Men','T20 & ODI'],
      ['England','Men','ODI'],
      ['New Zealand','Men','ODI'],
      ['India Women','Women','ODI'],
      ['Australia Women','Women','ODI']
    ].map(t=>`<article class="info-card team-card"><span class="tag">${esc(t[1])}</span><h2>${esc(t[0])}</h2><p>${esc(t[2])}</p><a href="#home">View team matches →</a></article>`)}
  };
  const data=pages[page]||pages.schedule;
  $('#infoEyebrow').textContent=data.eyebrow;
  $('#infoTitle').textContent=data.title;
  $('#infoContent').innerHTML=data.cards.join('');
}
function route(){const id=location.hash.match(/^#match\/(.+)$/)?.[1];if(id){$('#infoPage').hidden=true;openMatch(id);$('#matchTitle').focus();return}ws?.close();$('#matchPage').hidden=true;const page=location.hash.replace('#','');if(page&&['schedule','news','series','teams'].includes(page)){$('#homePage').hidden=true;$('#infoPage').hidden=false;renderInfo(page);status('');$('#infoTitle').focus()}else{$('#homePage').hidden=false;$('#infoPage').hidden=true;status('')}}async function init(){try{matches=(await api('/api/matches')).matches;renderMatches();status('');route()}catch(e){status('Could not load matches. Check server and refresh.',true)}}
document.querySelectorAll('.filter').forEach(b=>b.onclick=()=>{document.querySelectorAll('.filter').forEach(filter=>{const selected=filter===b;filter.classList.toggle('active',selected);filter.setAttribute('aria-pressed',String(selected))});renderMatches(b.dataset.filter)});document.querySelectorAll('.tabs button').forEach(b=>b.onclick=()=>tabs(b.dataset.tab));$('#backButton').onclick=()=>location.hash='#home';window.addEventListener('hashchange',route);$('#loginButton').onclick=()=>{if(token&&user){token=null;user=null;localStorage.removeItem('kb_token');localStorage.removeItem('kb_user');renderAuthButton();return}$('#authError').hidden=true;$('#authDialog').showModal()};$('.close').onclick=()=>$('#authDialog').close();$('#modeButton').onclick=()=>{signup=!signup;$('#name').hidden=!signup;$('#nameLabel').hidden=!signup;$('#name').required=signup;$('#password').autocomplete=signup?'new-password':'current-password';$('#authError').hidden=true;$('#modeButton').textContent=signup?'Already a fan? Sign in':'New here? Create an account'};$('#authForm').onsubmit=async e=>{e.preventDefault();$('#authError').hidden=true;try{const x=await api(`/api/auth/${signup?'signup':'login'}`,{method:'POST',body:JSON.stringify(signup?{name:$('#name').value,email:$('#email').value,password:$('#password').value}:{email:$('#email').value,password:$('#password').value})});token=x.token;user=x.user;localStorage.setItem('kb_token',token);localStorage.setItem('kb_user',JSON.stringify(user));renderAuthButton();$('#authDialog').close()}catch(x){$('#authError').textContent=x.message;$('#authError').hidden=false}};$('#chatForm').onsubmit=async e=>{e.preventDefault();if(!token){$('#chatStatus').textContent='Sign in to send a chat message.';$('#authDialog').showModal();return}$('#chatStatus').textContent='';try{await api('/api/matches/demo/chat',{method:'POST',body:JSON.stringify({text:$('#chatText').value})});$('#chatText').value='';$('#chatStatus').textContent='Message sent.'}catch(x){$('#chatStatus').textContent=x.message}};$('#askForm').onsubmit=async e=>{e.preventDefault();try{const x=await api('/api/matches/demo/ask',{method:'POST',body:JSON.stringify({question:$('#question').value})});$('#answer').hidden=false;$('#answer').textContent=x.answer}catch(x){$('#answer').hidden=false;$('#answer').textContent=x.message}};init();
document.querySelectorAll('[data-bucket]').forEach(button=>button.onclick=async()=>{
  if(!token){$('#authDialog').showModal();return}
  if(!selected||selected.id!== 'demo'){return}
  const legal=selected.score?.legal||0;
  const over=legal%6===0?Math.floor(legal/6):Math.floor(legal/6)+1;
  try{
    await api('/api/matches/demo/predictions',{method:'POST',body:JSON.stringify({over,bucket:button.dataset.bucket})});
    $('#predictionStatus').textContent=`Prediction submitted for over ${over}.`;
  }catch(error){$('#predictionStatus').textContent=error.message}
});
