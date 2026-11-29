(function(root){
'use strict';
const E=root.MoneyTrackerEngine,A=root.MoneyTrackerAppV7;
let client=null,user=null,remoteRevision=null,queued=null,saveTimer=null,saving=false,saveBlocked=false;
const el=id=>document.getElementById(id);
let authBound=false,recoveryActive=false,recoveryEvent=false;
const recoveryHash=new URLSearchParams(root.location?.hash?.slice(1)||'');
const recoveryQuery=new URLSearchParams(root.location?.search||'');
const recoveryLink=recoveryHash.get('type')==='recovery'||recoveryQuery.get('type')==='recovery';
const linkError=recoveryHash.get('error_description')||recoveryQuery.get('error_description');
function recoveryForm(show){
 const form=el('mt7-recovery-form');if(form)form.hidden=!show;
 if(show){A?.loginNeeded();authForm(false);el('mt7-auth-wait').hidden=true;el('mt7-auth-retry').hidden=true;info('Escolha sua nova senha.');}
}
async function requestPasswordReset(){
 if(!client){info('Serviço de autenticação indisponível.');return;}
 const email=el('mt7-email');if(!email?.value.trim()||!email.checkValidity()){info('Informe o e-mail cadastrado para recuperar a senha.');email?.focus();return;}
 const b=el('mt7-reset');b.disabled=true;info('Solicitando recuperação…');
 try{const redirectTo=new URL('./',root.location.href).href;const {error}=await client.auth.resetPasswordForEmail(email.value.trim(),{redirectTo});if(error)throw error;info('Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha. Confira também o spam.');}
 catch(e){info('Não foi possível solicitar a recuperação. '+(e.message||String(e)));}
 finally{b.disabled=false;}
}
async function saveNewPassword(event){
 event.preventDefault();if(!client||!recoveryActive)return;
 const password=el('mt7-new-password').value,confirmPassword=el('mt7-confirm-password').value;
 if(password.length<8||password!==confirmPassword){info('Use pelo menos 8 caracteres e confirme a mesma senha.');return;}
 const b=el('mt7-save-password');b.disabled=true;info('Salvando nova senha…');
 try{const {error}=await client.auth.updateUser({password});if(error)throw error;
  const signedOut=await client.auth.signOut({scope:'local'});if(signedOut.error)throw signedOut.error;
  recoveryActive=false;recoveryEvent=false;el('mt7-recovery-form').reset();recoveryForm(false);
  root.history.replaceState(null,'',root.location.pathname);user=null;loginNeeded('Senha alterada. Entre com sua nova senha.');
 }catch(e){info('Não foi possível concluir: '+(e.message||String(e)));}
 finally{b.disabled=false;}
}

const info=(msg)=>{A?.loginStatus(msg);};
const cloud={status:'Verificando sessão…'};
function setStatus(msg,error=false){
 cloud.status=msg;
 const span=el('mt7-cloud-status');if(span)span.textContent=msg;
 if(error)A?.onSyncError(msg);
}
function authForm(show){
 const form=el('mt7-auth-form');if(form)form.hidden=!show;
 const busy=el('mt7-auth-wait');if(busy)busy.hidden=show;
 const retry=el('mt7-auth-retry');if(retry)retry.hidden=show;
}
function loginNeeded(reason=''){
 recoveryForm(false);A?.loginNeeded();authForm(true);
 info(reason||'Entre para acessar seus investimentos.');
}
function validateState(data){return data&&data.v===3&&Array.isArray(data.records);}
async function remoteRead(){
 if(!user||!client)throw Error('Faça login para acessar a nuvem.');
 const result=await client.from('moneytracker_snapshots').select('data,updated_at').eq('user_id',user.id).maybeSingle();
 if(result.error)throw result.error;
 const row=result.data;
 if(row&&!validateState(row.data))throw Error('A carteira na nuvem está em formato não reconhecido. Não substituímos seus dados.');
 remoteRevision=row?.updated_at||null;
 if(row)A.setState(row.data);else A.setState(E.newState());
 setStatus(row?'Sincronizado · '+new Date(row.updated_at).toLocaleString('pt-BR'):'Conta nova · sem investimentos registrados');
}
async function enter(u){
 root.MoneyTrackerAI?.reset?.();
 user=u;queued=null;saveBlocked=false;setStatus('Carregando dados…');
 await remoteRead();
 A.loginReady(u);
 if(el('mt7-user-email'))el('mt7-user-email').textContent=u.email||'Conta conectada';
}
async function sendPending(){
 if(saving||saveBlocked||!queued||!user)return;
 saving=true;
 const snapshot=queued;
 queued=null;setStatus('Salvando na nuvem…');
 try{
  const newRevision=new Date().toISOString();
  let result;
  if(remoteRevision){
   result=await client.from('moneytracker_snapshots').update({
     data:snapshot,updated_at:newRevision
   }).eq('user_id',user.id).eq('updated_at',remoteRevision).select('updated_at').maybeSingle();
  }else{
   result=await client.from('moneytracker_snapshots').insert({
     user_id:user.id,data:snapshot,updated_at:newRevision
   }).select('updated_at').single();
  }
  if(result.error)throw result.error;
  if(!result.data?.updated_at){
   saveBlocked=true;throw Error('A carteira foi alterada em outra aba ou dispositivo. Não substituímos a versão mais nova. Mantenha esta aba aberta e verifique a sincronização.');
  }
  remoteRevision=result.data.updated_at;
  setStatus('Salvo na nuvem');
 }catch(err){
  if(!queued)queued=snapshot;
  const conflict=saveBlocked||err.code==='23505';
  if(conflict)saveBlocked=true;
  setStatus((conflict?'Conflito de sincronização: ':'Não foi possível salvar: ')+(err.message||String(err)),true);
 }finally{
  saving=false;
  if(queued&&!saveBlocked&&user){
   clearTimeout(saveTimer);saveTimer=setTimeout(sendPending,2400);
  }
 }
}
function scheduleSave(snapshot){
 if(!user){A.notify('Entre para salvar os dados.',true);return;}
 queued=JSON.parse(JSON.stringify(snapshot));setStatus('Alterações pendentes…');
 if(!saveBlocked){clearTimeout(saveTimer);saveTimer=setTimeout(sendPending,650);}
 else setStatus('Alterações locais não sincronizadas. Não feche esta aba.',true);
}
// Keep active tabs in sync when another device updates prices, trades or positions.
// Never overwrite local pending/unsaved changes or an active quote/import operation.
let refreshingRemote=false,lastRevisionCheck=0;
async function refreshIfChanged(){
 if(!user||!client||queued||saving||saveBlocked||refreshingRemote||A?.isBusy?.())return false;
 const now=Date.now();
 if(now-lastRevisionCheck<45000)return false;
 refreshingRemote=true;lastRevisionCheck=now;
 try{
  const meta=await client.from('moneytracker_snapshots').select('updated_at').eq('user_id',user.id).maybeSingle();
  if(meta.error)throw meta.error;
  if(!meta.data?.updated_at||meta.data.updated_at===remoteRevision)return false;
  const next=await client.from('moneytracker_snapshots').select('data,updated_at').eq('user_id',user.id).maybeSingle();
  if(next.error)throw next.error;
  if(queued||saving||saveBlocked||A?.isBusy?.())return false;
  if(!next.data||!validateState(next.data.data))throw Error('Dados remotos em formato inválido');
  A.setState(next.data.data);
  remoteRevision=next.data.updated_at;
  setStatus('Atualizado de outro dispositivo · '+new Date(next.data.updated_at).toLocaleString('pt-BR'));
  A.notify('Carteira sincronizada automaticamente');
  return true;
 }catch(err){
  console.warn('MoneyTracker: não foi possível consultar atualizações remotas',err);
  return false;
 }finally{refreshingRemote=false;}
}
async function sync(){
 if(!user)return loginNeeded();
 if(queued){
  if(saveBlocked){A.notify('Conflito de versão. Seus dados locais foram preservados. Não feche esta aba.',true);return;}
  await sendPending();
  if(queued)return;
 }
 if(saving){A.notify('Sincronização em andamento.');return;}
 try{await remoteRead();A.notify('Dados sincronizados.');}
 catch(err){setStatus('Falha ao sincronizar: '+(err.message||err),true);}
}
async function reloadCloud(){
 if(!user)return;
 if(queued&&!confirm('Existem alterações que NÃO estão salvas. Se recarregar, perderá as alterações locais.'))return;
 queued=null;saveBlocked=false;
 await remoteRead();A.notify('Carteira recarregada da nuvem.');
}
async function logout(){
 if(root.MoneyTrackerExpenses?.isBusy?.()){A.notify('Aguarde o lançamento terminar de salvar.');return;}
 if(saving){A.notify('Salvamento em andamento.');return;}
 if(queued){
  if(saveBlocked){A.notify('Não é possível sair: as alterações ainda não foram salvas.',true);return;}
  await sendPending();
  if(queued){A.notify('Dados não salvos. Tente sincronizar novamente.',true);return;}
 }
 const result=await client.auth.signOut();
 if(result.error){A.notify('Não foi possível sair: '+result.error.message,true);return;}
 root.MoneyTrackerAI?.reset?.();
 user=null;remoteRevision=null;A.setState(E.newState());loginNeeded('Você saiu da conta.');
 setStatus('Sessão encerrada');
}
async function login(signup){
 if(!client){info('Serviço de autenticação não configurado.');return;}
 const email=el('mt7-email')?.value.trim()||'',password=el('mt7-password')?.value||'';
 if(!email||password.length<6){info('Preencha um e-mail válido e senha de no mínimo 6 caracteres.');return;}
 const b=el('mt7-login'),s=el('mt7-signup');b.disabled=true;s.disabled=true;
 info('Validando acesso…');
 try{
  const {data,error}=signup?await client.auth.signUp({email,password}):await client.auth.signInWithPassword({email,password});
  if(error)throw error;
  if(!data?.session||!data?.user){info('Confira o e-mail de confirmação antes de entrar.');return;}
  await enter(data.user);info('');
 }catch(err){info(err.message||String(err));}
 finally{b.disabled=false;s.disabled=false;}
}
async function quote(symbol){
 if(!user||!client)throw Error('Entre na conta para obter preços.');
 const {data,error}=await client.functions.invoke('moneytracker-quotes',{body:{symbol}});
 if(error){
  let msg=error.message||'Serviço de cotação indisponível';
  try{const details=await error.context?.json();if(details?.error)msg=details.error;}catch{}
  throw Error(msg);
 }
 if(!data||!(Number(data.price)>0))throw Error(data?.error||'Preço não encontrado.');
 return data;
}
async function ai(body){
 if(!user||!client)throw Error('Entre na conta para usar a análise por IA.');
 const {data,error}=await client.functions.invoke('moneytracker-ai',{body});
 if(error){
  let message=error.message||'Não foi possível acessar a IA.';
  let code='';
  try{
    const details=await error.context?.json();
    if(details?.error)message=String(details.error);
    if(details?.code)code=String(details.code);
    if(Array.isArray(details?.attempts)&&details.attempts.length){
      const diagnostics=details.attempts
        .slice(0,3)
        .filter(x=>/^gemini-[a-z0-9.-]+$/i.test(String(x?.model||''))&&Number.isInteger(Number(x?.status)))
        .map(x=>String(x.model)+' (HTTP '+String(x.status)+')');
      if(diagnostics.length)message+=' Tentativas: '+diagnostics.join(', ')+'.';
    }
  }catch(_){}
  const exception=new Error(message);exception.code=code;throw exception;
 }
 if(!data)throw Error('A IA não retornou uma resposta.');
 return data;
}
async function init(){
 if(!authBound){authBound=true;const form=el('mt7-auth-form');if(form)form.addEventListener('submit',event=>{event.preventDefault();login(false);});
 el('mt7-signup')?.addEventListener('click',()=>login(true));
 el('mt7-auth-retry')?.addEventListener('click',()=>init());
 el('mt7-reset')?.addEventListener('click',requestPasswordReset);
 el('mt7-recovery-form')?.addEventListener('submit',saveNewPassword);}
 const cfg=root.MT_CONFIG;
 if(!cfg?.supabaseUrl||!cfg?.supabasePublishableKey){
  loginNeeded('Configuração de acesso indisponível. Verifique o arquivo config.js.');return;
 }
 if(!root.supabase?.createClient){
  loginNeeded('Biblioteca Supabase não carregada. Abra no Chrome com internet.');return;
 }
 if(!client){
  client=root.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{
   auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}
  });
  client.auth.onAuthStateChange((event,session)=>{if(event==='PASSWORD_RECOVERY'&&session){recoveryEvent=true;recoveryActive=true;recoveryForm(true);}});
 }
 authForm(false);info('Restaurando sua sessão salva…');
 try{
  const {data,error}=await client.auth.getSession();
  if(error)throw error;
  if(linkError){loginNeeded('Link inválido ou expirado. Solicite uma nova recuperação de senha.');return;}
  if(!data?.session){loginNeeded(recoveryLink?'Link inválido ou expirado. Solicite uma nova recuperação de senha.':'');return;}
  const verified=await client.auth.getUser();
  if(verified.error||!verified.data?.user)throw verified.error||Error('Sessão inválida.');
  if(recoveryEvent||recoveryLink){recoveryActive=true;recoveryForm(true);return;}
  await enter(verified.data.user);
 }catch(err){
  const hasSaved=await client.auth.getSession().then(r=>!!r.data?.session).catch(()=>false);
  if(hasSaved){
    A.loginNeeded();authForm(false);
    info('Não foi possível conectar à sua carteira: '+(err.message||err)+'. Toque em Tentar novamente. Sua sessão não foi descartada.');
    if(el('mt7-auth-retry'))el('mt7-auth-retry').hidden=false;
  }else loginNeeded(err.message||'Faça login novamente.');
 }
}
root.MoneyTrackerCloudV7=Object.assign(cloud,{expenseContext:()=>({client,user}),scheduleSave,sync,refreshIfChanged,hasUnsaved:()=>!!queued||saving||saveBlocked,logout,quote,ai,reloadCloud});
init();
})(window);