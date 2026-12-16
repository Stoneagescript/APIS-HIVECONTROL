"""Trusted child entry. All business inputs come from the original, locked job."""
import importlib
import json
from pathlib import Path
import sys
from types import SimpleNamespace


def check(condition, error):
    if not condition:
        raise ValueError(error)


def main():
    # -I omits the script directory. Add only the verified immutable SDK root.
    check(sys.flags.isolated and sys.flags.dont_write_bytecode and __debug__, "isolated_python_required")
    sdk = Path(__file__).resolve().parent
    sys.path.insert(0, str(sdk))
    from copy_stage_common import InputStage
    from dom_confirmation import verify_owner
    from slot_lock import locked

    registration = json.load(sys.stdin)
    root = Path(registration["slot"])
    account = registration["accountCode"]
    pub = registration["publication"]
    args = SimpleNamespace(out=str(root), account=account, publication_id=pub,
                           apis_root=registration["apisRoot"], execute=False,
                           repair_draft_copy=False, topic_enter_target="body")
    with locked(root):
        stage = InputStage(args, "topics")
        job = stage.job
        binding = job["binding"]
        check(job["publication_id"] == pub and job["account"] == account
              and binding["account_id"] == registration["account"]
              and binding["expected_revision"] == registration["revision"], "binding_changed")
        check(not stage.progress.get("pending_request_id"), "original_request_requires_review")
        session = stage.b.load(root / (account + "-session.json"))
        check(session["principal"] == registration["principal"] and session["task"] == "batch-" + pub,
              "original_session_required")

        port = registration['agentPort']
        check(type(port) is int and 1024 <= port <= 65535, 'agent_port_required')
        import hashlib
        credential = Path(registration['credential'])
        check(credential.resolve(strict=True) == credential and credential.stat().st_size <= 65536 and
              hashlib.sha256(credential.read_bytes()).hexdigest() == registration['credentialSha'], 'credential_changed')

        class ExistingSession(stage.b.APIS):
            registered_port = port
            registered_data_root = registration['dataRoot']
            registered_credential = credential
            def call(self, op, args=None, rid=None):
                if registration.get('business') is True:
                    check(op in ('page.read','page.fill','page.press','page.click','publish.status'),
                          'unregistered_topic_operation')
                    args = dict(args or {})
                    for key, value in [('publication_id',pub),('authorization_ref',registration['grant'])]:
                        check(key not in args or args[key] == value, 'registered_scope_changed')
                        args[key] = value
                return super().call(op, args, rid)
            def admin(self, *args, **kwargs):
                raise ValueError("cannot_issue_or_revoke")

        agent = ExistingSession(args.apis_root, root, job)
        check(agent.session == session and agent.task == registration["task"]
              and agent.execution_epoch == registration["epoch"]
              and agent.authorization_grant["id"] == registration["grant"], "original_grant_required")
        current = agent.account()
        verify_owner(job, current, session["principal"], agent.task, agent.execution_epoch)
        check(current.get("platform") == "douyin" and current.get("active")
              and current.get("proxyLabel") == binding["proxy_label"], "original_window_required")
        agent.stage_binding_revision = current["revision"]
        stage.ap = agent
        args.execute = True
        args.input_mode = "data-mention"
        stage.explicit_mention_mode = True
        topics = job["topics"]
        check(isinstance(topics, list) and bool(topics), "no_planned_topics")
        adapter = importlib.import_module("add-topics")
        done = stage.progress.get("accepted_topics", [])
        check(topics[:len(done)] == done, "original_topic_order_changed")
        # An already complete job still needs a fresh readback of the last token.
        for tag in topics[min(len(done), len(topics)-1):]:
            result = adapter.fill_topics(stage, args, through_topic=tag)
        check(result["topics"] == topics and len(result["mention_paths"]) == len(topics)
              and result["publication_state"] == "not_started", "confirmation_missing")
        print(json.dumps({"request_id": registration["requestId"], "status": "completed",
                          "result": {"confirmed_topics": len(topics), "publication_state": "not_started"}}))


if __name__ == "__main__":
    main()
