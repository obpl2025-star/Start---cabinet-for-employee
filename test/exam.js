/* ЛК «Старт» · модуль экзаменов: открытые вопросы с проверкой ИИ, оценка диалогов,
   защита от списывания, допуск к финальному тесту по среднему % ДЗ.
   Тест считается «экзаменом», если у него есть вопросы с полем type ('open' | 'dialog' | 'closed') или флаг exam.
   Обычные тесты работают как раньше. */
(function(){
'use strict';
var ORIG_PANEL = window.testPanel, ORIG_RINTERN = window.rIntern, ORIG_TRESULTS = window.tResults;
function keysPath(){ var d = activeDir(); return 'keys/tests' + ((d||'soft')==='soft' ? '' : '~'+d); }
function testsRoot(){ return S.content.tests || {}; }
function dlgMeta(id){ return (testsRoot().dialogs || {})[id] || null; }
function isExam(tt){ return !!(tt && (tt.exam || (tt.questions||[]).some(function(q){ return q && q.type; }))); }
function qType(q){ return q.type || 'closed'; }
function nowMs(){ return Date.now(); }
function fmtMs(ms){ var t = Math.max(0, Math.ceil(ms/1000)); var m = Math.floor(t/60), s = t%60; return m+':'+(s<10?'0':'')+s; }
function shuffle(a){ for(var i=a.length-1;i>0;i--){ var j = Math.floor(Math.random()*(i+1)); var x=a[i]; a[i]=a[j]; a[j]=x; } return a; }
function range(n){ var a=[]; for(var i=0;i<n;i++) a.push(i); return a; }
function r2(x){ return Math.round(x*100)/100; }

/* ---------- допуск по ДЗ ---------- */
function hwAvg(iid){ var hw = hwItems(); if(!hw.length) return null; return hwScore(iid); }
function gateFail(tt, iid){ if(!tt.gateHw) return null; var a = hwAvg(iid); if(a==null) return null; return a < tt.gateHw ? a : null; }

/* ---------- итоги попытки ---------- */
function recPts(rec){ var sc = rec && rec.sc; if(!sc) return null; return r2(sc.reduce(function(s,x){ return s+(Number(x)||0); },0)); }
function statusOf(tt, rec){
  if(!rec || !rec.sc) return null;
  var pts = recPts(rec), total = rec.sc.length;
  if(rec.pend && rec.pend.length) return {k:'warn', t:'Ждёт проверки тренера · '+rec.pend.length+' отв.'};
  if(rec.fraud) return {k:'bad', t:'Завершён из-за нарушений — на решение тренера'};
  if(tt.passPts!=null){
    if(pts >= tt.passPts) return {k:'ok', t:'Допущен к симуляции · '+pts+' из '+total};
    if(tt.reviewPts!=null && pts >= tt.reviewPts) return {k:'warn', t:'На решение тренера · '+pts+' из '+total};
    return {k:'bad', t:'Не допущен · '+pts+' из '+total};
  }
  return {k: (rec.last>=tt.pass?'ok':'warn'), t: rec.last+'%'};
}
function buildRec(tt, prev, res, ex){
  var sc = res.sc.map(function(x){ return x==null ? 0 : x; });
  var pts = r2(sc.reduce(function(s,x){ return s+x; },0)), total = tt.questions.length;
  var pct = Math.round(pts/total*100);
  var passed = tt.passPts!=null ? (pts >= tt.passPts && !(res.pend||[]).length && !ex.fraud) : pct >= (tt.pass||0);
  var ans = tt.questions.map(function(q,i){ return qType(q)==='closed' ? (ex.answers[i]==null?null:ex.answers[i]) : null; });
  var txt = tt.questions.map(function(q,i){ return qType(q)==='closed' ? null : (ex.answers[i]==null ? '' : ex.answers[i]); });
  var at = nowMs();
  return {best:Math.max(prev.best||0, pct), last:pct, attempts:(prev.attempts||0)+1, passed:passed, at:at, ans:ans, txt:txt,
    sc:res.sc, cm:res.cm, pend:res.pend||[], dlg:res.dlg||{}, ai:!!res.ai, pts:pts, total:total,
    log:ex.log.slice(-200), viol:ex.viol, fraud:ex.fraud||'', dur:at-(ex.t0||at),
    hist:(prev.hist||[]).concat([{pct:pct, at:at}]).slice(-20)};
}
function localGrade(tt, answers){
  var sc=[], cm=[], pend=[], dlg={};
  tt.questions.forEach(function(q,i){ var t = qType(q), a = answers[i];
    if(t==='closed'){ sc[i] = a===q.correct ? 1 : 0; cm[i]=''; }
    else if(t==='open' && !String(a||'').trim()){ sc[i]=0; cm[i]='Нет ответа'; }
    else { sc[i]=null; cm[i]=''; pend.push(i); } });
  return {sc:sc, cm:cm, pend:pend, dlg:dlg, ai:false};
}
function callGrade(body){
  return sb.functions.invoke('grade', {body:body}).then(function(r){
    if(r.error || (r.data && r.data.error)) throw new Error((r.data && r.data.error) || (r.error && r.error.message) || 'ошибка проверки');
    return r.data; });
}

/* ---------- защита от списывания ---------- */
var EX = null; /* активная попытка */
function exActive(){ return !!(EX && S.ui.test && S.ui.test.ex === EX && EX.running && S.role==='intern'); }
function logEv(type, extra){ if(!EX) return; EX.log.push({t:type, at:nowMs(), x:extra||''}); }
function violation(type){
  if(!exActive() || EX.paused || EX.finishing) return;
  logEv(type); EX.viol++;
  var limit = EX.tt.strict ? 3 : 999;
  if(EX.viol >= limit){ EX.fraud = 'Нарушения: '+EX.viol; finishExam(); return; }
  if(EX.tt.strict){ EX.paused = type; render(); }
}
function blockEv(e){
  if(!exActive()) return;
  var t = e.type;
  if(t==='keydown'){
    var k = String(e.key||'').toLowerCase();
    if(k==='printscreen'){ logEv('printscreen'); return; }
    if(!(e.ctrlKey || e.metaKey)) return;
    if(['c','v','x','a','p','s','u'].indexOf(k) < 0) return;
    t = 'key-'+k;
  }
  e.preventDefault(); e.stopPropagation(); logEv('blocked:'+t);
}
['copy','cut','paste','contextmenu','dragstart','drop','selectstart'].forEach(function(n){
  document.addEventListener(n, function(e){
    if(!exActive()) return;
    if(n==='selectstart'){ var el = e.target; if(el && (el.tagName==='TEXTAREA' || el.tagName==='INPUT')) return; }
    blockEv(e);
  }, true);
});
document.addEventListener('keydown', blockEv, true);
document.addEventListener('change', function(e){ if(e.target && e.target.id==='ex-agree') S.ui.exAgree = e.target.checked; }, true);
document.addEventListener('visibilitychange', function(){ if(document.hidden) violation('ушёл со вкладки'); });
window.addEventListener('blur', function(){ setTimeout(function(){ if(!document.hidden && !document.hasFocus()) violation('переключился на другое окно'); }, 300); });
document.addEventListener('fullscreenchange', function(){ if(exActive() && EX.tt.strict && !document.fullscreenElement) violation('вышел из полноэкранного режима'); });
window.addEventListener('beforeprint', function(){ if(exActive()) logEv('печать'); });
window.addEventListener('beforeunload', function(e){ if(exActive()){ e.preventDefault(); e.returnValue=''; } });
document.addEventListener('input', function(e){
  var el = e.target; if(!exActive() || !el || !el.dataset) return;
  if(el.dataset.exq!=null){ var i = Number(el.dataset.exq); var prev = String(EX.answers[i]||''); var v = el.value;
    if(v.length - prev.length > 60) logEv('скачок текста', 'в. '+(i+1)+': +'+(v.length-prev.length));
    EX.answers[i] = v.slice(0, 3000); return; }
  if(el.dataset.exd!=null){ var qi = Number(el.dataset.exd), k = Number(el.dataset.k); var a = EX.answers[qi] = EX.answers[qi] || {sc:[], cm:[], ce:''};
    if(el.dataset.f==='sc'){ var mx = Number(el.max)||0; var n = el.value==='' ? null : Math.max(0, Math.min(mx, Math.round(Number(el.value)||0))); a.sc[k] = n; }
    else if(el.dataset.f==='cm'){ a.cm[k] = el.value.slice(0,500); }
    else if(el.dataset.f==='ce'){ a.ce = el.value.slice(0,1000); }
    var tot = document.getElementById('exd-total-'+qi); if(tot) tot.textContent = (a.sc||[]).reduce(function(s,x){ return s+(Number(x)||0); },0);
  }
}, true);

/* таймер и контроль второй вкладки */
setInterval(function(){
  if(!EX || !EX.running) return;
  if(S.dormant && !EX.finishing){ logEv('открыта вторая вкладка'); EX.fraud = 'Открыта вторая вкладка'; S.dormant = false; finishExam(); return; }
  if(EX.paused) return;
  var t = nowMs();
  if(EX.deadline && t >= EX.deadline){ logEv('время теста вышло'); finishExam(); return; }
  if(EX.qDeadline && t >= EX.qDeadline){ logEv('время вопроса вышло', 'в. '+(EX.order[EX.idx]+1)); nextQ(true); return; }
  var a = document.getElementById('ex-timer'); if(a) a.textContent = EX.deadline ? fmtMs(EX.deadline - t) : '';
  var b = document.getElementById('ex-qtimer'); if(b) b.textContent = EX.qDeadline ? fmtMs(EX.qDeadline - t) : '';
}, 500);

function qSec(q){ var tt = EX.tt; if(qType(q)==='closed') return tt.qClosedSec||0; if(qType(q)==='dialog') return 0; return tt.qOpenSec||0; }
function armQ(){ var q = EX.tt.questions[EX.order[EX.idx]]; var s = qSec(q); EX.qDeadline = s ? nowMs()+s*1000 : 0; }
function nextQ(auto){
  if(EX.idx < EX.order.length-1){ EX.idx++; armQ(); render(); window.scrollTo(0,0); }
  else finishExam(auto);
}
function startExam(tid, itemId){
  var tt = test(tid); var n = tt.questions.length;
  var order = tt.shuffle ? shuffle(range(n)) : range(n);
  var perm = {}; tt.questions.forEach(function(q,i){ if(qType(q)==='closed') perm[i] = tt.shuffle ? shuffle(range((q.options||[]).length)) : range((q.options||[]).length); });
  EX = {tid:tid, itemId:itemId, tt:tt, order:order, perm:perm, idx:0, answers:{}, log:[], viol:0, fraud:'', paused:false, running:true, t0:nowMs(),
    deadline: tt.minutes ? nowMs()+tt.minutes*60000 : 0, qDeadline:0};
  logEv('старт');
  S.ui.test = {tid:tid, itemId:itemId, ex:EX, started:true};
  if(tt.strict && document.documentElement.requestFullscreen){ document.documentElement.requestFullscreen().catch(function(){ logEv('полноэкранный режим не включился'); }); }
  claimTab(); armQ(); render(); window.scrollTo(0,0);
}
function finishExam(auto){
  if(!EX || EX.finishing) return; var ex = EX; ex.finishing = true; ex.running = false; ex.paused = false;
  logEv(auto ? 'завершён по времени' : 'завершён');
  try{ if(document.fullscreenElement && document.exitFullscreen) document.exitFullscreen(); }catch(e){}
  var tt = ex.tt; var ansArr = tt.questions.map(function(q,i){ return ex.answers[i]==null ? null : ex.answers[i]; });
  S.ui.test = {tid:ex.tid, itemId:ex.itemId, ex:ex, started:true, grading:true}; render();
  callGrade({dir:activeDir(), tid:ex.tid, ans:ansArr}).catch(function(e){ logEv('проверка недоступна', String(e && e.message || e).slice(0,120)); return localGrade(tt, ansArr); }).then(function(res){
    var prev = (P().tests && P().tests[ex.tid]) || {};
    var rec = buildRec(tt, prev, res, ex);
    var patch = {tests:{}}; patch.tests[ex.tid] = rec;
    if(ex.itemId){ patch.items = {}; patch.items[ex.itemId] = {status:'done', at:nowMs()}; }
    saveProgress(patch);
    S.ui.test = {tid:ex.tid, itemId:ex.itemId, started:true, done:true}; EX = null; render(); window.scrollTo(0,0);
  });
}

/* ---------- плеер диалога (элемент живёт вне перерисовки) ---------- */
var AUD = null, AUD_SRC = '', URLS = {};
function audioEl(){ if(!AUD){ AUD = document.createElement('audio'); AUD.preload = 'metadata'; AUD.style.display='none'; document.body.appendChild(AUD);
  AUD.addEventListener('timeupdate', audTick); AUD.addEventListener('loadedmetadata', audTick); AUD.addEventListener('play', audTick); AUD.addEventListener('pause', audTick); } return AUD; }
function audTick(){ var el = document.getElementById('aud-pos'); if(el && AUD) el.textContent = fmtMs((AUD.currentTime||0)*1000)+' / '+(isFinite(AUD.duration)?fmtMs(AUD.duration*1000):'—'); var b = document.getElementById('aud-play'); if(b && AUD) b.textContent = AUD.paused ? '▶ Слушать' : '❚❚ Пауза'; var s = document.getElementById('aud-seek'); if(s && AUD && isFinite(AUD.duration)) s.value = Math.round((AUD.currentTime/AUD.duration)*1000); }
function audioUrl(path){
  if(!path) return Promise.resolve('');
  if(/^https?:/i.test(path)) return Promise.resolve(path);
  var c = URLS[path]; if(c && c.until > nowMs()) return Promise.resolve(c.url);
  return sb.storage.from('dialogs').createSignedUrl(path, 3*3600).then(function(r){ if(r.error) throw r.error; URLS[path] = {url:r.data.signedUrl, until:nowMs()+2.5*3600000}; return r.data.signedUrl; });
}
function audLoad(path){ var a = audioEl(); if(AUD_SRC===path) return; AUD_SRC = path; a.pause(); a.removeAttribute('src');
  audioUrl(path).then(function(u){ if(AUD_SRC!==path) return; if(u){ a.src = u; a.playbackRate = Number(S.ui.audRate||1); } audTick(); }).catch(function(){ toast('Запись не загрузилась'); }); }
function playerHtml(meta){
  if(!meta || !meta.audio) return '<p class="err" style="margin:0">Запись ещё не загружена тренером.</p>';
  setTimeout(function(){ audLoad(meta.audio); }, 0);
  var rates = [0.75,1,1.25,1.5,2];
  return '<div class="card" style="gap:10px;background:var(--bg2,transparent)"><div class="row" style="gap:8px;align-items:center;flex-wrap:wrap">'+
    '<button class="btn sm" type="button" data-act="aud-back">−10 с</button><button class="btn primary sm" id="aud-play" type="button" data-act="aud-play">▶ Слушать</button><button class="btn sm" type="button" data-act="aud-fwd">+10 с</button>'+
    '<span class="num small" id="aud-pos" style="min-width:110px">0:00 / —</span>'+
    '<span class="small muted">Скорость</span>'+rates.map(function(r){ var on = Number(S.ui.audRate||1)===r; return '<button class="btn sm'+(on?' primary':'')+'" type="button" data-act="aud-rate" data-r="'+r+'">'+String(r).replace('.',',')+'x</button>'; }).join('')+
    '</div><input id="aud-seek" type="range" min="0" max="1000" value="0" data-act-change="aud-seek" aria-label="Позиция записи" style="width:100%"></div>';
}
function dialogForm(q, qi, a){
  var meta = dlgMeta(q.dlg) || {crit:[]}; a = a || {sc:[], cm:[], ce:''};
  var tot = (a.sc||[]).reduce(function(s,x){ return s+(Number(x)||0); },0);
  return playerHtml(meta)+
    '<div style="overflow-x:auto"><table class="tbl" style="width:100%;border-collapse:collapse;min-width:560px"><thead><tr><th style="text-align:left;padding:8px">Критерий</th><th style="padding:8px">Макс.</th><th style="padding:8px">Ваш балл</th><th style="text-align:left;padding:8px">Комментарий</th></tr></thead><tbody>'+
    (meta.crit||[]).map(function(c,k){ var v = a.sc && a.sc[k]!=null ? a.sc[k] : '';
      return '<tr><td style="padding:6px 8px">'+(k+1)+'. '+esc(c[0])+'</td><td class="num" style="text-align:center">'+c[1]+'</td>'+
        '<td style="text-align:center"><input id="exd-'+qi+'-sc-'+k+'" data-keep data-exd="'+qi+'" data-k="'+k+'" data-f="sc" type="number" min="0" max="'+c[1]+'" step="1" value="'+esc(v)+'" style="width:72px" required></td>'+
        '<td><input id="exd-'+qi+'-cm-'+k+'" data-keep data-exd="'+qi+'" data-k="'+k+'" data-f="cm" type="text" value="'+esc((a.cm&&a.cm[k])||'')+'" placeholder="За что сняли и где (мм:сс)" style="width:100%"></td></tr>'; }).join('')+
    '</tbody><tfoot><tr><td style="padding:8px"><b>Итого</b></td><td class="num" style="text-align:center">100</td><td class="num" style="text-align:center"><b id="exd-total-'+qi+'">'+tot+'</b></td><td></td></tr></tfoot></table></div>'+
    '<label class="field">Критические ошибки (с тайм-кодом)<textarea id="exd-'+qi+'-ce" data-keep data-exd="'+qi+'" data-k="0" data-f="ce" rows="2" placeholder="Например: 03:15 — угрозы клиенту. Если нет — «нет»">'+esc(a.ce||'')+'</textarea></label>';
}
function dialogResult(d, title){
  if(!d) return '';
  return '<div class="stack" style="gap:6px"><b>'+esc(title||'')+' · точность '+d.acc+'%</b><div style="overflow-x:auto"><table class="tbl" style="width:100%;border-collapse:collapse;min-width:640px"><thead><tr><th style="text-align:left;padding:6px">Критерий</th><th>Макс.</th><th>Оценка стажёра</th><th>Эталон</th><th>Расхождение</th><th style="text-align:left">Комментарий тренера</th></tr></thead><tbody>'+
    d.rows.map(function(r){ return '<tr><td style="padding:6px">'+esc(r[0])+'</td><td class="num" style="text-align:center">'+r[1]+'</td><td class="num" style="text-align:center">'+r[2]+'</td><td class="num" style="text-align:center">'+r[3]+'</td><td class="num" style="text-align:center;'+(r[4]?'color:var(--danger);font-weight:700':'')+'">'+r[4]+'</td><td class="small">'+esc(r[7]||r[5]||'')+(r[6]?' <span class="muted">· '+esc(r[6])+'</span>':'')+'</td></tr>'; }).join('')+
    '</tbody></table></div>'+(d.man?'<span class="small"><b>Корректировка тренера:</b> '+esc(d.man)+'</span>':'')+'<span class="small muted">Точность = 100 − сумма расхождений по всем критериям.</span></div>';
}

/* ---------- экран стажёра ---------- */
var CARD = 'style="flex:999 1 440px;min-width:0"';
function rulesHtml(tt){
  if(!tt.strict) return '<ul class="small" style="margin:0;padding-left:18px;line-height:1.6"><li>Отвечайте своими словами. Вставка текста отключена.</li><li>Попытка одна. Ответы сохраняются после кнопки «Завершить».</li>'+(tt.questions.some(function(q){ return q.type==='dialog'; })?'<li>Для оценки диалога прослушайте запись и поставьте балл по каждому пункту чек-листа.</li>':'')+'</ul>';
  return '<ol class="small" style="margin:0;padding-left:18px;line-height:1.6">'+
    '<li>Тест проходится один раз и самостоятельно.</li>'+
    '<li>Тест идёт в полноэкранном режиме. Выход из него, переход на другую вкладку или окно — нарушение. После 3-го нарушения тест завершается и уходит на решение тренера.</li>'+
    '<li>Нельзя открывать сайт во второй вкладке или на другом устройстве: тест сразу завершится.</li>'+
    '<li>Копирование, вставка и правый клик отключены. Попытки записываются.</li>'+
    '<li>Вопросы идут по одному, вернуться назад нельзя. На открытый вопрос '+Math.round((tt.qOpenSec||180)/60)+' мин, на тестовый '+Math.round((tt.qClosedSec||60)/60)+' мин, на весь тест '+(tt.minutes||60)+' мин.</li>'+
    '<li>Нельзя пользоваться телефоном, конспектом, ИИ-сервисами и подсказками других людей. За нарушение результат аннулируется.</li>'+
    '<li>Технический сбой — сразу напишите тренеру.</li></ol>';
}
window.testPanel = function(t){
  var tt = test(t.tid); if(!isExam(tt)) return ORIG_PANEL(t);
  var rec = P().tests && P().tests[t.tid];
  var attemptsLeft = (tt.attempts||1) - ((rec && rec.attempts)||0);
  if(t.grading) return '<section class="card" '+CARD+' aria-live="polite"><h2>Проверяем ответы…</h2><p class="muted" style="margin:0">Это занимает до минуты. Не закрывайте страницу.</p></section>';
  if(t.ex && t.ex.running) return examQ(t.ex);
  if(rec && rec.sc && (attemptsLeft<=0 || t.done)) return resultView(tt, rec);
  var gate = gateFail(tt, S.iid);
  var hw = hwAvg(S.iid);
  return '<section class="card" '+CARD+'><span class="lbl">'+(tt.strict?'Финальный тест':'Задание')+'</span><h2>'+esc(tt.title)+'</h2>'+
    '<p class="muted" style="margin:0">'+tt.questions.length+' вопросов'+(tt.passPts!=null?' · проходной '+String(tt.passPts).replace('.',',')+' из '+tt.questions.length:'')+(tt.minutes?' · '+tt.minutes+' минут':'')+' · попыток: '+Math.max(0,attemptsLeft)+'</p>'+
    (tt.gateHw ? '<p style="margin:0">Средний результат по домашним заданиям: <b class="num">'+(hw==null?'—':hw+'%')+'</b> · для допуска нужно '+tt.gateHw+'%.</p>' : '')+
    rulesHtml(tt)+
    (gate!=null ? '<p class="err" style="margin:0">Нет допуска: средний результат по ДЗ '+gate+'%, нужно '+tt.gateHw+'%. Обратитесь к тренеру.</p>' :
      attemptsLeft<=0 ? '<p class="err" style="margin:0">Попытка уже использована. Повтор открывает тренер.</p>' :
      '<label class="row" style="gap:8px;align-items:flex-start"><input type="checkbox" id="ex-agree"'+(S.ui.exAgree?' checked':'')+'><span>Я прочитал(а) правила и выполню их</span></label>'+
      '<button class="btn primary" style="align-self:flex-start" type="button" data-act="ex-start">Начать</button>')+
  '</section>';
};
function examQ(ex){
  var tt = ex.tt, qi = ex.order[ex.idx], q = tt.questions[qi], t = qType(q);
  if(ex.paused) return '<section class="card" '+CARD+' role="alertdialog" aria-labelledby="h-pz"><h2 id="h-pz" style="color:var(--danger)">Тест на паузе</h2><p style="margin:0">Зафиксировано нарушение: '+esc(ex.paused)+'. Это нарушение № '+ex.viol+' из 3. На третьем тест завершится автоматически.</p><button class="btn primary" style="align-self:flex-start" type="button" data-act="ex-resume">Вернуться к тесту</button></section>';
  var bar = ex.order.map(function(_,i){ return '<span class="'+(i<ex.idx?'done':(i===ex.idx?'cur':''))+'"></span>'; }).join('');
  var body;
  if(t==='closed'){ var sel = ex.answers[qi];
    body = '<fieldset style="border:0;margin:0;padding:0;display:flex;flex-direction:column;gap:10px"><legend class="small muted" style="margin-bottom:10px">Выберите один вариант</legend>'+
      ex.perm[qi].map(function(oi){ return '<label class="q-opt'+(sel===oi?' sel':'')+'"><input type="radio" name="exq" data-act="ex-pick" data-i="'+oi+'"'+(sel===oi?' checked':'')+'>'+esc(q.options[oi])+'</label>'; }).join('')+'</fieldset>'; }
  else if(t==='dialog') body = dialogForm(q, qi, ex.answers[qi]);
  else body = '<label class="field"><span class="small muted">Ответьте своими словами</span><textarea id="exq-'+qi+'" data-keep data-exq="'+qi+'" rows="6" autocomplete="off" spellcheck="true" style="font-weight:400">'+esc(ex.answers[qi]||'')+'</textarea></label>';
  var last = ex.idx===ex.order.length-1;
  var back = !tt.strict && ex.idx>0 ? '<button class="btn" type="button" data-act="ex-prev">Назад</button>' : '<span></span>';
  return '<section class="card exam'+(tt.strict?' strict':'')+'" '+CARD+' aria-labelledby="h-exq" style="user-select:none">'+
    '<div class="row between small" style="font-weight:600"><span class="muted">'+esc(tt.title)+' — вопрос '+(ex.idx+1)+' из '+ex.order.length+'</span><span>'+(ex.deadline?'Тест: <b class="num" id="ex-timer">'+fmtMs(ex.deadline-nowMs())+'</b>':'')+(ex.qDeadline?' · вопрос: <b class="num" id="ex-qtimer">'+fmtMs(ex.qDeadline-nowMs())+'</b>':'')+'</span></div>'+
    '<div class="qbar" aria-hidden="true">'+bar+'</div>'+
    '<h2 id="h-exq" style="font-size:20px;line-height:1.4">'+esc(q.q)+'</h2>'+body+
    '<div class="row between">'+back+(last ? '<button class="btn primary" type="button" data-act="ex-finish">Завершить и отправить</button>' : '<button class="btn primary" type="button" data-act="ex-next">'+(tt.strict?'Ответить и дальше':'Далее')+'</button>')+'</div>'+
    (ex.viol ? '<p class="small" style="margin:0;color:var(--danger)">Нарушений: '+ex.viol+'</p>' : '')+
  '</section>';
}
function resultView(tt, rec){
  var st = statusOf(tt, rec);
  var head2 = tt.passPts!=null ? '<h2 class="num" style="font-family:var(--f-display);font-size:40px">'+String(rec.pts).replace('.',',')+' из '+rec.total+'</h2>' : '<h2 class="num" style="font-family:var(--f-display);font-size:40px">'+rec.last+'%</h2>';
  var rows = '';
  if(!tt.strict){
    rows = '<div class="stack" style="gap:8px">'+tt.questions.map(function(q,i){ var s = rec.sc[i], pend = (rec.pend||[]).indexOf(i)>=0;
      if(qType(q)==='dialog') return dialogResult(rec.dlg && rec.dlg[i], (i+1)+'. '+((dlgMeta(q.dlg)||{}).title||q.q));
      return '<div class="row between" style="gap:10px;align-items:flex-start;border-top:1px solid var(--line,#ddd);padding-top:6px"><span class="small" style="min-width:0">'+(i+1)+'. '+esc(q.q)+(rec.cm&&rec.cm[i]&&qType(q)==='open'?'<br><span class="muted">'+esc(String(rec.cm[i]).replace(/^ИИ: /,''))+'</span>':'')+'</span><span class="chip '+(pend?'warn':(s>=1?'ok':(s>0?'warn':'bad')))+'">'+(pend?'проверяется':(qType(q)==='closed'?(s?'верно':'неверно'):String(s).replace('.',',')))+'</span></div>'; }).join('')+'</div>';
  }
  return '<section class="card" '+CARD+' aria-live="polite"><span class="lbl">'+esc(tt.title)+'</span>'+head2+
    (st ? '<span class="chip '+st.k+'" style="align-self:flex-start">'+esc(st.t)+'</span>' : '')+
    (rec.pend && rec.pend.length ? '<p class="muted" style="margin:0">Часть открытых ответов проверит тренер — итог обновится.</p>' : '')+
    (tt.strict ? '<p class="muted" style="margin:0">Итоговое решение о допуске принимает тренер.</p>' : '')+rows+
    '<button class="btn primary" style="align-self:flex-start" type="button" data-act="test-close">Готово</button></section>';
}

/* ---------- действия ---------- */
Object.assign(A, {
  'ex-start': function(){ var t = S.ui.test; if(!t) return; var cb = document.getElementById('ex-agree'); if(!(cb && cb.checked)){ toast('Отметьте, что прочитали правила'); return; }
    var tt = test(t.tid); if(gateFail(tt, S.iid)!=null) return; startExam(t.tid, t.itemId); },
  'ex-pick': function(el){ if(!EX) return; EX.answers[EX.order[EX.idx]] = Number(el.dataset.i); render(); },
  'ex-next': function(){ if(!EX) return; if(!checkDialog()) return; nextQ(false); },
  'ex-prev': function(){ if(!EX || EX.tt.strict) return; EX.idx = Math.max(0, EX.idx-1); armQ(); render(); },
  'ex-finish': function(){ if(!EX) return; if(!checkDialog()) return; var miss = EX.tt.questions.filter(function(q,i){ return EX.answers[i]==null || EX.answers[i]===''; }).length;
    if(miss && !EX.tt.strict && !confirmMiss(miss)) return; finishExam(false); },
  'ex-resume': function(){ if(!EX) return; EX.paused = false; logEv('вернулся к тесту'); if(EX.tt.strict && document.documentElement.requestFullscreen && !document.fullscreenElement){ document.documentElement.requestFullscreen().catch(function(){}); } render(); },
  'aud-play': function(){ var a = audioEl(); if(!a.src) return; if(a.paused) a.play().catch(function(){}); else a.pause(); },
  'aud-back': function(){ var a = audioEl(); a.currentTime = Math.max(0, (a.currentTime||0)-10); audTick(); },
  'aud-fwd': function(){ var a = audioEl(); a.currentTime = Math.min(a.duration||0, (a.currentTime||0)+10); audTick(); },
  'aud-rate': function(el){ S.ui.audRate = Number(el.dataset.r)||1; audioEl().playbackRate = S.ui.audRate; render(); }
});
CHANGE['aud-seek'] = function(el){ var a = audioEl(); if(isFinite(a.duration)) a.currentTime = a.duration * Number(el.value)/1000; };
var MISS_OK = 0;
function confirmMiss(n){ if(MISS_OK === n) return true; MISS_OK = n; toast('Без ответа вопросов: '+n+'. Нажмите «Завершить» ещё раз, чтобы отправить.'); return false; }
function checkDialog(){ var qi = EX.order[EX.idx], q = EX.tt.questions[qi]; if(qType(q)!=='dialog') return true;
  var meta = dlgMeta(q.dlg) || {crit:[]}; var a = EX.answers[qi] || {sc:[]};
  var miss = (meta.crit||[]).filter(function(_,k){ return a.sc[k]==null; }).length;
  if(miss){ toast('Поставьте балл по каждому критерию — не заполнено: '+miss); return false; } return true; }
/* при закрытии теста останавливаем запись */
var ORIG_CLOSE = A['test-close']; A['test-close'] = function(){ if(AUD) AUD.pause(); if(EX && EX.running) return; ORIG_CLOSE(); };
var ORIG_OPEN = A['open-item']; A['open-item'] = function(el, e){ if(exActive()){ toast('Сначала завершите тест'); return; } ORIG_OPEN(el, e); };
var ORIG_NAV = A.nav; A.nav = function(el, e){ if(exActive()){ toast('Сначала завершите тест'); return; } if(AUD) AUD.pause(); ORIG_NAV(el, e); };

/* ---------- кабинет тренера: проверка и правка результатов ---------- */
function keysDoc(){ return CACHE[keysPath()] || {}; }
function examTests(){ var all = (testsRoot().tests)||{}; return Object.keys(all).filter(function(k){ return isExam(all[k]); }).map(function(k){ return {id:k, tt:all[k]}; }); }
function trainerExamCard(iid){
  var list = examTests(); if(!list.length) return '';
  var p = P(iid), hw = hwAvg(iid);
  return '<section class="card" aria-labelledby="h-exr"><div class="row between"><h2 id="h-exr">Задания с открытыми ответами</h2><span class="small muted">Средний % по ДЗ: <b>'+(hw==null?'—':hw+'%')+'</b></span></div>'+
    list.map(function(x){ var tt = x.tt, rec = (p.tests||{})[x.id];
      if(!rec || !rec.sc) return '<details class="exr"><summary><b>'+esc(tt.title)+'</b> · <span class="muted">не сдано</span></summary></details>';
      var st = statusOf(tt, rec); var kq = (keysDoc().tests||{})[x.id] || {};
      var open = S.ui.exOpen === iid+'~'+x.id;
      return '<details class="exr"'+(open?' open':'')+' data-exo="'+esc(iid+'~'+x.id)+'"><summary><b>'+esc(tt.title)+'</b> · '+String(rec.pts).replace('.',',')+' из '+rec.total+(st?' · <span class="chip '+st.k+'">'+esc(st.t)+'</span>':'')+(rec.viol?' · <span class="chip bad">нарушений: '+rec.viol+'</span>':'')+'</summary>'+
        '<div class="stack" style="gap:10px;margin-top:10px">'+
        tt.questions.map(function(q,i){ var t = qType(q), s = rec.sc[i], pend = (rec.pend||[]).indexOf(i)>=0;
          if(t==='closed') return '<div class="small">'+(i+1)+'. '+esc(q.q)+' — <b>'+(s?'верно':'неверно')+'</b>'+(rec.ans&&rec.ans[i]!=null?' <span class="muted">(ответ: '+esc(q.options[rec.ans[i]]||'')+')</span>':'')+'</div>';
          if(t==='dialog'){ var d = rec.dlg && rec.dlg[i];
            return '<div class="stack" style="gap:6px;border-top:1px solid var(--line,#ddd);padding-top:8px">'+dialogResult(d, (i+1)+'. '+((dlgMeta(q.dlg)||{}).title||''))+
              (rec.txt && rec.txt[i] && rec.txt[i].ce ? '<div class="small"><b>Критические ошибки стажёра:</b> '+esc(rec.txt[i].ce)+'</div>' : '')+
              '<div class="row" style="gap:8px;align-items:flex-end"><label class="field" style="width:140px">Точность, %<input type="number" min="0" max="100" id="exo-'+iid+'-'+x.id+'-'+i+'-acc" data-keep value="'+esc(f('exo-'+iid+'-'+x.id+'-'+i+'-acc', d?d.acc:''))+'"></label>'+
              '<label class="field" style="flex:1 1 260px">Причина корректировки / комментарий тренера<input id="exo-'+iid+'-'+x.id+'-'+i+'-c" data-keep value="'+esc(f('exo-'+iid+'-'+x.id+'-'+i+'-c', ''))+'"></label></div></div>'; }
          var cur = f('exo-'+iid+'-'+x.id+'-'+i, pend ? '' : String(s));
          return '<div class="stack" style="gap:4px;border-top:1px solid var(--line,#ddd);padding-top:8px"><b class="small">'+(i+1)+'. '+esc(q.q)+'</b>'+
            '<div class="small" style="white-space:pre-wrap;background:var(--soft,rgba(0,0,0,.04));padding:6px 8px;border-radius:8px">'+esc((rec.txt&&rec.txt[i])||'— нет ответа —')+'</div>'+
            (kq[i] && kq[i].ref ? '<div class="small muted"><b>Эталон:</b> '+esc(kq[i].ref)+'</div>' : '')+
            (rec.cm && rec.cm[i] ? '<div class="small">'+esc(rec.cm[i])+'</div>' : '')+
            '<div class="row" style="gap:6px">'+['0','0.5','1'].map(function(v){ return '<label class="q-opt'+(cur===v?' sel':'')+'" style="padding:4px 10px"><input type="radio" name="exo-'+esc(iid+x.id+i)+'" data-act="exo-set" data-k="'+esc('exo-'+iid+'-'+x.id+'-'+i)+'" data-v="'+v+'"'+(cur===v?' checked':'')+'>'+v.replace('.',',')+'</label>'; }).join('')+(pend?'<span class="chip warn">ждёт проверки</span>':'')+'</div></div>'; }).join('')+
        (rec.log && rec.log.length ? '<details><summary class="small">Журнал попытки ('+rec.log.length+')</summary><div class="small" style="line-height:1.6">'+rec.log.map(function(l){ return fmtTime(l.at)+' — '+esc(l.t)+(l.x?' ('+esc(l.x)+')':''); }).join('<br>')+'</div></details>' : '')+
        '<div class="row" style="gap:8px"><button class="btn primary" type="button" data-act="exo-save" data-iid="'+esc(iid)+'" data-t="'+esc(x.id)+'">Сохранить оценки</button>'+
        (rec.pend && rec.pend.length ? '<button class="btn" type="button" data-act="exo-ai" data-iid="'+esc(iid)+'" data-t="'+esc(x.id)+'">Проверить ИИ ещё раз</button>' : '')+
        '<button class="btn" type="button" data-act="exo-retry" data-iid="'+esc(iid)+'" data-t="'+esc(x.id)+'">Разрешить повторную попытку</button></div>'+
        '</div></details>'; }).join('')+'</section>';
}
function recalc(tt, rec){ var pts = r2(rec.sc.reduce(function(s,x){ return s+(Number(x)||0); },0)); var pct = Math.round(pts/rec.sc.length*100);
  rec.pts = pts; rec.last = pct; rec.best = Math.max(pct, rec.best||0);
  rec.passed = tt.passPts!=null ? (pts >= tt.passPts && !(rec.pend||[]).length) : pct >= (tt.pass||0); return rec; }
function writeRec(iid, tid, rec){ var patch = {tests:{}}; patch.tests[tid] = rec; return S.db.doc('progress/'+iid).update(patch).then(function(){ toast('Сохранено'); render(); }, function(e){ toast('Не сохранилось: '+((e&&e.message)||'ошибка')); }); }
Object.assign(A, {
  'exo-set': function(el){ S.form[el.dataset.k] = el.dataset.v; render(); },
  'exo-save': function(el){ var iid = el.dataset.iid, tid = el.dataset.t; var tt = test(tid); var rec = clone(((P(iid).tests)||{})[tid]); if(!rec || !rec.sc) return;
    var pend = []; tt.questions.forEach(function(q,i){ var t = qType(q);
      if(t==='open'){ var v = S.form['exo-'+iid+'-'+tid+'-'+i]; if(v!=null && v!==''){ if(String(rec.sc[i])!==v){ rec.sc[i] = Number(v); rec.cm[i] = 'Тренер: '+v.replace('.',','); } } else if((rec.pend||[]).indexOf(i)>=0) pend.push(i); }
      if(t==='dialog'){ var a = S.form['exo-'+iid+'-'+tid+'-'+i+'-acc'], c = S.form['exo-'+iid+'-'+tid+'-'+i+'-c'];
        if(a!=null && a!=='' && rec.dlg && rec.dlg[i] && Number(a)!==rec.dlg[i].acc){ var n = Math.max(0, Math.min(100, Number(a))); rec.dlg[i].acc = n; rec.dlg[i].man = (c||'корректировка тренера'); rec.sc[i] = n/100; rec.cm[i] = 'Тренер: точность '+n+'%'+(c?' — '+c:''); } } });
    rec.pend = pend; recalc(tt, rec); rec.by = S.uid || 'trainer'; rec.checkedAt = nowMs(); writeRec(iid, tid, rec); },
  'exo-ai': function(el){ var iid = el.dataset.iid, tid = el.dataset.t; var rec = clone(((P(iid).tests)||{})[tid]); var tt = test(tid); if(!rec) return;
    toast('Отправляю на проверку ИИ…');
    callGrade({dir:activeDir(), tid:tid, ans:rec.txt, only:rec.pend}).then(function(res){ if(!res.ai){ toast(res.aiErr ? 'ИИ недоступен: '+res.aiErr : 'ИИ не подключён — оцените вручную'); return; }
      var still = []; (rec.pend||[]).forEach(function(i){ if(res.sc[i]!=null){ rec.sc[i] = res.sc[i]; rec.cm[i] = res.cm[i]; } else still.push(i); });
      rec.pend = still; recalc(tt, rec); writeRec(iid, tid, rec); }, function(e){ toast('Ошибка: '+e.message); }); },
  'exo-retry': function(el){ var iid = el.dataset.iid, tid = el.dataset.t; var rec = ((P(iid).tests)||{})[tid]; if(!rec) return;
    var patch = {tests:{}}; patch.tests[tid] = {attempts: Math.max(0,(rec.attempts||1)-1), retryAt: nowMs()}; S.db.doc('progress/'+iid).update(patch).then(function(){ toast('Повторная попытка открыта'); render(); }); }
});
document.addEventListener('toggle', function(e){ var d = e.target; if(d && d.dataset && d.dataset.exo){ if(d.open) S.ui.exOpen = d.dataset.exo; else if(S.ui.exOpen===d.dataset.exo) S.ui.exOpen = null; } }, true);
window.rIntern = function(gid){ var h = ORIG_RINTERN(gid); var iid = S.ui.rsel; if(!iid || !S.interns[iid]) return h; return h + trainerExamCard(iid); };

/* ---------- кабинет тренера: записи диалогов и эталоны ---------- */
function dialogAdmin(){
  var ds = testsRoot().dialogs || {}; var ids = Object.keys(ds); if(!ids.length) return '';
  var kd = keysDoc().dialogs || {};
  return '<details class="card" '+(S.ui.dlgAdm?'open ':'')+'data-dlgadm="1"><summary><b>Записи диалогов и эталоны</b> <span class="small muted">· для заданий «оценка диалога»</span></summary><div class="stack" style="gap:16px;margin-top:12px">'+
    ids.map(function(id){ var m = ds[id], ref = (kd[id] && kd[id].ref) || [];
      return '<div class="stack" style="gap:8px;border-top:1px solid var(--line,#ddd);padding-top:10px"><b>'+esc(m.title||id)+'</b>'+
        '<div class="row" style="gap:8px;align-items:center"><span class="small '+(m.audio?'':'err')+'">'+(m.audio?'Запись: '+esc(m.audio):'Запись не загружена')+'</span><label class="btn sm">'+(m.audio?'Заменить запись':'Загрузить запись')+'<input type="file" accept="audio/*" data-act-change="dlg-upload" data-id="'+esc(id)+'" hidden></label></div>'+
        '<div style="overflow-x:auto"><table class="tbl" style="width:100%;min-width:640px;border-collapse:collapse"><thead><tr><th style="text-align:left">Критерий</th><th>Макс.</th><th>Эталон</th><th style="text-align:left">Обоснование</th><th style="text-align:left">Тайм-коды (мм:сс — что)</th></tr></thead><tbody>'+
        (m.crit||[]).map(function(c,k){ var r = ref[k] || [c[1],'',''];
          return '<tr><td>'+esc(c[0])+'</td><td class="num" style="text-align:center">'+c[1]+'</td><td><input type="number" min="0" max="'+c[1]+'" id="dr-'+id+'-'+k+'-0" data-keep value="'+esc(f('dr-'+id+'-'+k+'-0', r[0]))+'" style="width:70px"></td><td><input id="dr-'+id+'-'+k+'-1" data-keep value="'+esc(f('dr-'+id+'-'+k+'-1', r[1]))+'" style="width:100%"></td><td><input id="dr-'+id+'-'+k+'-2" data-keep value="'+esc(f('dr-'+id+'-'+k+'-2', r[2]))+'" style="width:100%"></td></tr>'; }).join('')+
        '</tbody></table></div><button class="btn primary sm" style="align-self:flex-start" type="button" data-act="dlg-ref-save" data-id="'+esc(id)+'">Сохранить эталон</button></div>'; }).join('')+
  '</div></details>';
}
document.addEventListener('toggle', function(e){ var d = e.target; if(d && d.dataset && d.dataset.dlgadm) S.ui.dlgAdm = d.open; }, true);
CHANGE['dlg-upload'] = function(el){ var file = el.files && el.files[0]; var id = el.dataset.id; if(!file) return;
  var ext = (file.name.split('.').pop()||'mp3').toLowerCase().replace(/[^a-z0-9]/g,''); var path = activeDir()+'/'+id+'-'+Date.now().toString(36)+'.'+ext;
  toast('Загружаю запись…');
  sb.storage.from('dialogs').upload(path, file, {contentType:file.type||'audio/mpeg', upsert:true}).then(function(r){ if(r.error) throw r.error;
    var cp = dirPath('tests', activeDir()); var cur = clone(CACHE[cp] || S.content.tests || {}); cur.dialogs = cur.dialogs || {}; cur.dialogs[id] = Object.assign({}, cur.dialogs[id], {audio:path});
    return S.db.doc(cp).set(cur); }).then(function(){ toast('Запись загружена'); AUD_SRC=''; render(); }, function(e){ toast('Не загрузилось: '+((e&&e.message)||'ошибка')); }); };
A['dlg-ref-save'] = function(el){ var id = el.dataset.id; var m = (testsRoot().dialogs||{})[id]; if(!m) return; var kp = keysPath(); var kd = clone(CACHE[kp] || {});
  kd.dialogs = kd.dialogs || {}; var old = (kd.dialogs[id] && kd.dialogs[id].ref) || [];
  kd.dialogs[id] = {ref: (m.crit||[]).map(function(c,k){ var o = old[k] || [c[1],'','']; var g = function(j){ var v = S.form['dr-'+id+'-'+k+'-'+j]; return v==null ? o[j] : v; };
    return [Math.max(0, Math.min(c[1], Number(g(0))||0)), String(g(1)||''), String(g(2)||'')]; })};
  S.db.doc(kp).set(kd).then(function(){ toast('Эталон сохранён'); render(); }, function(e){ toast('Не сохранилось: '+((e&&e.message)||'ошибка')); }); };
window.tResults = function(){ var h = ORIG_TRESULTS(); var adm = dialogAdmin(); if(!adm) return h; var i = h.indexOf('</header>'); return i<0 ? adm+h : h.slice(0,i+9)+adm+h.slice(i+9); };

var ORIG_RELOAD = window.maybeReload; window.maybeReload = function(){ if(EX && EX.running) return; ORIG_RELOAD(); };
window.EXAM = {isExam:isExam, hwAvg:hwAvg};
})();
