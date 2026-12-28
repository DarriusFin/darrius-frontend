'use strict';
(() => {
 const $=id=>document.getElementById(id);
 const API=(window.API_BASE||'https://api.darrius.ai').replace(/\/+$/,'');
 let saved;try{saved=localStorage.getItem('darrius_language');}catch(_){}
 let lang=(new URLSearchParams(location.search).get('lang')||saved||'en').startsWith('zh')?'zh':'en';
 let ledger=null, agreementDocument=null, agreementChecked=false;
 let account=null, user=null, busy=false, cooldown=0, requestedUser='', generation=0;
 const T=(zh,en)=>lang==='zh'?zh:en;
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const errors=()=>({location_confirmation_required:T('服务地资料已变更，请刷新后重新核对。','Service details changed. Refresh and check again.'),agreement_intake_unavailable:T('安全资料服务尚未开放，请稍后重试。','Secure intake is not available yet.'),agreement_draft_changed:T('资料已更新，请关闭表单后重新打开。','The draft changed. Close and reopen the form.'),intake_ftin_or_reason_required:T('请填写外国税号，或仅填写无法提供的理由。','Provide either an FTIN or its omission reason.'),intake_service_allocation_required:T('请说明美国及境外服务的时间分配。','Describe the allocation of U.S. and foreign services.'),invalid_intake_conditional_us_tax:T('如需填写美国税号，请选择类型、填写9位号码及适用依据。','For a required U.S. TIN, select its type and enter nine digits and the applicable basis.'),agreement_signing_unavailable:T('新版协议可供阅读，安全签署流程准备完成后开放。请勿通过邮件发送完整证件号码或税号。','The updated agreement is available to read. Signing will open when the secure workflow is ready. Do not email full identity or tax numbers.'),agreement_identity_required:T('请完整填写身份、通知邮箱和签署人信息。','Complete your identity, notice email and signer details.'),agreement_existing_acceptance_requires_review:T('已有签署记录。修改身份或协议类别请联系管理员核对。','A signing record already exists. Contact an administrator to correct identity or agreement category.'),agreement_not_configured:T('正式协议尚未发布，暂不能站内签署。可联系管理员洽谈审核。','The agreement is not yet published. Contact an administrator about manual qualification.'),agreement_confirmation_required:T('协议版本已变更，请重新阅读并确认。','The agreement changed. Read and accept the current version.'),verification_failed:T('验证码无效或已过期，请输入最新验证码。','The code is invalid or expired. Enter the latest code.'),authentication_required:T('登录已过期，请重新登录。','Your session has expired. Please sign in again.'),referral_unavailable:T('推荐资料暂时无法读取，请稍后重试。','Referral details are temporarily unavailable. Please retry.'),invalid_origin:T('请求来源未获允许，请从正式页面重试。','This origin is not allowed. Retry from the official page.')});
 function message(text){$('message').textContent=text;}
 async function api(path,body,binary=false){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{const response=await fetch(API+path,{credentials:'include',cache:'no-store',signal:controller.signal,...(body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});if(response.ok&&binary)return await response.blob();let data={};try{data=await response.json();}catch(_){}
   if(!response.ok){const error=new Error(errors()[data.error]||(String(data.error||'').startsWith('invalid_intake')?T('请检查身份、邮箱和税务字段的格式及必填项目。','Check the identity, email and tax fields and required information.'):null)||(response.status===404?T('此功能尚未部署到正式后端。登录服务仍可使用。','This feature has not been deployed to the live API yet. Sign-in remains available.'):T('请求失败，请稍后重试。','Request failed. Please try again.')));error.status=response.status;error.code=data.error;throw error;}return data;
  }catch(error){if(error.name==='AbortError'||error instanceof TypeError)throw new Error(T('无法连接账户服务，请检查网络后重试。','Unable to reach the account service. Check your connection and retry.'));throw error;}finally{clearTimeout(timer);}
 }
 function controls(){ $('send').disabled=busy||Date.now()<cooldown;$('verify').disabled=busy;$('logout').disabled=busy;$('send').textContent=Date.now()<cooldown?T('稍后重发','Resend in')+' '+Math.ceil((cooldown-Date.now())/1000)+'s':T('发送验证码','Send verification code'); }
 function signedOut(){generation++;agreementDocument=null;agreementChecked=false;user=null;account=null;ledger=null;requestedUser='';$('account').innerHTML='';$('account').hidden=true;$('login').hidden=false;$('logout').hidden=true;$('verifyForm').hidden=true;$('otp').value='';}
 function render(){
  document.documentElement.lang=lang==='zh'?'zh-CN':'en';document.title=T('DarriusAI · 推荐人中心','DarriusAI · Referral Center');$('languageLabel').textContent=T('中文','English');$('language').setAttribute('aria-label',T('选择语言','Select language'));
  $('dashboard').href='index.html?lang='+lang;$('dashboard').textContent=T('← 返回主界面','← Back to Dashboard');$('logout').textContent=T('退出登录','Sign out');$('title').textContent=T('推荐人中心','Referral Center');$('intro').textContent=T('使用您的 DarriusAI 账户管理推荐人申请与邀请信息。','Manage affiliate applications and invitation details with your DarriusAI account.');
  $('loginTitle').textContent=T('登录账户','Sign in');$('loginHelp').textContent=T('输入已注册的用户 ID，验证码将发送至账户绑定的邮箱。','Enter your registered User ID. A verification code will be sent to the email on your account.');$('userLabel').textContent=T('用户 ID','User ID');$('codeLabel').textContent=T('6 位验证码','6-digit verification code');$('verify').textContent=T('验证并登录','Verify and sign in');$('register').textContent=T('还没有账户？前往注册与订阅','New here? Go to registration and subscriptions');$('register').href='account.html?lang='+(lang==='zh'?'zh-CN':'en');$('footer').textContent=T('账户身份由登录会话验证。','Your account identity is verified by your sign-in session.');controls();
  if(user)renderAccount();
 }
 function renderLedger(){
  let h='<section class="card"><h2>'+T('绑定与佣金','Referrals and commissions')+'</h2>';
  if(!ledger)return h+'<p>'+T('推荐账本尚未开放或暂时无法读取，请稍后刷新。','The referral ledger is not available yet. Please refresh later.')+'</p></section>';
  const states={PENDING:T('等待发放','Pending'),APPLYING:T('正在处理','Processing'),GRANTED:T('已发放','Granted'),REVIEW:T('待人工核对','Under review'),AVAILABLE:account?.settlement_ready?T('待结算','Awaiting settlement'):T('已累计，待资料核验','Accrued, pending verification'),PAID:T('已结清','Settled')};
  if(ledger.binding)h+='<p>'+T('已绑定推荐关系：','Referral linked: ')+esc(ledger.binding.referral_id)+'</p>';
  if(ledger.binding&&ledger.referral_offer?.discount_percent===20)h+='<p>'+(
    ledger.binding.first_paid_at?T('已有首次付款记录，不再享受首次付款八折。','A first payment is already recorded; the first-payment discount is no longer available.'):
    T('首付八折：继续订阅时自动核验并应用，请在付款页核对优惠金额。','First payment: 20% off, subject to verification when you continue checkout. Check the discount on the payment page.'))+'</p>';
  if(ledger.reward)h+='<p>'+T('额外订阅天数：','Bonus subscription days: ')+ledger.reward.days+' · '+esc(states[ledger.reward.state]||ledger.reward.state)+'</p>';
  h+='<h3>'+T('佣金明细','Commission details')+'</h3>';
  if(!ledger.commissions.length)h+='<p>'+T('暂无已入账佣金。','No recorded commissions yet.')+'</p>';
  else h+='<div style="overflow:auto"><table><thead><tr><th>'+T('来源用户（匿名）','Source (anonymous)')+'</th><th>USD</th><th>'+T('状态','Status')+'</th></tr></thead><tbody>'+ledger.commissions.map(c=>'<tr><td>'+esc(c.referral_id)+'</td><td>'+esc((c.amount/100).toFixed(2))+'</td><td>'+esc(states[c.status]||c.status)+'</td></tr>').join('')+'</tbody></table></div>';
  h+='<h3>'+T('绑定用户','Referred accounts')+'</h3><p>'+T('仅显示匿名编号，不显示用户名或邮箱。','Only anonymous IDs are shown; usernames and emails remain private.')+'</p>';
  for(const r of ledger.referrals)h+='<p>'+esc(r.referral_id)+' · '+(r.first_paid_at?T('首次付款：','First payment: ')+esc(r.first_paid_at.slice(0,10)):T('等待首次付款','Awaiting first payment'))+'</p>';
  return h+'</section>';
 }
 function renderAccount(){
  const names={NOT_APPLIED:T('尚未申请','Not applied'),PENDING:T('等待审核','Pending review'),APPROVED:T('已通过','Approved'),SUSPENDED:T('资格暂停','Suspended'),REJECTED:T('申请未通过','Not approved'),LEGACY_REVIEW_REQUIRED:T('需要重新审核','Re-review required')};
  $('account').hidden=false;$('login').hidden=true;$('logout').hidden=false;
  let html=`<section class="card"><div class="summary"><div><span>${T('当前登录账户','Signed-in account')}</span><strong>${esc(user)}</strong></div><div><span>${T('推荐人资格','Affiliate status')}</span><strong>${account?esc(names[account.affiliate_status]||account.affiliate_status):T('待加载','Awaiting details')}</strong></div></div></section>`;
  if(account){html+=`<section class="card"><h2>${T('推荐计划','Referral program')}</h2><p>${T('新老客户的返佣期统一为 24 个自然月，均从各自首次符合条件的付款时刻起算。延长期仅适用于 2026 年 12 月 19 日 20:22:42 UTC 起的付款，不补算此前账单。到期前的合格付款按扣除税费后的净订阅收入计佣 30%。取消、恢复或更换套餐不重新起算。每月结算，无最低金额。','For new and existing referrals, the 24-calendar-month window starts at each customer’s first qualifying payment. The extension applies only to payments captured from Dec 19, 2026 at 20:22:42 UTC. Earlier invoices are unchanged. Earn 30% of net subscription receipts on eligible payments before the cutoff, excluding tax. Cancellations, reactivations and plan changes do not reset the window. Settlements are monthly with no minimum.')}</p>`;
   html+='<p>'+((account.terms?.discount_percent===20)?T('绑定有效推荐码后，所有套餐首次实际付款享八折；不再因推荐码赠送天数，套餐自带赠送天数保留。已绑定但从未付款的用户也适用。','Valid referral codes give 20% off the first actual payment on all plans. No extra referral days are awarded; plan trial days remain unchanged. Already-linked customers who have never paid are also eligible.'):T('推荐优惠以付款页展示和账户记录为准。','See checkout and your account record for applicable referral benefits.'))+'</p>';
   if(account.affiliate_status==='NOT_APPLIED'||account.affiliate_status==='REJECTED')html+=`<p>${T('内部审核通过后即可获得推荐码和链接。协议、身份、收款和税务资料须在结算前审核通过。','Get your code and link after staff approval. Agreement, identity, payout and tax checks are required before settlement.')}</p><button id="apply" class="primary">${account.affiliate_status==='REJECTED'?T('重新提交申请','Resubmit application'):T('提交推荐人申请','Apply to become an affiliate')}</button>`;
   else if(account.affiliate_status==='PENDING')html+=`<p>${T('申请已提交，等待内部审核。审核通过后即可分享推荐码和链接。','Awaiting staff approval. Your code and link will be available after review.')}</p>`;
   if(account.affiliate_status==='LEGACY_REVIEW_REQUIRED')html+='<p>'+T('历史推荐人资料已保留。完成内部重新审核后，才能启用邀请功能。','Your historical affiliate record is preserved. Invitations require a new staff review.')+'</p>';
   if(account.affiliate_status==='APPROVED'){
    if(account.referral_code){
     const link=new URL('account.html',location.href);
     link.searchParams.set('ref',account.referral_code);
     link.searchParams.set('lang',lang);
     html+='<h3>'+T('推荐已开通','Referrals enabled')+'</h3>'+
       '<label for="refCode">'+T('推荐码','Referral code')+'</label><input id="refCode" readonly value="'+esc(account.referral_code)+'"><button id="copyCode">'+T('复制推荐码','Copy code')+'</button>'+
       '<label for="invite">'+T('邀请链接','Invitation link')+'</label><input id="invite" readonly value="'+esc(link.href)+'"><button id="copy">'+T('复制链接','Copy link')+'</button>';
    }
    const reason=account.settlement_blocker;
    html+='<h3>'+T('佣金结算','Commission settlement')+'</h3><p>'+
      (account.settlement_ready?T('结算资料已通过审核，财务将在结算时复核。','Documents approved. Finance will recheck them at settlement.'):
       T('符合条件的佣金照常累计，资料审核通过后才能结算。','Eligible commissions accrue while verification is pending. ')+
       (reason==='payout_approval_required'||reason==='payout_documents_incomplete'?
        T('请在下方查看或补齐收款资料和税表。','Check your bank and tax details below.'):
        T('请确认协议已签署，并等待身份和税务核验。','Check your agreement and await identity and tax verification.')))+'</p>';
   }
   const packet=account.packet;
   const pending=packet?.signature_state&&packet.activation_ready===false;
   const item=packet?.prepared;
   if(pending){
    if(item?.location&&!item.location.confirmed){
     html+='<form id="locationForm"><h3>'+T('确认服务地','Confirm service location')+'</h3><p>'+T('请核对已保存的资料。如有变化，请先联系我们更正，无需重签原协议。','Review the details on file. Contact us to correct any changes before confirming. No new agreement signature is needed.')+'</p>'+locationFields(item.location)+'<button type="submit" class="primary">'+T('提交服务地确认','Confirm service details')+'</button><p role="status" id="locationStatus"></p></form>';
    }else{
     html+='<p>'+ (item?.location?.confirmed?T('服务地已确认。','Service details confirmed. '):'')+
        (packet.signature_state==='EXECUTED'?T('双方已签署。请在下方查看收款与税表状态，已通过的资料无需重复提交。','Both parties signed. Check payout and tax status below. Approved details need no resubmission.'):T('本人已签署，等待公司会签。','You signed. Awaiting company countersignature.'))+'</p>';
    }
   }
   if(account.affiliate_status==='APPROVED'&&!account.referral_code)html+='<button id="issueCode" class="primary">'+T('领取推荐码和链接','Get referral code and link')+'</button>';
   if(packet?.template_changed)html+='<p class="notice">'+T('未签署的草稿使用旧版协议。请阅读新版协议并重新提交签署资料，历史签署记录仍可下载。','Your unsigned draft uses an earlier agreement. Review the new version and resubmit your details. Signed records remain available.')+'</p>';
   if(account.packetFailed)html+='<p>'+T('签署状态暂时无法读取，请刷新重试。','Signing status unavailable. Please refresh.')+'</p>';
   if(['PENDING','APPROVED'].includes(account.affiliate_status)&&!account.settlement_ready&&!packet?.signature_state&&(!account.agreement_verified||account.qualification_method==='MANUAL_REVIEW'))html+='<button id="readAgreement">'+T('阅读并确认推荐人协议','Read and accept affiliate agreement')+'</button><div id="agreementPanel"></div>';
   if(account.qualification_method==='MANUAL_REVIEW')html+='<p>'+T('认证方式：人工洽谈审核','Qualification: manual review')+'</p>';

   html+='</section>'+renderLedger();
  }
  html+=`<p><a href="payout.html?lang=${lang}">${T('银行收款与税务资料','Bank and tax details')}</a></p><button id="refresh">${T('刷新账户资料','Refresh account details')}</button>`;$('account').innerHTML=html;
  $('refresh').addEventListener('click',()=>run(refresh));$('apply')?.addEventListener('click',()=>run(async()=>{await api('/api/referral/account/application',{});await refresh();message(T('申请已提交。','Application submitted.'));}));
  $('locationForm')?.addEventListener('submit',event=>{
   event.preventDefault();
   const form=event.currentTarget,row=account.packet.prepared;
   if(!form.elements.locationConfirmed.checked)return;
   run(async()=>{
    const status=$('locationStatus');
    status.textContent=T('正在保存…','Saving…');
    try{
     await api('/api/referral/account/agreement/prepared/'+Number(row.id)+'/service-location',{confirmed:true,digest:row.location.digest});
    }catch(e){status.textContent=e.message;throw e;}
    await refresh();
    message(T('服务地确认已保存。','Service details confirmed.'));
   });
  });
  $('issueCode')?.addEventListener('click',()=>run(async()=>{await api('/api/referral/account/code',{});await refresh();}));
  const receiptsButton=document.createElement('button');receiptsButton.id='agreementReceipts';receiptsButton.textContent=T('协议签署记录与下载','Agreement records and downloads');$('account').appendChild(receiptsButton);
  const receiptsPanel=document.createElement('div');receiptsPanel.id='agreementReceiptsPanel';$('account').appendChild(receiptsPanel);
  receiptsButton.addEventListener('click',()=>run(loadReceipts));
  if(agreementDocument&&$('agreementPanel'))renderAgreement();
  $('readAgreement')?.addEventListener('click',()=>run(async()=>{const current=generation;const data=await api('/api/referral/account/agreement');if(current!==generation)return;agreementDocument=data;agreementChecked=false;renderAgreement();}));
  $('copyCode')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('refCode').value);message(T('推荐码已复制。','Code copied.'));}catch(_){$('refCode').select();message(T('请复制选中的推荐码。','Copy the selected code.'));}});
  $('copy')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('invite').value);message(T('邀请链接已复制。','Invitation link copied.'));}catch(_){$('invite').select();message(T('请复制选中的链接。','Please copy the selected link.'));}});
 }
 function renderAgreement(){const document=agreementDocument;
   if(document.format==='packets'){renderPacketChoices();return;}
   if(document.format==='packet'){renderPacket();return;}
   $('agreementPanel').innerHTML='<h3>'+T('协议版本：','Agreement version: ')+esc(document.version)+'</h3><pre style="white-space:pre-wrap;max-height:400px;overflow:auto">'+esc(document.text)+'</pre><label><input id="agreementAccepted" type="checkbox"> '+T('我已阅读并同意本版本协议','I have read and agree to this version of the agreement')+'</label><button id="confirmAgreement" disabled>'+T('确认签署','Confirm acceptance')+'</button>';
   $('agreementAccepted').addEventListener('change',()=>{agreementChecked=$('agreementAccepted').checked;$('confirmAgreement').disabled=!agreementChecked;});
   $('confirmAgreement').addEventListener('click',()=>run(async()=>{if(!$('agreementAccepted').checked)return;await api('/api/referral/account/agreement',{accepted:true,version:document.version,digest:document.digest});await refresh();message(T('协议确认已保存，邀请功能仍需资格审核通过。','Acceptance saved. Invitations also require approval.'));}));
   $('agreementAccepted').checked=agreementChecked;$('confirmAgreement').disabled=!agreementChecked;
 }
 function downloadFile(bytes,type,name){const url=URL.createObjectURL(new Blob([bytes],{type}));const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
 function downloadPacket(doc){downloadFile(Uint8Array.from(atob(doc.pdf_base64),c=>c.charCodeAt(0)),'application/pdf','Darrius-'+doc.version+'.pdf');}
 function renderPacketChoices(){
  $('agreementPanel').innerHTML='<p>'+T('请按美国联邦税务身份选择，不按国籍或银行所在地选择。','Choose your U.S. federal tax status, not your nationality or bank location.')+'</p><label for="agreementCategory">'+T('税务身份','Tax status')+'</label><select id="agreementCategory"><option value="">'+T('请选择','Select')+'</option><option value="US">'+T('美国税务人士','U.S. tax person')+'</option><option value="NON_US">'+T('非美国税务人士','Non-U.S. tax person')+'</option></select><button id="loadPacket">'+T('打开对应协议','Open agreement')+'</button>';
  $('loadPacket').addEventListener('click',()=>run(async()=>{const category=$('agreementCategory').value;if(!category)return;const current=generation;const data=await api('/api/referral/account/agreement?category='+encodeURIComponent(category));if(current!==generation)return;agreementDocument=data;renderAgreement();}));
 }

 async function openIntake(doc){
  const current=generation, saved=await api('/api/referral/account/agreement/intake');
  if(current!==generation||agreementDocument!==doc||!$('agreementPanel'))return;
  $('intakeForm')?.remove();
  const form=document.createElement('form');form.id='intakeForm';form.autocomplete='off';
  const labels={tax_reporting_name:['税表姓名（与法定姓名不同时填写）','Tax-reporting name (if different)'],legal_name:['法定姓名／实体名称','Legal name'],address:['完整地址（含国家）','Full address including country'],notice_email:['合同通知邮箱','Notice email'],signer_name:['拟签署人姓名（本次仅保存资料）','Proposed signer name (draft only)'],signer_title:['实体签署人职务','Entity signer title'],entity_type:['实体类型','Entity type'],formation_jurisdiction:['实体成立司法辖区','Formation jurisdiction'],tax_residence:['税务居民国家／地区','Country of tax residence'],identity_type:['政府身份证件类型／实体登记类型','Government ID / entity registration type'],identity_issuer:['证件／登记签发国家或地区','Issuing country or jurisdiction'],identity_number:['完整证件／实体登记号码','Complete identity / registration number'],ftin_issuer:['外国税号签发国家／地区','FTIN issuing jurisdiction'],ftin:['完整外国税号（如适用）','Full FTIN (if applicable)'],ftin_omission_reason:['未提供外国税号的理由（与税号二选一）','FTIN omission reason (instead of FTIN)'],us_tin_basis:['美国税号适用依据（如填写号码则必填）','Basis for a required U.S. TIN'],service_countries:['实际提供推荐服务的国家／地区','Countries where services are physically performed'],service_period:['服务时间／计划期间','Service dates / planned period'],service_allocation:['美国及境外服务分配说明','Allocation of U.S. and foreign services'],tax_number:['完整美国税号','Full U.S. taxpayer number']};
  const limits={address:1000,notice_email:254,signer_title:100,entity_type:100,formation_jurisdiction:100,tax_residence:100,identity_type:100,identity_issuer:100,identity_number:100,ftin_issuer:100,ftin:100,ftin_omission_reason:1000,us_tin_basis:1000,service_countries:1000,service_period:500,service_allocation:1000,tax_number:64};
  const field=(key,required=false)=>'<label for="intake_'+key+'">'+T(...labels[key])+'</label><input id="intake_'+key+'" name="'+key+'" maxlength="'+(limits[key]||200)+'" '+(key==='notice_email'?'type="email"':'type="text"')+' autocomplete="off" '+(required?'required':'')+'>';
  form.innerHTML='<h3>'+T('协议资料草稿','Agreement details draft')+'</h3><p>'+T('草稿仅用于后续签约和结算审核。资料加密保存；已保存的号码不回显。修改时请完整重新填写。请勿在此填写银行信息。','This draft supports signing and settlement review. Details are encrypted and saved numbers are not displayed again. Re-enter all details when replacing a draft. Do not enter bank information here.')+'</p><p>'+T('当前草稿版本：','Current draft version: ')+Number(saved.version)+'</p><label for="intake_person_type">'+T('申请主体','Applicant type')+'</label><select name="person_type" id="intake_person_type"><option value="individual">'+T('个人','Individual')+'</option><option value="entity">'+T('实体','Entity')+'</option></select>'+['legal_name','address','notice_email'].map(k=>field(k,true)).join('')+'<details><summary>'+T('税表姓名与法定姓名不同？','Different tax-reporting name?')+'</summary>'+field('tax_reporting_name')+'</details>'+'<fieldset id="intake_entity" hidden disabled><legend>'+T('实体信息','Entity details')+'</legend>'+['entity_type','formation_jurisdiction','signer_name','signer_title'].map(k=>field(k,true)).join('')+'</fieldset>';
  if(doc.category==='NON_US')form.innerHTML+=['tax_residence','identity_type','identity_issuer','identity_number'].map(k=>field(k,true)).join('')+'<p>'+T('可使用有效政府身份证件，护照并非必选。美国税号仅在适用IRS表格说明要求时填写，否则留空或填写N/A。','An acceptable government-issued ID may be used; a passport is not mandatory. Provide a U.S. TIN only if required by applicable IRS instructions; otherwise leave blank or enter N/A.')+'</p>'+'<label><input type="checkbox" id="omitFTIN"> '+T('无法提供外国税号，改为说明原因','I cannot supply an FTIN and will explain why')+'</label>'+field('ftin_issuer')+field('ftin')+field('ftin_omission_reason');
  form.innerHTML+='<label for="intake_tax_number_type">'+T('美国税号类型','U.S. TIN type')+'</label><select name="tax_number_type" id="intake_tax_number_type">'+(doc.category==='NON_US'?'<option value="">'+T('不适用','Not applicable')+'</option>':'')+'<option>SSN</option><option>ITIN</option><option>EIN</option></select>'+field('tax_number',doc.category==='US');
  if(doc.category==='NON_US')form.innerHTML+=field('us_tin_basis')+field('service_countries',true)+field('service_period',true)+'<label for="intake_us_services">'+T('是否包含在美国境内实际提供的服务？','Will any services be physically performed in the U.S.?')+'</label><select id="intake_us_services" name="us_services" required><option value="">'+T('请选择','Select')+'</option><option value="no">'+T('否','No')+'</option><option value="yes">'+T('是（需事先书面批准）','Yes (prior written approval required)')+'</option></select>'+field('service_allocation');
  form.innerHTML+='<p id="intakeTaxForm"></p><label><input type="checkbox" name="confirmed" required> '+(doc.category==='NON_US'?T('我确认资料真实且完整。本次仅保存草稿，IRS税表和服务地认证仍须单独提交及审核。','I confirm these details are accurate and complete. This only saves a draft; IRS forms and service-location certification require separate submission and review.'):T('我确认资料真实且完整。本次仅保存草稿，W-9税表仍须单独提交及审核。','I confirm these details are accurate and complete. This only saves a draft; Form W-9 requires separate submission and review.'))+'</label><button type="submit">'+T('加密保存资料草稿','Save encrypted draft')+'</button><button type="button" id="cancelIntake">'+T('清空并关闭','Clear and close')+'</button>';
  $('agreementPanel').appendChild(form);$('openIntake').disabled=true;
  const toggle=(key,visible)=>{
   const input=form.elements[key];
   input.disabled=!visible;input.hidden=!visible;input.required=visible;
   form.querySelector('label[for="intake_'+key+'"]').hidden=!visible;
  };
  const sync=()=>{
   if(doc.category==='NON_US'){
    const omit=$('omitFTIN').checked;
    toggle('ftin_issuer',!omit);toggle('ftin',!omit);toggle('ftin_omission_reason',omit);
    const tin=!!form.elements.tax_number_type.value;
    toggle('tax_number',tin);toggle('us_tin_basis',tin);
    toggle('service_allocation',form.elements.us_services.value==='yes');
   }
   const entity=form.elements.person_type.value==='entity';$('intake_entity').disabled=!entity;$('intake_entity').hidden=!entity;$('intakeTaxForm').textContent=T('另行提交税表：','Separate tax form: ')+(doc.category==='US'?'W-9':entity?'W-8BEN-E':'W-8BEN');};sync();form.addEventListener('change',sync);
  const clear=()=>{form.reset();form.remove();if($('openIntake'))$('openIntake').disabled=false;};
  $('cancelIntake').addEventListener('click',()=>{if(!busy)clear();});
  form.addEventListener('submit',e=>{e.preventDefault();run(async()=>{const data=Object.fromEntries(new FormData(form));Object.assign(data,{category:doc.category,version:saved.version,document_version:doc.version,digest:doc.digest,confirmed:form.elements.confirmed.checked,tax_form:doc.category==='US'?'W9':form.elements.person_type.value==='entity'?'W8BENE':'W8BEN'});if(data.person_type==='individual')data.signer_name=data.legal_name;if(doc.category==='NON_US')data.us_services=form.elements.us_services.value==='yes';await api('/api/referral/account/agreement/intake',data);clear();if(current===generation)message(T('资料草稿已加密保存。请继续完成协议签署与结算审核。','Encrypted draft saved. Signing and settlement checks are still required.'));});});
  form.scrollIntoView({block:'start'});
 }


 function locationFields(location){
  const f=location.facts;
  const rows=[[T('税务居民地','Tax residence'),f.tax_residence],[T('实际服务地','Physical service locations'),f.service_countries],
   [T('服务期间','Service period'),f.service_period],[T('在美国境内提供服务','Work performed in the U.S.'),f.us_services?T('是','Yes'):T('否','No')]];
  if(f.service_allocation)rows.push([T('时间分配','Allocation'),f.service_allocation]);
  return '<fieldset><legend>'+T('服务地声明','Service location declaration')+'</legend>'+
   rows.map(([key,value])=>'<p>'+key+' <strong>'+esc(value)+'</strong></p>').join('')+
   '<label><input type="checkbox" name="locationConfirmed" required> '+esc(location.statement[lang])+'</label></fieldset>';
 }
 function preparedSigningForm(row){
  const old=$('preparedSignForm');if(old)old.remove();
  const oldStatus=$('preparedSignStatus');if(oldStatus)oldStatus.remove();
  const form=document.createElement('form');form.id='preparedSignForm';
  form.innerHTML='<h3>'+T('签署已下载的协议','Sign the downloaded agreement')+'</h3><p>'+esc(row.number)+'</p><p>'+T('请先阅读完整 PDF，核对所有资料。此次签署将绑定该文件；公司会签和资料核验完成后才可结算。','Read the complete PDF and verify all details. Your signature will bind to this file. Company countersignature and verification are required before settlement.')+'</p><label>'+T('输入资料草稿中的拟签署人姓名','Type the proposed signer name from your draft')+'<input name="signer_name" maxlength="200" required autocomplete="off"></label><label><input name="details" type="checkbox" required> '+T('我已核对下载文件中的全部资料，确认准确并具有签署权限。','I reviewed the downloaded file, confirm its details are accurate, and have authority to sign.')+'</label><label><input name="intent" type="checkbox" required> '+T('我已阅读并同意完整协议，愿意以电子方式签署并保存记录。','I have read and agree to the complete agreement and intend to sign electronically and retain the record.')+'</label><button type="submit">'+T('确认本人签署','Confirm my signature')+'</button>';
  if(row.location&&!row.location.confirmed)form.querySelector('button[type=submit]').insertAdjacentHTML('beforebegin',locationFields(row.location));
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent=T('暂不签署','Not now');cancel.addEventListener('click',()=>{if(!busy){form.reset();form.remove();}});form.appendChild(cancel);$('agreementPanel').appendChild(form);
  const hint=document.createElement('p');hint.className='muted';hint.textContent=T('姓名须与资料草稿中的拟签署人姓名完全一致，包括大小写和空格。','Match the proposed signer name in your draft exactly, including capitalization and spaces.');form.querySelector('input[name="signer_name"]').after(hint);
  const status=document.createElement('p');status.id='preparedSignStatus';status.className='signing-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');status.tabIndex=-1;status.hidden=true;form.after(status);
  const feedback=(text,state)=>{status.textContent=text;status.dataset.state=state;status.hidden=false;status.scrollIntoView({block:'nearest'});};
  form.addEventListener('submit',e=>{
   e.preventDefault();
   if(busy){feedback(T('正在处理请求，请稍候再试。','Another request is in progress. Please wait and try again.'),'pending');return;}
   const payload={pdf_sha256:row.pdf_sha256,signer_name:form.elements.signer_name.value,details_confirmed:form.elements.details.checked,intent_to_sign:form.elements.intent.checked};
   if(form.elements.locationConfirmed)payload.location={confirmed:form.elements.locationConfirmed.checked,digest:row.location.digest};
   const submit=form.querySelector('button[type="submit"]'),label=submit.textContent;
   run(async()=>{
    form.setAttribute('aria-busy','true');form.querySelectorAll('input,button').forEach(el=>el.disabled=true);
    submit.textContent=T('正在提交签署…','Submitting signature…');feedback(T('正在提交签署，请稍候…','Submitting your signature. Please wait…'),'pending');
    try{
     await api('/api/referral/account/agreement/prepared/'+Number(row.id)+'/sign',payload);
     form.reset();form.remove();
     const saved=T('本人签署已保存，等待公司会签及资格核验。','Your signature is saved, pending company countersignature and eligibility review.');
     feedback(saved,'success');message(saved);
     try{await loadReceipts();}catch(_){feedback(saved+' '+T('签署记录暂时无法刷新，请稍后点击“协议签署记录与下载”查看。','Signing records could not refresh. Open “Agreement signing records and downloads” later.'),'success');}
    }catch(error){
     const text=error.code==='agreement_identity_required'?T('签署人姓名与已保存的资料草稿不一致。请核对大小写、空格和姓名顺序，修改后重新确认签署。','The signer name does not match your saved draft. Check capitalization, spaces and name order, then confirm again.'):error.message;
     feedback(text,'error');
     if(error.code==='agreement_identity_required'){form.elements.signer_name.setAttribute('aria-invalid','true');form.elements.signer_name.setAttribute('aria-describedby',status.id);form.elements.signer_name.focus();}
    }finally{form.removeAttribute('aria-busy');form.querySelectorAll('input,button').forEach(el=>el.disabled=false);submit.textContent=label;}
   });
  });
  form.elements.signer_name.addEventListener('input',()=>form.elements.signer_name.removeAttribute('aria-invalid'));
 }
 function packetReader(doc){return '<div class="agreement-heading"><div><p class="eyebrow">'+T('推荐人协议','REFERRAL AGREEMENT')+'</p><h3>'+T('阅读协议，完成签署','Review and sign your agreement')+'</h3></div><span class="agreement-version">'+esc(doc.version)+'</span></div><p class="agreement-description">'+T('请先阅读英文协议原文，再填写资料。管理员生成专属文件后，您可下载核对并签署。','Read the original English agreement, then complete your details. Once your document is prepared, download it, verify the details and sign.')+'</p><ol class="agreement-steps"><li><b>01</b>'+T('阅读协议','Read agreement')+'</li><li><b>02</b>'+T('填写资料','Prepare details')+'</li><li><b>03</b>'+T('核对并签署','Review and sign')+'</li></ol><div class="agreement-toolbar"><button id="downloadPacket">'+T('下载协议原文 PDF','Download original PDF')+'</button><button id="changePacket" class="quiet">'+T('更改税务身份','Change tax status')+'</button></div><details class="agreement-reader"><summary>'+T('展开协议正文','Read agreement text')+'<span>'+T('英文原文 · 辅助阅读','English original · reading aid')+'</span></summary><pre tabindex="0">'+esc(doc.text)+'</pre></details>';}
 function renderPacket(){const doc=agreementDocument;
  if(doc.signing_available===false){
   $('agreementPanel').innerHTML=packetReader(doc)+(doc.intake_available?'':'<p class="notice">'+errors().agreement_signing_unavailable+'</p>');
   $('downloadPacket').addEventListener('click',()=>downloadPacket(doc));
   $('changePacket').addEventListener('click',()=>{agreementDocument={format:'packets'};renderAgreement();});
   if(doc.intake_available){const actions=document.createElement('div');actions.className='agreement-next';actions.innerHTML='<div><h4>'+T('继续协议流程','Continue your agreement')+'</h4><p>'+T('首次办理请填写资料；文件已生成时，可直接下载并进入签署。','Start with your details, or download your prepared document to continue signing.')+'</p></div><div class="agreement-toolbar"></div>';$('agreementPanel').appendChild(actions);const toolbar=actions.querySelector('.agreement-toolbar');const b=document.createElement('button');b.id='openIntake';b.textContent=T('填写签署前资料','Prepare agreement details');toolbar.appendChild(b);b.addEventListener('click',()=>run(()=>openIntake(doc)));
    const prepared=document.createElement('button');prepared.className='primary';prepared.textContent=T('下载待签署文件并继续','Download prepared file and continue');toolbar.appendChild(prepared);
    prepared.addEventListener('click',()=>run(async()=>{const gen=generation;const result=await api('/api/referral/account/agreement/prepared');if(gen!==generation)return;if(result.template_changed||(!result.signature_state&&result.prepared?.template_sha256&&result.prepared.template_sha256!==doc.digest)){message(T('草稿与所选协议版本不一致。请核对类别，阅读新版并重新填写签署资料。','The draft differs from the selected agreement. Check the category, review the current terms and resubmit your details.'));return;}if(!result.prepared){message(T('管理员尚未生成当前资料版本的待签署文件。','No prepared agreement is available for the current draft yet.'));return;}const row=result.prepared;const blob=await api('/api/referral/account/agreement/prepared/'+Number(row.id)+'/download',{},true);if(gen!==generation)return;downloadFile(blob,'application/pdf',row.number+'-unsigned.pdf');message(result.signature_state?T('协议文件已下载；已有签署，请在签署记录中查看当前状态。','Agreement downloaded. See signing records for the existing signature status.'):T('已下载待签署文件，尚未签署或生效。','Prepared file downloaded. It is unsigned and not executed.'));if(result.signing_available)preparedSigningForm(row);}));}return;
  }
  $('agreementPanel').innerHTML='<h3>'+esc(doc.version)+'</h3><p>'+T('协议正文为英文。请下载完整 PDF 阅读；下方文本供辅助阅读。提交仅记录您的签署，仍需公司签署及资格审核。','The agreement is in English. Download the full PDF; the text below is a reading aid. Submission records your signature only; company execution and eligibility review are still required.')+'</p><button id="downloadPacket">'+T('下载完整协议','Download full agreement')+'</button><button id="changePacket">'+T('重新选择税务身份','Change tax status')+'</button><pre style="white-space:pre-wrap;max-height:350px;overflow:auto">'+esc(doc.text)+'</pre><form id="packetSignForm"><label for="personType">'+T('申请主体','Applicant type')+'</label><select id="personType"><option value="individual">'+T('个人','Individual')+'</option><option value="entity">'+T('实体','Entity')+'</option></select>'+[['legal_name',T('法定姓名或实体名称','Legal name'),200],['address',T('完整地址（含国家）','Full address including country'),1000],['notice_email',T('合同通知邮箱','Notice email'),254],['signer_name',T('签署人完整姓名（输入即表示签署意愿）','Signer full name (typed with intent to sign)'),200]].map(([key,label,max])=>'<label for="sign_'+key+'">'+label+'</label><input id="sign_'+key+'" maxlength="'+max+'" '+(key==='notice_email'?'type="email"':'type="text"')+' required>').join('')+'<div id="entityFields" hidden>'+[['entity_type',T('实体类型','Entity type')],['formation_jurisdiction',T('成立司法辖区','Formation jurisdiction')],['signer_title',T('签署人职务','Signer title')]].map(([key,label])=>'<label for="sign_'+key+'">'+label+'</label><input id="sign_'+key+'" maxlength="100">').join('')+'</div><label><input type="checkbox" id="confirmTax" required> '+T('我确认所选税务身份及所填资料准确；代表实体时具有签署权限。','I confirm my selected tax status and information, and my authority if signing for an entity.')+'</label><label><input type="checkbox" id="confirmIntent" required> '+T('我已阅读并同意完整协议及补充条款，同意以电子方式签署并保存记录。','I have read and accept the full agreement and supplement, and intend to sign electronically and retain the record.')+'</label><p>'+T('请勿在此填写完整税号、身份证号码或银行账号。','Do not enter full tax, identity or bank account numbers here.')+'</p><button type="submit">'+T('提交本人签署','Submit my signature')+'</button></form>';
  $('downloadPacket').addEventListener('click',()=>downloadPacket(doc));
  $('changePacket').addEventListener('click',()=>{agreementDocument={format:'packets'};renderAgreement();});
  $('personType').addEventListener('change',()=>{const entity=$('personType').value==='entity';$('entityFields').hidden=!entity;$('entityFields').querySelectorAll('input').forEach(x=>x.required=entity);});
  $('packetSignForm').addEventListener('submit',e=>{e.preventDefault();run(async()=>{const data={accepted:true,category:doc.category,version:doc.version,digest:doc.digest,person_type:$('personType').value,intent_to_sign:$('confirmIntent').checked,tax_status_confirmed:$('confirmTax').checked};for(const key of ['legal_name','address','notice_email','signer_name','entity_type','formation_jurisdiction','signer_title'])data[key]=$('sign_'+key).value;await api('/api/referral/account/agreement',data);await refresh();await loadReceipts();message(T('您的签署已保存，等待公司会签及结算资料审核。','Your signature is saved, pending countersignature and settlement review.'));});});
 }
 async function loadReceipts(){const current=generation;const data=await api('/api/referral/account/agreement/receipts');if(current!==generation||!$('agreementReceiptsPanel'))return;
  $('agreementReceiptsPanel').innerHTML='<h3>'+T('本人签署记录','My signing records')+'</h3>'+(data.receipts.length?data.receipts.map(r=>'<p>'+esc(r.version)+' · '+esc(r.accepted_at)+' · '+(r.state==='EXECUTED'?T('双方已签署','Both parties signed'):T('等待公司签署','Pending company signature'))+' <button data-receipt="'+Number(r.id)+'">'+T('下载原件与签署凭证','Download packet and receipt')+'</button></p>').join(''):T('暂无记录。','No records.'));
  $('agreementReceiptsPanel').querySelectorAll('[data-receipt]').forEach(b=>b.addEventListener('click',()=>run(async()=>{const gen=generation;const record=await api('/api/referral/account/agreement/receipts/'+b.dataset.receipt);if(gen!==generation)return;downloadFile(Uint8Array.from(atob(record.bundle_base64),c=>c.charCodeAt(0)),'application/zip','Darrius-execution-'+record.receipt_id+'.zip');})));
 }
 async function refresh(){agreementDocument=null;agreementChecked=false;const current=++generation;$('loading').textContent=T('正在验证登录状态…','Checking your session…');try{const session=await api('/api/auth/session');if(current!==generation)return;if(!session.authenticated||!session.user_id){signedOut();return;}user=session.user_id;account=null;renderAccount();try{const details=await api('/api/referral/account/me');if(current!==generation)return;if(details.user_id!==user||details.environment!=='account')throw new Error(T('账户资料不匹配，请重新登录。','Account details do not match. Please sign in again.'));if(['PENDING','APPROVED'].includes(details.affiliate_status)){
   try{details.packet=await api('/api/referral/account/agreement/prepared');}
   catch(e){if(e.status===401)throw e;details.packetFailed=details.qualification_method==='SITE_EXECUTED';}
   if(current!==generation)return;
  }
  account=details;ledger=null;renderAccount();if(details.payment_integration_enabled){ledger=await api('/api/referral/account/ledger');if(current!==generation)return;}renderAccount();}catch(e){if(e.status===401)signedOut();throw e;}}catch(e){if(e.status===401){signedOut();return;}if(!user)$('login').hidden=false;throw e;}finally{$('loading').textContent='';}}
 async function run(fn){if(busy)return;busy=true;controls();message('');try{await fn();}catch(e){message(e.message);}finally{busy=false;controls();}}
 $('requestForm').addEventListener('submit',e=>{e.preventDefault();if(Date.now()<cooldown)return;run(async()=>{const uid=$('userId').value.trim();if(!uid)return;await api('/api/auth/migration/request',{user_id:uid});requestedUser=uid;cooldown=Date.now()+60000;$('verifyForm').hidden=false;message(T('如果账户符合登录条件，验证码将发送至绑定邮箱。请使用最新验证码。','If this account is eligible, a code will be sent to its registered email. Use the latest code.'));$('otp').focus();});});
 $('userId').addEventListener('input',()=>{requestedUser='';$('verifyForm').hidden=true;$('otp').value='';});
 $('verifyForm').addEventListener('submit',e=>{e.preventDefault();run(async()=>{if(!requestedUser)return;await api('/api/auth/migration/verify',{user_id:requestedUser,code:$('otp').value.normalize('NFKC').replace(/\s+/g,'')});$('otp').value='';await refresh();});});
 $('logout').addEventListener('click',()=>run(async()=>{await api('/api/auth/logout',{});signedOut();message(T('已退出登录。','Signed out.'));}));
 function close(){$('languages').hidden=true;$('language').setAttribute('aria-expanded','false');}
 $('language').addEventListener('click',()=>{$('languages').hidden=!$('languages').hidden;$('language').setAttribute('aria-expanded',String(!$('languages').hidden));});document.querySelectorAll('[data-lang]').forEach(b=>b.addEventListener('click',()=>{lang=b.dataset.lang;try{localStorage.setItem('darrius_language',lang);}catch(_){}const url=new URL(location.href);url.searchParams.set('lang',lang);history.replaceState(null,'',url);render();close();}));document.addEventListener('click',e=>{if(!e.target.closest('.language-menu'))close();});document.addEventListener('keydown',e=>{if(e.key==='Escape')close();});
 window.addEventListener('pageshow',e=>{if(e.persisted)run(refresh);});window.addEventListener('focus',()=>{if(user&&!agreementDocument&&!$('agreementAccepted')&&!$('locationForm'))run(refresh);});
 setInterval(controls,1000);render();run(refresh);
})();
