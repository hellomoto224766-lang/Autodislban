---
name: Task branch publishing
description: Production publishing during an isolated project task may not include that task's pending changes.
---

Do not treat a successful publish click during an open isolated task as proof the task's code is live. Compare production process startup timestamps and new-version log markers against the publish time; if the old process remains, finish/merge the task before requesting another publish.

**Why:** A publish reported as completed while this task was open left the production VM running the earlier process, even though the task workspace had the new code and the webhook was still active.

**How to apply:** For task-scoped changes requiring live validation, report the production verification gap explicitly, then verify again only after the updated code is actually present in the published runtime.