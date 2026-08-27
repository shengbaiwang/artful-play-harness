# Agent Note: Game feedback remediation routing

Status: implemented

English | [中文](2026-08-27-game-feedback-remediation-routing.zh.md)

## Problem

Persisted browser failures reached the model, and the initial game-development Team contained QA and release roles, but no durable operation converted one validated failure into owned correction and independent verification work. Free-form messages or repeated model planning could duplicate tasks, lose the evidence reference, or let delivery proceed without a new playtest.

## Decision

`game_feedback_route` is a Team Lead operation over one validated project playtest record. Passing evidence creates no task. A `fail` or `mixed` record uses its branded evidence ID to create or resume exactly two durable tasks: an immediately assigned gameplay correction and a QA re-test blocked by that correction. Their stable subjects are retry keys.

The correction wakeup requires reproduction, a bounded fix, and focused regression coverage. Repeating the route after correction completion assigns and wakes QA. The verification task requires a rebuilt browser preview and new playtest and capture evidence. The release integrator receives a durable hold notice when the pair is first created. Every task, assignment, dependency, and message remains in the Team Lead Session log.

## Alternatives considered

**Put correction instructions only in the release task.** One broad task cannot express independent QA blocking or de-duplicate retries for individual evidence records.

**Automatically edit code from a failed record.** A player outcome does not identify the responsible subsystem or establish the intended correction. The routed gameplay agent must reproduce the observation against the design before editing.

**Mark the existing QA task incomplete and rely on chat.** That preserves neither one-evidence retry identity nor an explicit correction-to-verification dependency.

**Treat every new pass as release acceptance.** Browser judgment is one evidence source. Release still requires design, behavior, engine, visual, performance, review, and rollback gates selected for the game.

## Consequences

Non-passing browser evidence now enters a recoverable multi-agent loop with stable ownership and no duplicate task pairs on retry. The operation can resume after partial mutation or correction completion. It intentionally routes implementation to the gameplay engineer rather than inferring art, design, or infrastructure ownership; the Lead may still add or edit tasks when reproduction shows a different owner. Related failures are not clustered automatically, and a completed re-test does not itself authorize delivery.
