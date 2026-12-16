# Direct replies with a keyed .NET A2A handler

Can a keyed `IAgentHandler` return an offer and a result as two direct messages while the Microsoft Agent Framework host has a task store? **Yes, in this local experiment.** Two HTTP responses contained direct messages. The instrumented store recorded zero saves and zero deletes. The fixture itself owns the caller binding and single-use state.

This is a self-test by the ACP Continuity project with public preview packages. We make no claim of independent verification or endorsement by Microsoft or the A2A project.

## Reproduce

Install the .NET 10 SDK and run from the repository root. The initial restore downloads packages from NuGet. The program starts an ephemeral Kestrel server on IPv4 loopback, sends four HTTP requests and shuts down. It needs no model, external account or credentials.

```sh
dotnet restore --locked-mode integrations/dotnet/Pilot.csproj
dotnet run --project integrations/dotnet/Pilot.csproj --no-restore --no-launch-profile --configuration Release
```

The recorded run used macOS arm64, SDK 10.0.405 and ASP.NET Core 10.0.16. [Pilot.csproj](Pilot.csproj) pins [Microsoft.Agents.AI.Hosting.A2A.AspNetCore 1.29.0-preview.261207.1](https://www.nuget.org/packages/Microsoft.Agents.AI.Hosting.A2A.AspNetCore/1.29.0-preview.261207.1), [A2A 1.0.0-preview4](https://www.nuget.org/packages/A2A/1.0.0-preview4), A2A.AspNetCore 1.0.0-preview4 and System.Text.Json 11.0.1. The [lock file](packages.lock.json) covers the dependency graph.

```text
PASS  keyed A2AServer resolved the instrumented ITaskStore
PASS  keyed IAgentHandler • A offer 200 → B 404 → A result 200 → A replay 404
PASS  both fixture refusals use TASK_NOT_FOUND
PASS  direct messages 2 • executions 1 • task saves 0 • deletes 0
```

## What the test measures

[Program.cs](Program.cs) registers keyed `IAgentHandler` and `ITaskStore` singletons under the same name as the placeholder `AIAgent`. It uses the framework's [AddA2AServer and MapA2AHttpJson APIs](https://learn.microsoft.com/en-us/agent-framework/hosting/self-hosting/a2a/dotnet) and verifies that the server factory resolved the instrumented store. The placeholder throws on model or session use.

The client posts [ACP Continuity 0.1](../../spec/PROTOCOL.md) fixture messages to `/acp/message:send`. Middleware checks two fresh bearer values and assigns separate authenticated identities. [Handler.cs](Handler.cs) uses the server-side identity, never a caller ID from the message. It stores a random offer ID and a 60-second expiry under the issuing principal. It checks and consumes that entry under one lock before running the simulated lookup.

| Caller | Operation | Observed response | Cumulative executions |
| --- | --- | --- | --- |
| A | Propose a free read | 200, direct offer | 0 |
| B | Accept A's offer | 404 | 0 |
| A | Accept the same offer | 200, direct lookup result | 1 |
| A | Repeat acceptance with a fresh message ID | 404 | 1 |

The two successes use `AgentEventQueue.EnqueueMessageAsync`. The client checks the response media type, no-store policy, role, extension, correlation, single data part and absence of an A2A task. It verifies the quoted terms and the returned Unicode value. The store counts calls to `SaveTaskAsync` and `DeleteTaskAsync` separately from lookups.

## Limits and open question

The fixture explicitly chooses `A2AErrorCode.TaskNotFound` to exercise HTTP 404. That choice produces `TASK_NOT_FOUND` in both error details, even though no task was returned. The application needs to represent an unavailable offer. Is there a supported way to return an offer-specific HTTP 404 from a keyed handler without implying that a task existed?

This short-lived test handles one fixed query. It bypasses card discovery, checks extension headers in middleware and uses in-memory state. It does not exercise the full provider conformance suite, dynamic skill selection, durable storage, concurrent redemptions, expiry under a fake clock or production identity management. Do not expose this fixture as a service.
