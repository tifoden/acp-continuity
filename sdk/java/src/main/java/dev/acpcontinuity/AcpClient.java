package dev.acpcontinuity;

import java.net.URI;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Predicate;
import java.util.function.Function;
import static dev.acpcontinuity.Json.*;

/** ACP Continuity 0.1 home. Create one client per trusted account and reuse it. */
public final class AcpClient {
    public static final String EXTENSION = "urn:uuid:59a738f8-64fc-4d53-b416-7c56bb15dcf9";
    private final List<Peer> peers;
    private final Transport transport;
    private final Map<String,Long> spent = new HashMap<>();

    public record Peer(String origin, String token, List<String> skills, List<String> contextKeys) {
        public Peer {
            check(token.length() <= 4096 && token.matches("[A-Za-z0-9._~+/-]{16,}={0,2}"));
            skills = List.copyOf(skills);
            skills.forEach(AcpClient::skillId);
            contextKeys = keys(contextKeys);
        }
        @Override public String toString() { return "Peer(" + origin + ")"; }
    }

    public record Policy(String locale, String effect, int maxPriceMicros, int maxRetentionSeconds,
                         int maxEtaMs, List<String> allowedContext) {
        public Policy {
            check(locale.matches("[a-z]{2,3}(-[A-Z]{2})?") && Set.of("read","write").contains(effect));
            check(maxPriceMicros >= 0 && maxRetentionSeconds >= 0 && maxEtaMs >= 0);
            allowedContext = keys(allowedContext);
        }
        public Policy() { this("en","read",0,0,30_000,List.of()); }

        Map<String,Object> propose(String skill) {
            skillId(skill);
            return Map.of("op","propose","skill",skill,"locale",locale,"effect",effect,
                "maxPriceMicros",maxPriceMicros,"maxRetentionSeconds",maxRetentionSeconds,"maxEtaMs",maxEtaMs);
        }
    }

    public record Review(String provider, Map<String,Object> offer, Map<String,Object> input,
                         Map<String,Object> context) {
        @Override public String toString() { return "Review(" + provider + ")"; }
    }
    public record Receipt(String provider, String offerId, String messageId) {}
    public record Result(Receipt receipt, Map<String,Object> offer, Map<String,Object> output) {
        @Override public String toString() { return "Result(" + receipt + ")"; }
    }

    public enum Code { NO_ROUTE, APPROVAL_REQUIRED, EXPIRED, REPLAY, CAPACITY, UNCERTAIN }
    public static final class Failure extends Exception {
        private static final long serialVersionUID = 1L;
        private final Code code;
        private final transient Receipt receipt;
        private Failure(Code code) { this(code, null); }
        private Failure(Code code, Receipt receipt) {
            super(code.name());
            this.code = code;
            this.receipt = receipt;
        }
        public Code code() { return code; }
        /** Present only for an uncertain acceptance. Reconcile externally before any new attempt. */
        public Optional<Receipt> receipt() { return Optional.ofNullable(receipt); }
    }

    public AcpClient(List<Peer> peers) { this(peers, false, Duration.ofSeconds(30)); }

    public AcpClient(List<Peer> peers, boolean allowLoopback, Duration timeout) {
        this.peers = List.copyOf(peers);
        check(!peers.isEmpty() && peers.size() <= 64);
        var origins = new HashSet<String>();
        var tokens = new HashSet<String>();
        for (Peer peer : this.peers) {
            origin(peer.origin, allowLoopback);
            check(origins.add(peer.origin) && tokens.add(peer.token));
        }
        transport = new Transport(timeout);
    }

    static void origin(String origin, boolean loopback) {
        check(origin.length() <= 300 && origin.matches("https?://(?:[a-z0-9.-]+|\\[::1\\])(?::[1-9][0-9]{0,4})?"));
        URI uri = URI.create(origin);
        String host = uri.getHost();
        check(host != null && !host.endsWith("."));
        boolean tls = "https".equals(uri.getScheme());
        check(tls || loopback && Set.of("127.0.0.1", "[::1]").contains(host));
        check(uri.getPort() <= 65535 && uri.getPort() != (tls ? 443 : 80));
        if (host.matches("[0-9.]+")) {
            String[] octets = host.split("[.]");
            check(octets.length == 4);
            for (var part : octets) check(part.matches("0|[1-9][0-9]{0,2}") && Integer.parseInt(part) <= 255);
        }
    }

    private static void skillId(String id) {
        check(id.length() <= 128 && id.matches("[a-z][a-z0-9_-]*(?:[.][a-z][a-z0-9_-]*)+[.]v[1-9][0-9]*"));
    }
    private static List<String> keys(List<String> items) {
        check(items.size() <= 32 && new HashSet<>(items).size() == items.size());
        for (String key : items) check(key.matches("[A-Za-z][A-Za-z0-9_.-]{0,63}"));
        return List.copyOf(items);
    }
    private static String uuid(Object obj) {
        String id = text(obj);
        check(id.matches("[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}"));
        return id;
    }

    private List<String> discover(Peer peer) throws Exception {
        var card = transport.exchange(peer.origin, null, null);
        check(list(card.get("supportedInterfaces")).stream().map(Json::object).anyMatch(i ->
            (peer.origin + "/acp").equals(i.get("url")) && "HTTP+JSON".equals(i.get("protocolBinding"))
                && "1.0".equals(i.get("protocolVersion"))));
        boolean supported = false;
        for (Object item : list(object(card.get("capabilities")).get("extensions"))) {
            var extension = object(item);
            if (EXTENSION.equals(text(extension.get("uri")))) {
                check(!supported && Boolean.TRUE.equals(extension.get("required")));
                check("0.1".equals(object(extension.get("params")).get("version")));
                supported = true;
            } else check(Boolean.FALSE.equals(extension.getOrDefault("required", false)));
        }
        var ids = new LinkedHashSet<String>();
        for (Object row : list(card.get("skills"))) check(ids.add(text(object(row).get("id"))));
        check(supported && !ids.isEmpty());
        return ids.stream().filter(peer.skills::contains).toList();
    }

    private <T> List<T> parallel(Function<Peer,T> action) throws InterruptedException {
        var pool = Executors.newFixedThreadPool(Math.min(8, peers.size()));
        try {
            var tasks = peers.stream().<Callable<T>>map(p -> () -> action.apply(p)).toList();
            List<T> values = new ArrayList<>();
            for (Future<T> result : pool.invokeAll(tasks)) values.add(result.get());
            return values;
        } catch (ExecutionException e) {
            throw new IllegalStateException("Candidate check failed");
        } finally {
            pool.shutdownNow();
        }
    }

    /** Read public cards without credentials. Unavailable origins have an empty skill list. */
    public Map<String,List<String>> discover() throws InterruptedException {
        List<List<String>> supported = parallel(peer -> {
            try { return discover(peer); }
            catch (Exception ex) { return List.of(); }
        });
        var result = new LinkedHashMap<String,List<String>>();
        for (int i=0; i<peers.size(); i++) result.put(peers.get(i).origin, supported.get(i));
        return Collections.unmodifiableMap(result);
    }

    private record Message(String id, byte[] bytes) {
        static Message encode(Map<String,Object> payload) {
            String id = UUID.randomUUID().toString();
            var part = Map.of("mediaType","application/json","data",payload);
            var message = Map.of("messageId",id,"role","ROLE_USER","extensions",List.of(EXTENSION),
                                 "parts",List.of(part));
            return new Message(id, Json.encode(Map.of("message", message)));
        }

        Map<String,Object> send(Transport transport, Peer peer) throws Exception {
            var response = transport.exchange(peer.origin, peer.token, bytes);
            var msg = object(response.get("message"));
            check(!response.containsKey("task") && !id.equals(uuid(msg.get("messageId"))));
            check("ROLE_AGENT".equals(msg.get("role")) && List.of(EXTENSION).equals(msg.get("extensions")));
            var parts = list(msg.get("parts"));
            check(parts.size() == 1);
            var part = object(parts.get(0));
            check("application/json".equals(part.get("mediaType")));
            check(Collections.disjoint(part.keySet(), Set.of("text","url","raw")));
            var data = object(part.get("data"));
            check(id.equals(data.get("inReplyTo")));
            return data;
        }
    }

    private record Candidate(Peer peer, Map<String,Object> offer, String id, List<String> keys,
                             long expiry, long price, long retention, long eta) {
        static final Comparator<Candidate> ORDER = Comparator.comparingInt((Candidate c) -> c.keys.size())
            .thenComparingLong(Candidate::price).thenComparingLong(Candidate::retention)
            .thenComparingLong(Candidate::eta);
        boolean fresh() {
            long now = Instant.now().getEpochSecond();
            return now < expiry && expiry <= now + 120;
        }

        Map<String,Object> verify(Map<String,Object> data) {
            check(data.keySet().equals(Set.of("op","inReplyTo","skill","offerId","priceMicros","output")));
            check("result".equals(data.get("op")) && id.equals(data.get("offerId"))
                && offer.get("skill").equals(data.get("skill")) && price == integer(data.get("priceMicros")));
            return object(data.get("output"));
        }
    }

    private Candidate negotiate(Peer peer, Map<String,Object> proposal, Policy policy, Set<String> available) {
        try {
            String skill = text(proposal.get("skill"));
            if (!peer.skills.contains(skill) || !discover(peer).contains(skill)) return null;
            var o = Message.encode(proposal).send(transport, peer);
            check(o.keySet().equals(Set.of("op","inReplyTo","offerId","skill","locale","effect","priceMicros",
                "retentionSeconds","etaMs","requiredContext","expiresAt")));
            check("offer".equals(o.get("op")) && skill.equals(o.get("skill"))
                && policy.locale.equals(o.get("locale")) && policy.effect.equals(o.get("effect")));
            long price = integer(o.get("priceMicros")), retention = integer(o.get("retentionSeconds"));
            long eta = integer(o.get("etaMs"));
            check(price >= 0 && price <= policy.maxPriceMicros && retention >= 0
                && retention <= policy.maxRetentionSeconds && eta >= 0 && eta <= policy.maxEtaMs);
            var required = keys(list(o.get("requiredContext")).stream().map(Json::text).toList());
            check(available.containsAll(required) && peer.contextKeys.containsAll(required));
            var candidate = new Candidate(peer, o, uuid(o.get("offerId")), required,
                integer(o.get("expiresAt")), price, retention, eta);
            return candidate.fresh() ? candidate : null;
        } catch (Exception ex) {
            return null;
        }
    }

    private synchronized void claim(Candidate c) throws Failure {
        if (!c.fresh()) throw new Failure(Code.EXPIRED);
        long now = System.nanoTime();
        spent.values().removeIf(t -> now - t >= TimeUnit.SECONDS.toNanos(120));
        String key = c.peer.origin + "/" + c.id;
        if (spent.containsKey(key)) throw new Failure(Code.REPLAY);
        if (spent.size() >= 4096) throw new Failure(Code.CAPACITY);
        spent.put(key, now);
    }

    public Result delegate(String skill, Map<String,?> input) throws Failure, InterruptedException {
        return delegate(skill, input, Map.of(), new Policy(), null);
    }

    public Result delegate(String skill, Map<String,?> input, Map<String,?> memory,
                           Policy policy, Predicate<Review> approve) throws Failure, InterruptedException {
        var proposal = policy.propose(skill);
        if (policy.effect.equals("write") && approve == null) throw new Failure(Code.APPROVAL_REQUIRED);
        var args = Json.freeze(input);
        var permitted = new LinkedHashMap<String,Object>();
        for (String key : policy.allowedContext) if (memory.containsKey(key)) permitted.put(key, memory.get(key));
        var snapshot = Json.freeze(permitted);
        // Parallel results preserve configured order. The first candidate wins exact ties.
        var offers = parallel(p -> negotiate(p, proposal, policy, snapshot.keySet()));
        Candidate best = offers.stream().filter(Objects::nonNull).filter(Candidate::fresh)
            .min(Candidate.ORDER).orElseThrow(() -> new Failure(Code.NO_ROUTE));
        var fields = new LinkedHashMap<String,Object>();
        for (String key : best.keys) fields.put(key, snapshot.get(key));
        var context = Collections.unmodifiableMap(fields);
        var accept = Message.encode(Map.of("op","accept","offerId",best.id,"input",args,"context",context));
        var receipt = new Receipt(best.peer.origin, best.id, accept.id);
        if (approve != null) {
            boolean allowed;
            try { allowed = approve.test(new Review(best.peer.origin, best.offer, args, context)); }
            catch (RuntimeException ex) { throw new Failure(Code.APPROVAL_REQUIRED); }
            if (!allowed) throw new Failure(Code.APPROVAL_REQUIRED);
        }
        if (Thread.currentThread().isInterrupted()) throw new InterruptedException();
        claim(best);
        try {
            var output = best.verify(accept.send(transport, best.peer));
            return new Result(receipt, best.offer, output);
        } catch (Exception ex) {
            if (ex instanceof InterruptedException) Thread.currentThread().interrupt();
            throw new Failure(Code.UNCERTAIN, receipt);
        }
    }
}
