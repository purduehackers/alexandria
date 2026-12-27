# Following a question through the archive

A single search often finds the proposal. The decision may appear later, under a new name. The purpose of `discover` is to notice what the current excerpts leave open and choose the next search from those gaps.

## What runs today

```mermaid
flowchart TD
    Q[User question] --> Plan[Identify the subject and terms to track]
    Plan --> Search[Search the archive]
    Search --> Tools[Shared keyword and semantic retrieval]
    Tools --> Collect[Collect original excerpts, dates and links]
    Collect --> Check{What is still missing?}
    Check -->|Missing or disconnected terms| Next[Choose a new term or a lead from the sources]
    Next --> Follow[Run a focused keyword search]
    Follow --> Collect
    Check -->|Repeated mentions| Report[Return a cited evidence report]
    Check -->|No new leads or three searches| Partial[Report support and remaining gaps]
    Report --> Review[Review original conversations]
    Partial --> Review
```

The first search combines keywords and vectors. Up to two further searches reuse the keyword indexes. A follow-up can use a weakly represented term or a recurring word found in source messages. No list of venues, projects or people is built into the planner.

Each round contributes at most twelve excerpts. The planner checks message links, ignores duplicate text when counting repeated mentions, and flags questions or empty posts as leads. It stops when tracked terms have repeated support, results stop changing, no distinct query remains, or the search budget runs out. Quoted questions stay literal.

**Matching words does not establish a fact.** Two people asking whether an order shipped do not prove it shipped. A project may have changed owners since a cited message. The report exposes this distinction so a reader can open a source or use `context`.

## Where a reader would fit

This is the intended extension for on-demand documentation. The current engine stops at evidence review. It does not call a generative model.

```mermaid
flowchart TD
    Q[Question] --> Facts[Identify required facts and dependencies]
    Facts --> Find[Search and read original conversations]
    Find --> Test{Do sources support each claim?}
    Test -->|Missing facts| Budget{Budget and useful leads left?}
    Budget -->|Yes| Select[Choose next search or source to read]
    Select --> Find
    Test -->|Enough support| Write[Write a dated answer with citations]
    Budget -->|No| Partial[Answer supported parts and explain gaps]
    Write --> Verify[Check every claim against the cited messages]
    Partial --> Verify
```

A future reader should distinguish suggestions from decisions, attribute quoted text correctly and surface conflicting updates. Measure that separately from the ability to retrieve the right messages.
