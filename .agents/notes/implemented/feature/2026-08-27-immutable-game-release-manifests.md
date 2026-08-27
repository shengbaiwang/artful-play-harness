# Agent Note: Game releases use immutable evidence manifests

Status: implemented

English | [中文](2026-08-27-immutable-game-release-manifests.zh.md)

## Problem

The game-development Team ended with a release task but had no durable delivery record tying a version to the design, build artifacts, playtest evidence, and recovery instructions that the Team reviewed. A mutable handoff document could drift after approval, while a Git reference alone could not identify external or generated deliverables and evidence.

## Decision

`game_release_prepare` creates a deterministic version-1 JSON manifest after the design, gameplay, art, and QA shared tasks are complete. The Team Lead or `release-integrator` supplies a bounded version, workspace-relative artifact and evidence paths, and explicit rollback reference and instructions. The tool revalidates the current game design, requires every listed path to be a regular file, records each file's filesystem version and byte size, and emits filesystem observations for the inspected inputs.

The default manifest path is derived from the version, and a caller may select another workspace-relative path. The tool writes with create-if-absent semantics. An identical retry resumes from the existing manifest; different content at the same path fails instead of replacing the delivery record. Platform packaging, signing, and distribution remain responsibilities of project-specific commands coordinated by the release task.

## Alternatives considered

**Maintain one mutable latest-release file.** Rejected because retries and later edits could erase the exact inventory approved for an earlier version.

**Use only a Git tag or commit as the delivery record.** Rejected because build outputs, recordings, screenshots, reports, and rollback procedures are not necessarily represented by one source reference.

**Store packaged binaries in session events.** Rejected because the session log should record orchestration and model-visible facts, while large deliverables remain filesystem artifacts with explicit identities.

## Consequences

Every prepared game version now has a recoverable, auditable inventory produced through the same Team workflow as implementation and QA. The manifest proves file identity at preparation time but does not make later artifact mutation impossible; delivery systems may copy or hash artifacts when stronger immutability is required.
