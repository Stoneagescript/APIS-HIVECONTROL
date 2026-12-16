"""Prepare verified Douyin topic chips on the original uploaded draft; never submit."""
import re
import time
from urllib.parse import urlsplit

from copy_stage_common import InputStage, arguments


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def exact_body(label, caption, done, typed=None):
    if len(label.encode('utf-16-le')) >= 400 or not label.startswith(caption):
        return False
    # The editor inserts a zero-width separator beside committed chips.
    parts = [r'\u200b?\xa0' + re.escape(tag) + r'\xa0 ' for tag in done]
    if typed is not None:
        parts.append(re.escape(typed))
    return re.fullmatch(''.join(parts) + r'\u200b?', label[len(caption):]) is not None


def observe(s, done, typed=None, *, page=None):
    if page is None:
        page = s.read()
    if getattr(s, "explicit_mention_mode", False):
        url = urlsplit(page.get("url", ""))
        require(url.scheme == "https" and url.netloc == "creator.douyin.com" and
                url.path.rstrip("/") in ("/creator-micro/content/post/video", "/creator-micro/content/publish"),
                "original_creator_editor_required")
    title, body = s.controls(page)
    require(s.job['title'] in page['text'] and '预览视频' in page['text'], 'original_title_and_attachment_preview_required')
    require('value' not in title or title['value'] == s.job['title'], 'original_title_changed')
    require(exact_body(body['label'], s.job['caption'], done, typed), 'exact_original_copy_or_chip_sequence_changed')
    if s.progress.get('verified_body_selector'):
        require(body['selector'] == s.progress['verified_body_selector'], 'original_editor_changed')
    tree = s.call('page.read', {'editor_structure_selector':body['selector'], 'structure_limit':128})['editor_structure']
    require(tree.get('ok') and not tree.get('truncated'), 'complete_editor_structure_required')
    nodes = tree['nodes']
    parents = {tuple(n['path']):n for n in nodes}
    mentions = [n for n in nodes if 'data-mention' in n.get('attribute_names', [])]
    require(len(mentions) == len(done), 'mention_count_mismatch')
    for node in mentions:
        parent = parents[tuple(node['parent_path'])]
        require(not node['editable'] and 'data-fake-text' in parent.get('attribute_names', []),
                'original_committed_mention_required')
    return page, body, nodes, mentions


def suggestion_page(s, done, tag):
    for attempt in range(6):
        time.sleep(1 if done else 2)
        page = s.read(exact_text=tag[1:]) if attempt else s.read()
        _, body = s.controls(page)
        if (body['selector'] != s.progress['verified_body_selector'] or
                not exact_body(body['label'], s.job['caption'], done, tag)):
            s.save(topic_write_commit='unknown_after_dispatch')
            raise ValueError('original_fill_position_unknown_do_not_retype')
        if attempt and page['text'].splitlines().count(tag) == 1:
            return page
    raise ValueError('suggestion_not_ready_original_fill_retained')


def space_leaf(base, nodes):
    def children(node):
        return [n for n in nodes if n.get('parent_path') == node['path']]
    def only(node):
        kids = children(node)
        require(len(kids) == 1, 'ambiguous_leaf_children')
        return kids[0]
    wrappers = [n for n in nodes if 'data-line-wrapper' in n.get('attribute_names', [])]
    require(len(wrappers) == 1, 'unique_original_line_wrapper_required')
    kids = children(wrappers[0])
    require(len(kids) >= 2, 'real_space_leaf_missing')
    tail, end = kids[-2:]
    require('data-leaf' in tail.get('attribute_names', []) and 'data-leaf' in end.get('attribute_names', []),
            'unexpected_tail_layout')
    leaf, end_leaf = only(tail), only(end)
    require('data-enter' in end_leaf.get('attribute_names', []) and leaf.get('attribute_names') == ['data-string']
            and leaf['editable'], 'real_space_leaf_required')
    text = only(leaf)
    require(text['node_type'] == 3 and text['utf16_length'] == 1 and not text['has_substantive_text']
            and not any(text['zero_width'].values()), 'single_nonzero_width_space_required')
    return base + ' [data-line-wrapper] > [data-leaf]:nth-last-child(2) > [data-string]:only-child'


def resolve_verified_click(s, action):
    done = s.progress.get('accepted_topics', [])
    tag = s.progress.get('unfinished_topic')
    require(tag and s.job['topics'][len(done):len(done)+1] == [tag] and done == s.job['topics'][:len(done)],
            'original_topic_order_changed')
    if action == 'focus_tail':
        require(done, 'first_topic_has_no_tail_leaf')
        _,body,nodes,_ = observe(s,done)
        s.verified_tail_before = body['label']
        return {'selector':space_leaf(body['selector'],nodes)}
    require(action == 'choose_suggestion','unknown_topic_action')
    page = suggestion_page(s, done, tag)
    observe(s, done, typed=tag, page=page)
    lines = page['text'].splitlines()
    i = lines.index(tag) if lines.count(tag) == 1 else -1
    require(i >= 0 and i+1 < len(lines) and re.fullmatch(r'[0-9]+(?:\.[0-9]+)?[万亿]?',lines[i+1]),
            'exact_topic_heat_pair_required')
    def anchor(value, result):
        items=result.get('textTargets',[])
        require(not result.get('textTargetsTruncated') and len(items)==1 and items[0]['text']==value,
                'suggestion_anchor_missing_or_ambiguous')
        return items[0]['selector']
    def parent(selector):
        require(' > ' in selector, 'unproven_suggestion_parent')
        return selector.rsplit(' > ',1)[0]
    name = parent(anchor(tag[1:], page))
    heat = lines[i+1]
    heat_page = s.read(exact_text=heat)
    require(parent(name) == parent(anchor(heat, heat_page)), 'suggestion_name_and_heat_in_different_rows')
    return {'selector':name,'method':'dom','expected_text':tag,'require_suggestion':True}


def fill_topics(s, a, *, through_topic=None):
    s.verified_topic_pacing=True
    pub=s.job['publication_id']
    require(a.publication_id==pub and not a.repair_draft_copy and s.job.get('upload_request_id') and
            not s.job.get('submit_request_id'), 'original_uploaded_unsubmitted_sql_job_required')
    require(not s.progress.get('pending_request_id') and s.progress.get('topic_write_commit')!='unknown_after_dispatch',
            'reconcile_original_request_before_resuming')
    require(s.ap.call('publish.status',{'publication_id':pub}).get('side_effect_state')=='not_started',
            'original_publication_already_started')
    tags=list(s.job['topics'])
    require(len(set(tags))==len(tags) and all(re.fullmatch(r'#[^#\s]+',tag) for tag in tags),'invalid_sql_topic_plan')
    done=list(s.progress.get('accepted_topics',[]))
    require(tags[:len(done)]==done,'original_plan_changed')
    limit = len(tags) if through_topic is None else tags.index(through_topic) + 1
    require(through_topic is None or limit <= len(done) + 1, 'next_original_topic_required')
    final_observation = None
    for tag in tags[len(done):limit]:
        phase=s.progress.get('verified_topic_phase')
        if s.progress.get('unfinished_topic'):
            require(s.progress['unfinished_topic']==tag and phase in ('fill_completed','choice_completed'),
                    'inspect_previous_topic_action_before_replay')
        else:
            require(not phase, 'old_topic_phase_requires_reconciliation')
            if not done:
                _, body, _, _ = observe(s, done)
                s.save(verified_body_selector=body['selector'])
            base = s.progress.get('verified_body_selector')
            require(base, 'original_body_selector_required')
            s.save(verified_body_selector=base,unfinished_topic=tag,accepted_topics=done,
                   verified_topic_phase='preparing',topic_fill_rid=None,topic_choice_rid=None)
            if done:
                s.call('page.click',{'verified_topic_action':'focus_tail'})
                _,current,nodes,_=observe(s,done)
                require(current['label']==s.verified_tail_before,'focus_changed_original_copy')
                args={'selector':space_leaf(base,nodes),'text':' '+tag}
            else:
                args={'selector':base,'text':s.job['caption']+tag}
            s.save(verified_topic_phase='fill_intent')
            s.call('page.fill',args)
            phase=s.progress['verified_topic_phase']
        if phase=='fill_completed':
            require(s.progress.get('topic_fill_rid'),'original_fill_rid_required')
            s.call('page.click',{'verified_topic_action':'choose_suggestion'})
        require(s.progress.get('topic_choice_rid') and s.progress.get('verified_topic_phase')=='choice_completed',
                'original_choice_receipt_required')
        time.sleep(1.5)
        final_observation = observe(s, done+[tag])
        _, _, _, mentions = final_observation
        done.append(tag)
        proofs=list(s.progress.get('verified_topic_receipts',[]))
        proofs.append({'topic':tag,'fill':s.progress['topic_fill_rid'],'choice':s.progress['topic_choice_rid'],
                       'mention_path':mentions[-1]['path']})
        s.save(accepted_topics=done,unfinished_topic=None,verified_topic_phase=None,verified_topic_receipts=proofs)
        s.job.update(topic_progress=done,state='topic_selection_in_progress')
        s.b.state(s.root,s.job)
    if final_observation is None:
        final_observation = observe(s, done)
    page, body, _, mentions = final_observation
    require(s.ap.call('publish.status',{'publication_id':pub}).get('side_effect_state')=='not_started',
            'original_publication_changed')
    if through_topic is not None:
        from dom_confirmation import verify_owner
        verify_owner(s.job,s.ap.account(),s.ap.session['principal'],s.ap.task,s.ap.execution_epoch)
        result = {'body':body['label'], 'topics':done, 'mention_paths':[n['path'] for n in mentions],
                  'receipts':s.progress.get('verified_topic_receipts',[]), 'publication_state':'not_started'}
        if len(done) < len(tags):
            return result
    from dom_confirmation import verify_dom, verify_owner
    verify_owner(s.job,s.ap.account(),s.ap.session['principal'],s.ap.task,s.ap.execution_epoch)
    projection={**page,'elements':[{**e,'label':s.job['caption']+''.join('\xa0'+t+'\xa0' for t in done)}
                                    if e is body else e for e in page['elements']]}
    verify_dom(s.job,projection,sql_copy=True)
    s.job.update(state='topics_confirmed',topic_confirmation={'at':s.b.now(),'verification':'exact_body_fake_text_mentions',
                 'topics':done,'page':page,'mention_paths':[n['path'] for n in mentions],
                 'receipts':s.progress.get('verified_topic_receipts',[]),'screenshot_saved':False})
    s.b.state(s.root,s.job)
    s.save(status='dom_tokens_confirmed',publishes=False)
    if through_topic is not None:
        return result
    print('DOM_TOPICS_CONFIRMED',flush=True)


def main():
    a=arguments(__doc__)
    s=InputStage(a,'topics')
    if a.execute:
        fill_topics(s,a)
    else:
        print({'account':a.account,'topics':s.job['topics'],'publishes':False})


if __name__=='__main__':
    main()
