package dev.acpcontinuity;

import java.nio.charset.StandardCharsets;
import java.util.*;
import dev.acpcontinuity.AcpClient.*;

public final class Unit {
    private static int checks;

    private static void rejects(Runnable f) {
        try { f.run(); }
        catch (IllegalArgumentException | UnsupportedOperationException | ArithmeticException e) { checks++; return; }
        throw new AssertionError("Invalid input accepted");
    }

    private static Map<String,Object> parse(String text) {
        return Json.decode(text.getBytes(StandardCharsets.UTF_8));
    }

    public static void main(String[] args) throws Exception {
        for (String mime : List.of("application/json", "application/a2a+json")) {
            for (String value : List.of(mime, mime + ";charset=utf-8",
                    " \t" + mime.toUpperCase(Locale.ROOT) + " ; Charset\t= \"UTF-8\" ")) {
                if (!Transport.validContentType(List.of(value), mime)) throw new AssertionError(value);
                checks++;
            }
            for (String value : List.of("", "text/plain", mime + ", " + mime, mime + ";",
                    mime + "; charset=iso-8859-1", mime + "; charset=UTF-8; charset=UTF-8",
                    mime + "; charset=\"utf-8", mime + "; profile=x", mime + "; charset=utf-8; x=y",
                    mime + "; charſet=UTF-8", mime + "\n")) {
                if (Transport.validContentType(List.of(value), mime)) throw new AssertionError(value);
                checks++;
            }
            if (Transport.validContentType(List.of(), mime)
                    || Transport.validContentType(List.of(mime, mime), mime)) throw new AssertionError(mime);
            checks += 2;
        }
        var sample = Map.of("words","🌳 공원\nαβ", "nested",Arrays.asList(true, null, Map.of("n",1L)));
        if (!Json.freeze(sample).equals(sample)) throw new AssertionError();
        checks++;
        for (String malformed : List.of("{\"a\":null,\"\\u0061\":2}", "{\"x\":NaN}",
             "{\"x\":9007199254740992}", "{\"a\":01}", "{\"a\":true,}", "[]",
             "{\"x\":\"\\ud800\"}", "{\"x\":1.}", "{}{}",
             "{\"x\":" + "[".repeat(65) + "]".repeat(65) + "}")) {
            rejects(() -> parse(malformed));
        }
        rejects(() -> Json.decode(new byte[]{123,34,-1,34,58,49,125}));
        rejects(() -> Json.encode(Map.of("z", Double.POSITIVE_INFINITY)));
        rejects(() -> Json.encode(Map.of("z", "z".repeat(Json.LIMIT))));
        var mutable = new ArrayList<>(List.of("approved"));
        var frozen = Json.freeze(Map.of("actions", mutable));
        mutable.clear();
        if (!List.of("approved").equals(frozen.get("actions"))) throw new AssertionError();
        checks++;
        rejects(() -> Json.list(frozen.get("actions")).clear());
        rejects(() -> Json.integer(true));
        rejects(() -> Json.integer(parse("{\"a\":2.5}").get("a")));
        if (Json.integer(parse("{\"a\":2.0}").get("a")) != 2) throw new AssertionError();
        checks++;
        for (String bad : List.of("http://127.0.0.1", "https://u:p@host.test", "https://x.test/path",
             "https://a.test?query", "https://a.test:443","https://x.test:0","http://localhost"))
            rejects(() -> AcpClient.origin(bad,false));
        AcpClient.origin("http://[::1]:12345", true);
        AcpClient.origin("https://xn--domain.example", false);
        checks += 2;
        var peer = new Peer("https://agent.example","fake-token-for-tests",List.of("org.example.lookup.v1"),List.of("region"));
        if (peer.toString().contains(peer.token())) throw new AssertionError();
        checks++;
        rejects(() -> new AcpClient(List.of(peer, peer)));
        rejects(() -> new Policy("en","read",0,0,30000,List.of("x","x")));
        rejects(() -> new Policy("en","update",0,0,30000,List.of()));
        try {
            new AcpClient(List.of(peer)).delegate("org.example.lookup.v1",Map.of(),Map.of(),
                new Policy("en","write",0,0,100,List.of()),null);
            throw new AssertionError("Unapproved write");
        } catch (Failure e) {
            if (e.code() != Code.APPROVAL_REQUIRED || e.receipt().isPresent()) throw new AssertionError();
            checks++;
        }
        System.out.println("PASS  " + checks + " Java checks");
    }
}
