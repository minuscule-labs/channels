# Native agent conversation tools

The implementation adds discovery, indexed permitted-history search, full-message
reads, thread listing and safe inspection to owned native sessions, preserving
separate focused delegation policy. Read authority is agent-owned and active-turn
scoped; no human API key is supplied to a model.

See [behavior and adoption](../native-agent-tools.md),
[source handoff](../plans/native-agent-tools/implementation.md),
[exact focused verification](../plans/native-agent-tools/verification.md), and
[independent static review](../plans/native-agent-tools/review.md).

Genuine Pi, Codex and Claude model flows each passed with 12 actual native calls,
pagination, persisted answers/exact links, denied-history canaries, per-call
non-effects and confirmed worker cleanup. Memory/SQLite admission/authorization,
control wiring and Runtime replay checks passed separately. Test authorship,
independent static findings, source revisions and corrected failures are retained
in the linked records.

These are working-source results. Required CI, merge/release and installed-session
adoption remain separate gates; no installed service or existing worker changed.
