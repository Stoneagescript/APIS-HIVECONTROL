"""Shared context for input-only APIS stages. No browser creation or submission."""
import argparse, importlib.util, json, shutil, socket, time
from pathlib import Path


def arguments(description):
    p = argparse.ArgumentParser(description=description)
    p.add_argument('--out', required=True, help='Existing authorized batch directory')
    p.add_argument('--account', required=True)
    p.add_argument('--publication-id',help='Exact original SQL publication for this input stage')
    p.add_argument('--apis-root', required=True)
    p.add_argument('--execute', action='store_true', help='Otherwise only show the input plan')
    p.add_argument('--topic-enter-target', choices=['body', 'editor'], default='body', help='Use editor only after current-page topic suggestion focus is verified')
    p.add_argument('--repair-draft-copy', action='store_true', help='Repair only this owned, unsubmitted draft from its original SQL caption and topic plan')
    return p.parse_args()


class InputStage:
    ALLOWED = {'page.read', 'page.fill', 'page.press'}

    def __init__(self, a, stage):
        self.a, self.stage, self.root = a, stage, Path(a.out)
        spec = importlib.util.spec_from_file_location('sql_batch_context', Path(__file__).with_name('douyin-sql-batch.py'))
        self.b = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.b)
        with self.b.db(self.root) as c:
            publication = getattr(a, 'publication_id', None)
            if publication:
                rows = c.execute('select payload from jobs where account=? and publication_id=?', (a.account, publication)).fetchall()
            else:
                rows = c.execute('select payload from jobs where account=?', (a.account,)).fetchall()
        assert len(rows) == 1, 'exactly_one_original_account_job_required'
        self.job = json.loads(rows[0][0])
        assert not self.job.get('submit_request_id'), 'original_submission_preserved_do_not_edit'
        assert self.job['binding']['worker'].upper() == socket.gethostname().upper(), 'wrong_worker'
        self.path = self.root / (a.account + '-' + stage + '-stage.json')
        self.progress = self.b.load(self.path) if self.path.exists() else {}
        if publication and self.progress and self.progress.get('publication_id') != publication:
            import hashlib
            suffix = hashlib.sha256(publication.encode()).hexdigest()
            self.path = self.root / (a.account + '-' + suffix + '-' + stage + '-stage.json')
            self.progress = self.b.load(self.path) if self.path.exists() else {}
        if self.progress.get('pending_request_id') and self.progress.get('pending_operation') not in ('page.read', 'page.screenshot'):
            raise RuntimeError('query_original_request_before_resuming:' + self.progress['pending_request_id'])
        self.ap = None
        if a.execute:
            assert (self.root / (a.account + '-session.json')).is_file(), 'existing_owned_session_required'
            if publication:
                session = self.b.load(self.root / (a.account + '-session.json'))
                assert session.get('task') == 'batch-' + publication, 'session_publication_changed'
            self.ap = self.b.APIS(a.apis_root, self.root, self.job)
            live = self.ap.account()
            owner = live.get('hive_owner') or {}
            assert live.get('active'), 'existing_window_required'
            assert live.get('proxyLabel') == self.job['binding']['proxy_label'], 'original_proxy_changed'
            assert owner.get('principal_id') == self.ap.session['principal'] and owner.get('task_id') == self.ap.task, 'original_owner_required'
            if publication:
                from dom_confirmation import verify_owner
                verify_owner(self.job, live, self.ap.session['principal'], self.ap.task, self.ap.execution_epoch)
                assert live.get('platform') == 'douyin', 'wrong_platform'
                self.ap.stage_binding_revision = live['revision']
            if self.progress.get('pending_request_id'):
                original = self.ap.client.call('request.get', args={'request_id': self.progress['pending_request_id']})
                self.save(reconciled_read_only_request=original, pending_request_id=None, pending_operation=None)

    def save(self, **values):
        self.progress.update(values, account=self.a.account, stage=self.stage,
                             publication_id=self.job['publication_id'], updated_at=self.b.now())
        self.b.write(self.path, self.progress)

    def call(self, operation, args=None):
        import uuid
        verified_action=None
        if operation=='page.click' and isinstance(args,dict) and set(args)=={'verified_topic_action'}:
            import importlib
            verified_action=args['verified_topic_action']
            if self.stage!='topics' or getattr(self.a,'publication_id',None)!=self.job['publication_id'] or self.progress.get('pending_request_id'):
                raise ValueError('verified_click_requires_idle_original_topic_job')
            if (verified_action,self.progress.get('verified_topic_phase')) not in {('focus_tail','preparing'),('choose_suggestion','fill_completed')}:
                raise ValueError('invalid_verified_topic_transition')
            args=importlib.import_module('add-topics').resolve_verified_click(self,verified_action)
        elif operation == 'page.click' and (args or {}).get('require_suggestion') is True:
            tag=self.progress.get('unfinished_topic')
            assert self.stage=='topics' and tag and tag in self.job['topics'], 'planned_topic_required'
            read=self.call('page.read', {'exact_text':tag})
            opts=[e for e in read.get('textTargets', []) if e.get('suggestion') and e.get('text')==tag]
            assert len(opts)==1 and not read.get('textTargetsTruncated'), 'suggestion_missing_or_ambiguous'
            assert args=={'selector':opts[0]['selector'],'method':'dom','expected_text':tag,'require_suggestion':True}, 'suggestion_changed'
        elif operation == 'page.click':
            assert getattr(self,'stage',None) == 'topics' and self.a.topic_enter_target == 'editor', 'topic_editor_focus_only'
            _, body = self.controls(self.read())
            assert args == {'selector': body['selector'], 'method': 'dom'}, 'only_current_editor_focus_allowed'
        else:
            assert operation in self.ALLOWED, 'input_stage_operation_not_allowed'
        if not getattr(self.a, 'publication_id', None):
            time.sleep(3)
        if getattr(self,'verified_topic_pacing',False):
            delay=getattr(self,'next_verified_topic_call',0)-time.monotonic()
            if delay>0:
                time.sleep(delay)
            self.next_verified_topic_call=time.monotonic()+2.2
        request_id = uuid.uuid4().hex
        self.save(pending_request_id=request_id, pending_operation=operation)
        # An incomplete/unknown call leaves its original request in the checkpoint.
        try:
            value = self.ap.call(operation, args or {}, request_id)
        except Exception as error:
            if operation in ('page.read', 'page.screenshot'):
                self.save(pending_request_id=None, pending_operation=None, read_only_error=str(error), failed_request_id=request_id)
            raise
        receipt={}
        if verified_action=='choose_suggestion':
            receipt.update(verified_topic_phase='choice_completed',topic_choice_rid=request_id)
        elif self.stage=='topics' and operation=='page.fill' and self.progress.get('verified_topic_phase')=='fill_intent':
            receipt.update(verified_topic_phase='fill_completed',topic_fill_rid=request_id)
        self.save(pending_request_id=None, pending_operation=None, last_request_id=request_id, **receipt)
        return value

    def read(self, *, exact_text=None):
        args = {'max_chars': 24000}
        if exact_text is not None:
            args['exact_text'] = exact_text
        p = self.call('page.read', args)
        assert '/content/publish' in p.get('url', '') or '预览视频' in p.get('text', ''), 'original_video_editor_required'
        assert not any(t in p.get('text', '') for t in ('拖动滑块', '安全验证', '扫码登录', '请输入短信验证码')), 'human_verification_required'
        return p

    @staticmethod
    def controls(p):
        elements = p['elements']
        matches = [i for i, e in enumerate(elements) if e['tag'] == 'input' and '填写作品标题' in e.get('label', '')]
        assert len(matches) == 1, 'unique_current_title_required'
        i = matches[0]
        assert i + 1 < len(elements) and elements[i + 1]['tag'] == 'div', 'current_body_editor_required'
        return elements[i], elements[i + 1]

    def snapshot(self):
        page = self.read()
        self.controls(page)
        self.b.write(self.root / (self.a.account + '-' + self.stage + '-dom-review.json'), {'at':self.b.now(),'page':page,'verification':'dom_readback','screenshot_saved':False})
        return None
