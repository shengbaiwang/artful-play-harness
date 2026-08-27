# Agent Note: Raw game ideas enter through a designer-owned intake

Status: implemented

English | [中文](2026-08-27-raw-game-idea-intake.zh.md)

## Problem

The full game-development Team required a valid `game-design.json`, leaving the first transition from natural-language product intent to an actionable specification implicit. Starting every implementation role from an unconstrained idea would spend resources before gameplay scope, evidence, and acceptance were stable, while letting the Lead silently invent the design would leave no durable owner or completion gate.

## Decision

`game_idea_start` creates a two-stage workflow over Agent Teams. An exact Lead supplies bounded raw product intent and a workspace-relative design path. The tool stores the normalized idea as JSON-encoded product content in one stable `game-intake/v1` task, creates or reuses only `game-designer`, assigns the ready task, and requires that role to author a complete version-1 design and pass `game_design_validate` before completion.

The Lead calls `game_team_start` only after the designer reports that validation passed. Bootstrap independently reads and validates the file before creating the remaining gameplay, art, QA, and release roles, and reuses the existing designer. Stable path, subject, and roster name make both stages prefix-recoverable. A repeated identical intake resumes; a different idea for the same path fails instead of replacing durable project intent.

## Alternatives considered

**Start all five roles directly from the idea.** Rejected because implementation and asset roles would begin before one accepted specification owned their dependencies and evidence.

**Have the Lead write the design without a shared task.** Rejected because the transition would not have a durable owner, retry key, advisory write scope, or Team completion signal.

**Generate the specification mechanically inside the tool.** Rejected because genre and gameplay choices require model judgment and, sometimes, user clarification; the tool owns orchestration and validation gates rather than creative semantics.

## Consequences

Natural-language ideas now enter the same durable collaboration system as later implementation and QA work, while the full roster still cannot bypass design validation. The first version uses one designer and one concept; user interviews, parallel concept exploration, and design comparison remain explicit higher-level workflows.
