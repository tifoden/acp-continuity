package dev.acpcontinuity;

import java.io.ByteArrayOutputStream;
import java.net.ProxySelector;
import java.net.URI;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.regex.Pattern;
import static dev.acpcontinuity.Json.check;

/** A per-client HTTP binding without redirects, cookies, ambient auth or environment proxies. */
final class Transport {
    private final HttpClient http;
    private final Duration timeout;

    Transport(Duration timeout) {
        check(timeout.toMillis() >= 1 && timeout.compareTo(Duration.ofSeconds(120)) <= 0);
        this.timeout = timeout;
        this.http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1)
            .followRedirects(HttpClient.Redirect.NEVER).connectTimeout(timeout)
            .proxy(ProxySelector.of(null)).build();
    }

    static boolean validContentType(List<String> values, String expected) {
        return values.size() == 1 && values.get(0).matches(
            "(?i)[ \t]*" + Pattern.quote(expected)
            + "(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|\"utf-8\"))?[ \t]*");
    }

    Map<String,Object> exchange(String origin, String token, byte[] body) throws Exception {
        String mime = body == null ? "application/json" : "application/a2a+json";
        String path = body == null ? "/.well-known/agent-card.json" : "/acp/message:send";
        var request = HttpRequest.newBuilder(URI.create(origin + path)).timeout(timeout).header("Accept", mime);
        if (body != null) {
            request.header("Authorization", "Bearer " + token)
                .header("A2A-Version", "1.0").header("A2A-Extensions", AcpClient.EXTENSION)
                .header("Content-Type", mime).POST(HttpRequest.BodyPublishers.ofByteArray(body));
        }
        var pending = http.sendAsync(request.build(), info -> {
            var headers = info.headers();
            var types = headers.allValues("Content-Type");
            check(info.statusCode() == 200 && headers.allValues("Content-Encoding").isEmpty()
                && headers.firstValueAsLong("Content-Length").orElse(0) <= Json.LIMIT
                && validContentType(types, mime));
            return new LimitedBody();
        });
        try {
            return Json.decode(pending.get(timeout.toMillis(), TimeUnit.MILLISECONDS).body());
        } finally {
            pending.cancel(true);
        }
    }

    private static final class LimitedBody implements HttpResponse.BodySubscriber<byte[]> {
        private final ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        private final CompletableFuture<byte[]> body = new CompletableFuture<>();
        private Flow.Subscription stream;
        public CompletionStage<byte[]> getBody() { return body; }
        public void onSubscribe(Flow.Subscription stream) {
            this.stream = stream;
            stream.request(1);
        }
        public void onNext(List<ByteBuffer> chunks) {
            for (ByteBuffer b : chunks) {
                if (b.remaining() > Json.LIMIT - buffer.size()) {
                    stream.cancel();
                    body.completeExceptionally(new IllegalArgumentException("Response too large"));
                    return;
                }
                byte[] part = new byte[b.remaining()];
                b.get(part);
                buffer.writeBytes(part);
            }
            stream.request(1);
        }
        public void onError(Throwable error) { body.completeExceptionally(error); }
        public void onComplete() { body.complete(buffer.toByteArray()); }
    }
}
