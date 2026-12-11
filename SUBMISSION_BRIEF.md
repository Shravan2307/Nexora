# Nexora submission brief

## Problem statement

Learners can get a quiz item right or wrong without making their reasoning visible. A score alone may not identify which concept or prerequisite needs another look.

## Target users

The current prototype is for learners studying introductory data structures and algorithms, beginning with stack and queue behavior.

## Solution

Nexora asks learners to answer structured questions and select the reasoning behind each answer. Local deterministic rules compare those signals with authored misconception patterns. The app then presents a targeted explanation and exercise, maps supported diagnoses to existing prerequisite concepts, and offers two new mastery questions after the intervention is completed.

## Key differentiator

Diagnosis and mastery are separate checks. The diagnosis uses authored answer-and-reasoning signals and reports a likely pattern with evidence. A prerequisite graph shows the mapped practice focus. The follow-up mastery result depends on answer and reasoning performance on questions separate from the diagnostic. Uncertain diagnoses remain explicitly uncertain.

## Current limitations

The prototype covers one concept and fixed authored questions. Diagnosis does not analyze free-text reasoning and does not use an AI model. Progress stays in the current browser's local storage and is not shared across devices. The prerequisite focus comes from authored mappings, not an independent prerequisite assessment. No learner-impact study or outcome measurement has been performed.

## Verification note

The demo path was exercised in Chromium with a cleared local progress store. The app is local-first and requires no paid API or backend. Screen-reader testing, a standalone accessibility scanner, and non-Chromium browser testing remain unperformed.