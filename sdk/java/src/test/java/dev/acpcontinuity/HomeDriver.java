package dev.acpcontinuity;

import java.time.Duration;
import java.util.*;
import java.util.function.Predicate;
import static dev.acpcontinuity.Json.*;
import dev.acpcontinuity.AcpClient.*;

/** Isolated conformance adapter. Never connect this executable to a real account. */
public final class HomeDriver {
    private static List<String> strings(Object value) {
        return list(value).stream().map(Json::text).toList();
    }

    private static Map<String,Object> run(Map<String,Object> req) throws Exception {
        check("0.1".equals(req.get("version")));
        var peers = new ArrayList<Peer>();
        for (Object row : list(req.get("peers"))) {
            var p = object(row);
            peers.add(new Peer(text(p.get("origin")), text(p.get("token")),
                strings(p.get("skills")), strings(p.get("contextKeys"))));
        }
        var client = new AcpClient(peers, true, Duration.ofSeconds(2));
        var p = object(req.get("policy"));
        var policy = new Policy(text(p.get("locale")),text(p.get("effect")),
            Math.toIntExact(integer(p.get("maxPriceMicros"))),
            Math.toIntExact(integer(p.get("maxRetentionSeconds"))),
            Math.toIntExact(integer(p.get("maxEtaMs"))), strings(p.get("allowedContext")));
        String mode = text(req.get("approval"));
        var reviews = new ArrayList<Object>();
        Predicate<Review> approve = mode.equals("omit") ? null : review -> {
            reviews.add(Map.of("provider",review.provider(),"offer",review.offer(),
                "input",review.input(),"context",review.context()));
            return mode.equals("allow");
        };
        var response = new LinkedHashMap<String,Object>();
        response.put("reviews", reviews);
        Receipt receipt;
        try {
            Result r = client.delegate(text(req.get("skill")), object(req.get("input")),
                object(req.get("memory")), policy, approve);
            response.put("status","ok");
            response.put("output", r.output());
            receipt = r.receipt();
        } catch (Failure failure) {
            switch (failure.code()) {
                case NO_ROUTE -> { response.put("status","no-route"); return response; }
                case APPROVAL_REQUIRED -> { response.put("status","approval-required"); return response; }
                case UNCERTAIN -> response.put("status","uncertain");
                default -> throw failure;
            }
            receipt = failure.receipt().orElseThrow();
        }
        response.put("provider", receipt.provider());
        response.put("offerId", receipt.offerId());
        response.put("messageId", receipt.messageId());
        return response;
    }

    public static void main(String[] args) {
        try {
            var req = Json.decode(System.in.readNBytes(Json.LIMIT + 1));
            System.out.write(Json.encode(run(req)));
            System.out.flush();
        } catch (Exception e) {
            System.exit(1);
        }
    }
}
