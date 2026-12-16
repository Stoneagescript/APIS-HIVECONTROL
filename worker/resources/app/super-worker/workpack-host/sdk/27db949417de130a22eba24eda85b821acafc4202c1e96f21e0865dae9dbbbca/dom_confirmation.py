"""Pure DOM checks; no screenshot, credential, browser or journal operations."""
import re

def verify_dom(job,page,*,sql_copy=False,button_label='发布'):
 assert sql_copy or job.get('copy_policy')=='single_body','single_body_required'
 assert '/content/publish' in page.get('url','') or '预览视频' in page.get('text',''),'original_editor_required'
 assert not re.search(r'拖动滑块|安全验证|扫码登录|短信验证码|账号保护|帐号保护|风险提示|风险验证|异常登录|解除保护|安全校验|身份核验|为保护.{0,12}账号.{0,12}安全|请刷新重试',page.get('text','')),'human_verification_required'
 elements=page.get('elements',[]);matches=[i for i,e in enumerate(elements)if e.get('tag')=='input'and '填写作品标题'in e.get('label','')]
 assert len(matches)==1,'unique_current_title_required'
 i=matches[0];title=elements[i];assert ('value' not in title or title['value']==job['title']),'exact_original_title_required'
 assert i+1<len(elements)and elements[i+1].get('tag')=='div','unique_body_required'
 body=elements[i+1].get('label','');tags=job.get('topics',[])
 assert len(tags)==len(set(tags)),'unique_original_topic_plan_required'
 tokens=re.findall('\xa0([^\xa0]+)\xa0',body)
 assert tokens==tags,'exact_committed_topic_tokens_required'
 residual=body
 for tag in tags:
  token='\xa0'+tag+'\xa0';assert residual.count(token)==1,'unique_topic_token_required';residual=residual.replace(token,'',1)
 assert re.sub(r'[\s\u200b\ufeff]+','',residual)==re.sub(r'[\s\u200b\ufeff]+','',job['caption']),'exact_original_caption_required'
 buttons=[e for e in elements if e.get('tag')=='button'and e.get('label')==button_label and not e.get('disabled')]
 assert len(buttons)==1,'unique_enabled_publish_button_required'
 return buttons[0]

def verify_owner(job,live,principal,task,epoch):
 owner=live.get('hive_owner')or{}
 assert owner.get('principal_id')==principal and owner.get('task_id')==task and owner.get('epoch')==epoch,'actual_original_owner_required'
 assert live.get('active')and not any(live.get(k)for k in ('busy','opening','automationPaused','loginPending')),'verified_idle_account_required'
 assert live.get('revision')==job['binding']['expected_revision']and live.get('proxyLabel')==job['binding']['proxy_label'],'original_binding_required'
