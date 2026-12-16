# ACP Continuity for Java

This JDK 17+ library implements the home role of [wire draft 0.1](../../spec/PROTOCOL.md). It needs only the Java standard library. It supports public discovery, parallel negotiation, read calls, local approval for writes, result verification and uncertain-outcome receipts.

## Build and check

From the repository root with a POSIX shell and a JDK on the path, run the following commands. Only the independent home test needs Python 3.11+.

```sh
sh sdk/java/test.sh
python3 -B spec/home/check.py --json -- java -cp sdk/java/build/classes:sdk/java/build/tests dev.acpcontinuity.HomeDriver
```

The script uses `javac --release 17`, builds `sdk/java/build/acp-continuity.jar` and runs the unit checks against the JAR. Add this file to your application's classpath. For Gradle, copy it into your project's `libs` directory and use `implementation(files("libs/acp-continuity.jar"))`. The test driver and its simulated approval callback stay outside the JAR.

The checked-in [sanitized report](evidence.json) records 144 passing assertions across 10 scenarios on OpenJDK 17.0.20.1. The harness generates fresh credentials and runs on loopback. To also test Unicode across both providers, build the [Node package](../typescript/README.md), then run `uv run --no-project --with jsonschema==4.25.1 python -B spec/matrix.py --homes java` from the repository root.

## Call a provider

Use an account-bound token and a canonical HTTPS origin such as `https://catalog.example`, without a path, trailing slash or default port. This example calls the repository's read-only test skill. For your application, replace the fixture ID and checks with an agreed [skill contract](../../docs/CONTRACTS.md).

```java
import dev.acpcontinuity.AcpClient;
import dev.acpcontinuity.AcpClient.Peer;
import java.util.List;
import java.util.Map;

class Lookup {
    static String ask(String origin, String token, String question)
            throws AcpClient.Failure, InterruptedException {
        String id = "org.example.lookup.v1";
        var peer = new Peer(origin, token, List.of(id), List.of());
        var home = new AcpClient(List.of(peer));
        var result = home.delegate(id, Map.of("query", question));
        if (!result.output().keySet().equals(java.util.Set.of("value"))
                || !(result.output().get("value") instanceof String answer)) {
            throw new IllegalStateException("Unexpected lookup result");
        }
        return answer;
    }
}
```

Reuse one client per authenticated user for repeated calls. A client takes 1–64 peers in tie-break order. Configure distinct credentials and origins. Use `home.discover()` to read public cards anonymously. It returns the allowed skill IDs for each peer, or an empty list if unavailable. Each delegation discovers afresh. Only grant permissions for proposal fields the account is allowed to disclose.

The two-argument call defaults to an English read, free service, no content retention, a maximum ETA of 30 seconds and no memory access. Inputs are string-keyed maps of JSON values. Nested lists, maps, booleans, strings, numbers and null are supported. Result numbers use `Long` or `BigDecimal`. Bodies are bounded to 1 MiB, depth 64 and numbers within ±9,007,199,254,740,991.

## Gate disclosure and execution

Use the full overload when a skill requires context or approval. The following method assumes the configured peer permits both the skill and the `listName` context key. Connect `review` to a trusted local UI that presents the exact provider, offer, input and context. Use a write-capable provider for this example.

```java
import dev.acpcontinuity.AcpClient;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;

class Save {
    static AcpClient.Result save(AcpClient home, String title, Predicate<AcpClient.Review> review)
            throws AcpClient.Failure, InterruptedException {
        var policy = new AcpClient.Policy("en", "write", 0, 0, 30_000, List.of("listName"));
        return home.delegate("org.example.notes.save.v1", Map.of("title", title),
            Map.of("listName", "Weekend"), policy, review);
    }
}
```

The provider receives the **entire input** plus only its requested keys from the intersection of memory, peer permissions and task permissions. Keys cover their entire nested value. A quote requiring any unavailable field is skipped. Selectable quotes rank by key count, price in millionths of a US dollar, retention seconds, ETA in milliseconds and peer order. The client freezes the approval data and acceptance bytes before the callback. An absent callback blocks all writes. Return true only after explicit approval. Sensitive reads can also require the callback.

## Handle an uncertain outcome

Catch `AcpClient.Failure` and inspect `code()`. No acceptance is sent for `NO_ROUTE`, `APPROVAL_REQUIRED`, `EXPIRED`, `REPLAY` or `CAPACITY`. Invalid configuration or local data may throw `IllegalArgumentException`. For `UNCERTAIN`, preserve `failure.receipt().orElseThrow()` and reconcile the provider, offer ID and acceptance message ID with the service. The operation may already have happened. Never retry or fall back automatically. An interrupted acceptance also restores the thread's interrupt flag. Validate any result against the skill contract before use.

Calls block the invoking thread and negotiate with up to eight candidates concurrently. The HTTP/1.1 transport uses a 30-second timeout per request by default. The three-argument constructor accepts a loopback test flag and a timeout from 1 ms to 120 seconds. Plain HTTP is available only at literal loopback addresses in explicit test mode. Use lowercase DNS names, canonical IPv4 addresses or `[::1]`. Keep JDK and gateway POST retries disabled. The router tracks 4,096 spent offers per client for 120 seconds in memory. Applications must manage credentials, budget across calls and account linking. Providers enforce deletion, permissions and one-shot effects. The SDK does not implement provider hosting, streaming or payment.
